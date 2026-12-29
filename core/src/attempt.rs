//! `evoker try`: an add-on by itself, in an Evoker made for it and thrown away after. Whoever builds
//! one sees it as the person will, and its work is done by a pretend agent that costs nothing.

use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::{Json, Path as Named, State};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use serde_json::{Value, json};

use crate::api::Api;
use crate::caller::Caller;
use crate::error::{Error, Result};
use crate::host::Host;
use crate::store::{Outcome, Store};

/// What a pretend turn costs.
const COST: i64 = 10;

pub fn run(folder: &Path, port: u16, agent: Option<String>, web: Option<String>) -> Result<()> {
    let folder = folder.canonicalize()?;
    let data = tempfile::tempdir()?;
    let mut store = Store::open(&data.path().join("evoker.db"))?;
    let person = Caller::Person(0);
    store.add_agent(&person, "opus", 1, "opus", None, 2)?;
    store.add_agent(&person, "sonnet", 1, "sonnet", None, 4)?;
    let repository = store.add_repository(
        &person,
        crate::store::ADD_ONS,
        "tried",
        "The add-on that is tried",
    )?;
    let text = std::fs::read_to_string(folder.join("evoker.json"))
        .map_err(|_| Error::Missing(format!("evoker.json in {}", folder.display())))?;
    let api = Arc::new(Api::new(store, &[])?);
    let mut host = Host::new(api.clone(), data.path(), Some(folder.clone()))?;
    host.pretend_web = web;
    let host = Arc::new(host);
    crate::owners::connect(&host);
    let manifest = host.check(&text, |file| folder.join(file).is_file())?;
    api.store().install(&person, &text, repository, "tried")?;
    api.reload()?;
    // Its cards beside the chat, as a person may have put them.
    let (mut wide, mut narrow) = (
        vec![json!({ "piece": "chat", "x": 0, "y": 0, "w": 8, "h": 45 })],
        vec![],
    );
    let (mut y, mut down) = (0, 0);
    for card in manifest.cards.iter().filter(|card| card.replaces.is_none()) {
        let [w, h] = card.size.unwrap_or([8, 24]);
        let id = if card.many { "#tried" } else { "" };
        let piece = format!("{}/{}{id}", manifest.name, card.name);
        wide.push(json!({ "piece": piece, "x": 8, "y": y, "w": w.min(16), "h": h }));
        narrow.push(json!({ "piece": piece, "x": 0, "y": down, "w": 12, "h": h }));
        y += h;
        down += h;
    }
    for (device, cards) in [("wide", wide), ("phone", narrow)] {
        let name = format!("{}/canvas.{device}", person.key());
        api.store()
            .set(&person, &name, &Value::Array(cards).to_string())?;
    }

    // What it can stand in for, it does.
    for place in crate::add_on::CARDS
        .into_iter()
        .chain([crate::add_on::HOME])
    {
        if manifest.instead_of(place).is_some() {
            let name = format!("{}/screen.{place}", person.key());
            api.store().set(&person, &name, &manifest.name)?;
        }
    }

    std::thread::spawn({
        let host = host.clone();
        move || loop {
            let done = host
                .look()
                .and_then(|()| pretend(&host, agent.as_deref()))
                .and_then(|()| crate::landing::move_along(&host));
            if let Err(error) = done {
                eprintln!("evoker: {error}");
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    });
    tokio::runtime::Runtime::new()?.block_on(async {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
        let url = format!("http://{}", listener.local_addr()?);
        println!("The home, with what goes on:       {url}/");
        println!("The screen with its cards on it:   {url}/#/cards");
        for page in &manifest.pages {
            println!("{:<34} {url}/#/add-on/{}{}", format!("The page {}:", page.title), manifest.name, page.path);
        }
        for ability in &manifest.abilities {
            println!("The ability {}:  curl -d '{{}}' -H 'content-type: application/json' {url}/try/{}_{}", ability.name, manifest.name, ability.name);
        }
        println!("Ask as the add-on:  curl {url}/graphql -H 'x-evoker: 1' -H 'x-evoker-add-on: {}' -H 'content-type: application/json' -d '{{\"query\":\"{{ __typename }}\"}}'", manifest.name);
        println!("Its files are read anew each time. Stop this and start it again after a change to evoker.json.");
        let tried = axum::Router::new()
            .route("/try/{tool}", post(ability))
            .with_state(host.clone())
            .merge(crate::web::router(host, true)?);
        Ok(axum::serve(listener, tried).await?)
    })
}

/// Uses an ability as an agent at work would, or the lead. `?work=` says which work, and `?thread=` in
/// which thread it answers.
async fn ability(
    State(host): State<Arc<Host>>,
    Named(tool): Named<String>,
    axum::extract::Query(query): axum::extract::Query<std::collections::HashMap<String, String>>,
    Json(input): Json<Value>,
) -> Response {
    let id = |name: &str| query.get(name).and_then(|id| id.parse().ok());
    let (work, thread) = (id("work"), id("thread"));
    let done = tokio::task::spawn_blocking(move || {
        let used = host.use_ability(work, thread, &tool, &input)?;
        if let Some(did) = used.did.as_deref().filter(|_| work.is_none()) {
            let mut store = host.api.store();
            if let Some(turn) = store.answering(thread)? {
                store.did(turn, did, used.open.as_deref())?;
            }
        }
        Ok::<_, crate::error::Error>(used)
    })
    .await;
    match done {
        Ok(Ok(used)) => used.say.into_response(),
        Ok(Err(error)) => (
            axum::http::StatusCode::UNPROCESSABLE_ENTITY,
            error.to_string(),
        )
            .into_response(),
        Err(_) => axum::http::StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// Takes the turns that are due, by the command that was given.
fn pretend(host: &Arc<Host>, agent: Option<&str>) -> Result<()> {
    loop {
        let turn = {
            let mut store = host.api.store();
            let Some(due) = store.due()? else {
                return Ok(());
            };
            store.begin(due)?
        };
        let (host, agent) = (host.clone(), agent.map(ToOwned::to_owned));
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(1));
            let said = match &agent {
                None => Ok("Done, by the pretend agent.".to_owned()),
                Some(command) => play(
                    command,
                    &json!({
                        "work": turn.work.map(|id| id.to_string()),
                        "thread": turn.thread.map(|id| id.to_string()),
                        "ask": turn.prompt,
                        "agent": turn.agent.name,
                    }),
                ),
            };
            let outcome =
                said.map_or_else(|error| Outcome::Broke(error.to_string()), Outcome::Said);
            let mut store = host.api.store();
            let ended = store
                .spent(turn.id, turn.work, COST)
                .and_then(|_| store.end(&turn, None, None, None, &outcome));
            if let Err(error) = ended {
                eprintln!("evoker: {error}");
            }
        });
    }
}

pub(crate) fn play(command: &str, told: &Value) -> Result<String> {
    let mut child = Command::new("sh")
        .args(["-c", command])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(told.to_string().as_bytes());
    }
    let output = child.wait_with_output()?;
    if !output.status.success() {
        return Err(Error::Refused(
            "what plays the agent or the internet failed".into(),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}
