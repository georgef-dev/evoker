//! The server: the API for everyone, and beside it the few things only a person who is signed in
//! can do, on the core's own screens.

use std::convert::Infallible;
use std::sync::Arc;

use async_graphql::futures_util::StreamExt;
use axum::Router;
use axum::extract::{DefaultBodyLimit, Json, Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use serde::Deserialize;
use serde_json::json;

use crate::api::Api;
use crate::caller::Caller;
use crate::error::{Error, Result};
use crate::host::Host;
use crate::pages;
use crate::signing::{self, Door};
use crate::store::Store;

pub(crate) const COOKIE: &str = "evoker";
/// A page of another site cannot send it.
const HEADER: &str = "x-evoker";
const ADD_ON: &str = "x-evoker-add-on";
/// Which screen of the core a frame of an add-on stands in for.
const PLACE: &str = "x-evoker-place";

#[derive(Clone)]
struct Server {
    api: Arc<Api>,
    host: Arc<Host>,
    /// Where an add-on is only tried, whoever opens it is the person.
    open: bool,
    door: Arc<Door>,
}

pub fn router(host: Arc<Host>, open: bool) -> Result<Router> {
    let door = Arc::new(Door::new()?);
    let router = Router::new()
        .route("/graphql", post(graphql))
        .route("/own", post(own))
        .route("/me", get(me))
        .route("/connectors", get(connectors))
        .route("/connectors/{id}/models", get(models))
        .route("/invite", post(invite))
        .route("/ways", get(ways).post(use_way))
        .route(
            "/backups",
            get(backups)
                .post(add_backup)
                .layer(DefaultBodyLimit::disable()),
        )
        .route("/backups/{id}", get(backup))
        .route("/files", post(add_file).layer(DefaultBodyLimit::disable()))
        .route("/files/{id}", get(file))
        .route("/artifacts/{id}", get(artifact))
        .route("/repositories/{id}", get(repository))
        .route("/apps/{repository}", get(app))
        .fallback(get(screen))
        .route("/sign-in/{code}", get(ask_sign_in).post(sign_in))
        .route("/add-ons/{name}/{secret}/{*file}", get(add_on_file))
        .with_state(Server {
            api: host.api.clone(),
            host,
            open,
            door,
        });
    Ok(router)
}

pub(crate) fn secret(headers: &HeaderMap) -> Option<&str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .find_map(|cookie| cookie.trim().strip_prefix(COOKIE)?.strip_prefix('='))
}

impl Server {
    fn person(&self, headers: &HeaderMap) -> std::result::Result<Caller, Response> {
        if self.open {
            return Ok(Caller::Person(0));
        }
        let person = secret(headers)
            .and_then(|secret| self.api.store().signed_in(secret).ok())
            .flatten();
        person.map(Caller::Person).ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "sign in first" })),
            )
                .into_response()
        })
    }

    /// The person, of a request that this Evoker's own page made.
    fn own_page(&self, headers: &HeaderMap) -> std::result::Result<Caller, Response> {
        if !headers.contains_key(HEADER) {
            return Err((StatusCode::FORBIDDEN, "not from a page of Evoker").into_response());
        }
        self.person(headers)
    }
}

async fn graphql(
    State(server): State<Server>,
    headers: HeaderMap,
    Json(mut request): Json<async_graphql::Request>,
) -> Response {
    let caller = match server.own_page(&headers) {
        Ok(caller) => caller,
        Err(refused) => return refused,
    };
    let person = caller.clone();
    // A frame of an add-on asks through the page around it, which says whose it is.
    let caller = match headers.get(ADD_ON).and_then(|name| name.to_str().ok()) {
        None => caller,
        Some(name) => {
            let add_on = server.api.store().add_on(name);
            match add_on.map(|found| found.filter(|add_on| add_on.on)) {
                Ok(Some(add_on)) => match add_on.caller(false) {
                    Ok(caller) => {
                        // Only where one stands in for the chat or the home, what is said is the person's.
                        let place = headers.get(PLACE).and_then(|place| place.to_str().ok());
                        let typed = place.is_some_and(|place| {
                            ["chat", crate::add_on::HOME].contains(&place)
                                && stands_in(&server.api.store(), &person, place).is_ok_and(
                                    |found| found.is_some_and(|(whose, _)| whose == name),
                                )
                        });
                        if typed {
                            request = request.data(crate::api::Typed(person));
                        }
                        caller
                    }
                    Err(error) => return answer(Err(error)),
                },
                Ok(None) => return answer(Err(Error::Missing(format!("add-on {name}")))),
                Err(error) => return answer(Err(error)),
            }
        }
    };
    let streams = headers
        .get(header::ACCEPT)
        .and_then(|accept| accept.to_str().ok())
        .is_some_and(|accept| accept.contains("text/event-stream"));
    if streams {
        let events = server.api.listen(caller, request).map(|response| {
            let data = serde_json::to_string(&response).unwrap_or_default();
            Ok::<_, Infallible>(Event::default().event("next").data(data))
        });
        return Sse::new(events)
            .keep_alive(KeepAlive::default())
            .into_response();
    }
    Json(server.api.ask(caller, request).await).into_response()
}

/// What no key can do, and the API does not have.
#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Own {
    Answer {
        question: i64,
        answer: String,
    },
    StopWork {
        id: i64,
    },
    AddConnector {
        name: String,
        runtime: String,
        service: Option<String>,
        url: Option<String>,
        key: Option<String>,
    },
    ChangeConnector {
        id: i64,
        name: String,
        key: Option<String>,
    },
    RemoveConnector {
        id: i64,
    },
    AddAgent {
        name: String,
        connector: i64,
        model: String,
        effort: Option<String>,
        at_once: i64,
    },
    ChangeAgent {
        id: i64,
        name: String,
        connector: Option<i64>,
        model: String,
        effort: Option<String>,
        at_once: i64,
        leads: bool,
        retired: bool,
    },
    Set {
        name: String,
        value: String,
    },
    /// Looks for a newer version of Evoker now.
    LookForUpdate,
    /// Gets it.
    Update,
    SignOutDevice {
        id: String,
    },
    SetTheme {
        theme: String,
    },
    /// Has a card or page of an add-on stand in for one of the core's, or that one again.
    SetScreen {
        place: String,
        add_on: Option<String>,
    },
    /// Puts the cards of a page, or of the home, where the person wants them.
    Arrange {
        device: String,
        page: String,
        cards: Option<Vec<serde_json::Value>>,
    },
    AddPage {
        id: String,
        title: String,
    },
    RenamePage {
        id: String,
        title: String,
    },
    RemovePage {
        id: String,
    },
    OrderPages {
        menu: Vec<String>,
    },
    /// Gets an add-on from elsewhere, and asks about it.
    GetAddOn {
        from: String,
    },
    SwitchAddOn {
        name: String,
        on: bool,
    },
    LimitAddOn {
        name: String,
        cents: Option<i64>,
    },
    /// Has this device told of some kinds of things.
    Notify {
        endpoint: String,
        key: String,
        auth: String,
        kinds: Vec<String>,
    },
    NotifyNoMore,
    TryNotify,
    /// A page is in front of the person, or no longer.
    There {
        there: bool,
    },
    /// Brings in a repository that is elsewhere.
    BringIn {
        url: String,
        sends: Option<String>,
    },
    ChangeRemote {
        repository: i64,
        sends: String,
    },
    LookAgain {
        repository: i64,
    },
    /// Puts formal checks off while things are built, or has them run again.
    CheckModelsLater {
        later: bool,
    },
    /// Has a formal model checked anew.
    CheckModel {
        id: i64,
    },
    PutOnGithub {
        repository: i64,
    },
    /// Starts what is in a repository, or a change to it, to look at it.
    OpenApp {
        repository: i64,
        work: Option<i64>,
    },
    CloseApp {
        repository: i64,
        work: Option<i64>,
    },
    /// Whether it may use the person's sign-in to Claude Code.
    LetApp {
        repository: i64,
        may: bool,
    },
    /// Has an agent find out how it starts.
    FindOutApp {
        repository: i64,
    },
    /// Says of a change, or of what its agent is doing, what is to be different.
    NotLikeThis {
        work: i64,
        text: String,
        #[serde(default)]
        files: Vec<i64>,
    },
    Github {
        how: String,
        #[serde(default)]
        token: String,
    },
    MakeBackup,
    RemoveBackup {
        id: String,
    },
    GoBack {
        id: String,
    },
    RemoveAddOn {
        name: String,
        things: bool,
    },
    SetKey {
        add_on: String,
        name: String,
        value: String,
    },
    SetPassword {
        password: String,
    },
    RemovePassword,
    AddPasskey(signing::NewPasskey),
    RemovePasskey {
        id: String,
    },
    SignOut,
}

async fn own(State(server): State<Server>, headers: HeaderMap, Json(own): Json<Own>) -> Response {
    let by = match server.own_page(&headers) {
        Ok(by) => by,
        Err(refused) => return refused,
    };
    // These make the API anew, which takes the store by itself.
    match &own {
        Own::There { there } => {
            server
                .host
                .seen(secret(&headers).unwrap_or_default(), *there);
            return answer(Ok(()));
        }
        Own::TryNotify => {
            let (host, secret) = (
                server.host.clone(),
                secret(&headers).unwrap_or_default().to_owned(),
            );
            return slowly(move || {
                let push = host.api.store().push_of(&secret)?;
                let note = crate::store::Note {
                    kind: "needs",
                    title: "This is how it looks".into(),
                    text: "Evoker tells you here when it needs you.".into(),
                    open: "/".into(),
                    name: "try".into(),
                };
                crate::push::send(&host, &push, &note)
            })
            .await;
        }
        Own::BringIn { url, sends } => {
            let (host, url, sends) = (server.host.clone(), url.clone(), sends.clone());
            return slowly(move || {
                crate::landing::bring_in(&host, &by, &url, sends.as_deref()).map(drop)
            })
            .await;
        }
        Own::ChangeRemote { repository, sends } => {
            let (host, repository, sends) = (server.host.clone(), *repository, sends.clone());
            return slowly(move || crate::landing::change(&host, &by, repository, &sends)).await;
        }
        Own::LookAgain { repository } => {
            let (host, repository) = (server.host.clone(), *repository);
            return slowly(move || {
                let remote = host.api.store().remote(repository)?;
                remote.map_or(Ok(()), |remote| crate::landing::sync(&host, &remote))
            })
            .await;
        }
        Own::OpenApp { repository, work } => {
            let (host, key) = (server.host.clone(), app_key(*repository, *work));
            return slowly(move || crate::apps::open(&host, key).map(drop)).await;
        }
        Own::CloseApp { repository, work } => {
            let (host, key) = (server.host.clone(), app_key(*repository, *work));
            return slowly(move || {
                host.apps.close(key);
                Ok(())
            })
            .await;
        }
        Own::LetApp { repository, may } => {
            return answer(crate::apps::let_use(&server.host, &by, *repository, *may));
        }
        Own::PutOnGithub { repository } => {
            let (host, repository) = (server.host.clone(), *repository);
            return slowly(move || crate::owners::put(&host, &by, repository, None)).await;
        }
        Own::Github { how, token } => {
            let (host, how, token) = (server.host.clone(), how.clone(), token.clone());
            return slowly(move || crate::landing::sign_in(&host, &by, &how, &token)).await;
        }
        Own::LookForUpdate => {
            let host = server.host.clone();
            return slowly(move || crate::update::look(&host)).await;
        }
        Own::Update => {
            let host = server.host.clone();
            return slowly(move || {
                let Some(version) = crate::update::waiting(&host.api.store())? else {
                    return crate::error::refused("there is no newer one");
                };
                update(&host, &by, &version)
            })
            .await;
        }
        Own::SetPassword { password } => {
            let (api, password) = (server.api.clone(), password.clone());
            return slowly(move || signing::set_password(&api, &by, &password)).await;
        }
        Own::AddPasskey(new) => {
            let mut store = server.api.store();
            let done = server
                .door
                .add_passkey(&mut store, &by, new, &device(&headers));
            return answer(done);
        }
        Own::GetAddOn { from } => {
            let (host, from) = (server.host.clone(), from.clone());
            return slowly(move || host.get(&from).map(drop)).await;
        }
        Own::MakeBackup => {
            let host = server.host.clone();
            return slowly(move || {
                crate::backup::make(&host.data, crate::backup::Why::Asked).map(drop)
            })
            .await;
        }
        Own::RemoveBackup { id } => {
            return answer(crate::backup::remove(&server.host.data, &by, id));
        }
        Own::GoBack { id } => {
            let (host, id) = (server.host.clone(), id.clone());
            return slowly(move || crate::backup::restore(&host, &by, &id)).await;
        }
        Own::SwitchAddOn { name, on } => return answer(server.host.switch(&by, name, *on)),
        Own::RemoveAddOn { name, things } => {
            return answer(server.host.uninstall(&by, name, *things));
        }
        Own::Answer {
            question,
            answer: said,
        } if said == "Yes" => {
            let offered = server.api.store().offered(*question);
            let done = offered.and_then(|offered| match offered {
                Some((repository, commit)) => server.host.install(&by, repository, &commit),
                None => Ok(()),
            });
            if done.is_err() {
                return answer(done);
            }
            let put = server.api.store().to_put(*question);
            match put {
                Err(error) => return answer(Err(error)),
                Ok(None) => {}
                Ok(Some((repository, owner, name))) => {
                    let (host, question) = (server.host.clone(), *question);
                    return slowly(move || {
                        let place = Some((owner.as_str(), name.as_str()));
                        crate::owners::put(&host, &by, repository, place)?;
                        host.api.store().answer(&by, question, "Yes")
                    })
                    .await;
                }
            }
            let newer = server.api.store().to_update(*question);
            match newer {
                Err(error) => return answer(Err(error)),
                Ok(None) => {}
                Ok(Some(version)) => {
                    let host = server.host.clone();
                    return slowly(move || update(&host, &by, &version)).await;
                }
            }
            let url = server.api.store().to_bring_in(*question);
            match url {
                Err(error) => return answer(Err(error)),
                Ok(None) => {}
                Ok(Some(url)) => {
                    let (host, question) = (server.host.clone(), *question);
                    return slowly(move || {
                        let id = crate::landing::bring_in(&host, &by, &url, None)?;
                        let said = format!("Yes. It is repository {id}.");
                        host.api.store().answer(&by, question, &said)
                    })
                    .await;
                }
            }
        }
        _ => {}
    }
    let mut store = server.api.store();
    let done = match own {
        Own::SetKey {
            add_on,
            name,
            value,
        } => store.set_key(&by, &add_on, &name, &value),
        Own::SwitchAddOn { .. }
        | Own::RemoveAddOn { .. }
        | Own::MakeBackup
        | Own::GetAddOn { .. }
        | Own::SetPassword { .. }
        | Own::AddPasskey(..)
        | Own::LookForUpdate
        | Own::Update
        | Own::BringIn { .. }
        | Own::ChangeRemote { .. }
        | Own::LookAgain { .. }
        | Own::PutOnGithub { .. }
        | Own::OpenApp { .. }
        | Own::CloseApp { .. }
        | Own::LetApp { .. }
        | Own::Github { .. }
        | Own::TryNotify
        | Own::There { .. }
        | Own::RemoveBackup { .. }
        | Own::GoBack { .. } => Ok(()),
        Own::LimitAddOn { name, cents } => store.limit_add_on(&by, &name, cents),
        Own::Answer { question, answer } => store.answer(&by, question, &answer),
        Own::FindOutApp { repository } => store
            .delegate(
                None,
                "Find out how it starts",
                &crate::apps::find_out(),
                true,
                Some(repository),
                None,
                None,
                None,
            )
            .map(drop),
        Own::NotLikeThis { work, text, files } => store
            .check_files(None, &files)
            .and_then(|()| store.give_files(work, &files))
            .and_then(|()| match store.change(work)?.held {
                true => store.send_back_by(&by, work, &text),
                false => store.tell_work(&by, work, &format!("The person: {text}")),
            }),
        Own::CheckModelsLater { later } => store.put_models_off(&by, later),
        Own::CheckModel { id } => store.check_model_again(&by, id),
        Own::StopWork { id } => store.stop_work(&by, id),
        Own::AddConnector {
            name,
            runtime,
            service,
            url,
            key,
        } => runtime.parse().and_then(|runtime| {
            let given = |text: Option<String>| {
                text.map(|text| text.trim().to_owned())
                    .filter(|text| !text.is_empty())
            };
            let new = crate::connector::Connector {
                id: 0,
                name,
                runtime,
                service,
                url: given(url),
                key: given(key),
            };
            store.add_connector(&by, &new).map(|_| ())
        }),
        Own::ChangeConnector { id, name, key } => {
            store.change_connector(&by, id, &name, key.as_deref())
        }
        Own::RemoveConnector { id } => store.remove_connector(&by, id),
        Own::AddAgent {
            name,
            connector,
            model,
            effort,
            at_once,
        } => store
            .add_agent(&by, &name, connector, &model, effort.as_deref(), at_once)
            .map(|_| ()),
        Own::ChangeAgent {
            id,
            name,
            connector,
            model,
            effort,
            at_once,
            leads,
            retired,
        } => store.change_agent(
            &by,
            id,
            &name,
            connector,
            &model,
            effort.as_deref(),
            at_once,
            leads,
            retired,
        ),
        Own::Notify {
            endpoint,
            key,
            auth,
            kinds,
        } => {
            let push = crate::store::Push {
                sign_in: String::new(),
                endpoint,
                key,
                auth,
                kinds,
            };
            store.set_push(secret(&headers).unwrap_or_default(), Some(&push))
        }
        Own::NotifyNoMore => store.set_push(secret(&headers).unwrap_or_default(), None),
        Own::Set { name, value } => store.change_setting(&by, &name, &value),
        Own::SignOutDevice { id } => store.sign_out_device(&by, &id),
        Own::SetTheme { theme } => store.set(&by, &personal(&by, "theme"), &theme),
        Own::SetScreen { place, add_on } => set_screen(&mut store, &by, &place, add_on),
        Own::Arrange {
            device,
            page,
            cards,
        } => pages::arrange(&mut store, &by, &device, &page, cards),
        Own::AddPage { id, title } => pages::add(&mut store, &by, &id, &title),
        Own::RenamePage { id, title } => pages::rename(&mut store, &by, &id, &title),
        Own::RemovePage { id } => pages::remove(&mut store, &by, &id),
        Own::OrderPages { menu } => pages::order(&mut store, &by, &menu),
        Own::RemovePassword => store.set_password(&by, None),
        Own::RemovePasskey { id } => store.remove_passkey(&by, &id),
        Own::SignOut => store.sign_out(secret(&headers).unwrap_or_default()),
    };
    answer(done)
}

/// Does what takes a while, beside the rest.
/// Gets a newer version, and begins again as that. Whoever asked no longer has to be answered.
fn update(host: &Arc<Host>, by: &Caller, version: &str) -> Result<()> {
    crate::update::get(host, by, version)?;
    host.api.store().is_updated(by, version)?;
    crate::update::begin_again(host);
    Ok(())
}

async fn slowly(what: impl FnOnce() -> Result<()> + Send + 'static) -> Response {
    let done = tokio::task::spawn_blocking(what).await;
    answer(done.unwrap_or_else(|error| Err(Error::Refused(error.to_string()))))
}

async fn backups(State(server): State<Server>, headers: HeaderMap) -> Response {
    if let Err(refused) = server.own_page(&headers) {
        return refused;
    }
    let failed = server
        .host
        .no_backup
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();
    let data = &server.host.data;
    let there = crate::backup::list(data).and_then(|all| Ok((all, crate::backup::room(data)?)));
    match there {
        Ok((all, room)) => {
            Json(json!({ "failed": failed, "all": all, "room": room })).into_response()
        }
        Err(error) => answer(Err(error)),
    }
}

/// One as a file.
async fn backup(
    State(server): State<Server>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let by = match server.person(&headers) {
        Ok(by) => by,
        Err(refused) => return refused,
    };
    let (host, name) = (server.host.clone(), format!("evoker-{id}.tar.gz"));
    let packed =
        tokio::task::spawn_blocking(move || crate::backup::pack(&host.data, &by, &id)).await;
    let file = match packed {
        Ok(Ok(file)) => file,
        Ok(Err(error)) => return answer(Err(error)),
        Err(error) => return answer(Err(Error::Refused(error.to_string()))),
    };
    let size = file.metadata().map(|meta| meta.len()).unwrap_or_default();
    let pieces = async_graphql::futures_util::stream::unfold(file, |mut file| async move {
        let mut piece = vec![0; 256 * 1024];
        match std::io::Read::read(&mut file, &mut piece) {
            Ok(0) => None,
            Ok(read) => {
                piece.truncate(read);
                Some((Ok::<_, std::io::Error>(piece), file))
            }
            Err(error) => Some((Err(error), file)),
        }
    });
    (
        [
            (header::CONTENT_TYPE, "application/gzip".to_owned()),
            (header::CONTENT_LENGTH, size.to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{name}\""),
            ),
        ],
        axum::body::Body::from_stream(pieces),
    )
        .into_response()
}

async fn add_backup(
    State(server): State<Server>,
    headers: HeaderMap,
    body: axum::body::Body,
) -> Response {
    let by = match server.own_page(&headers) {
        Ok(by) => by,
        Err(refused) => return refused,
    };
    let file = match keep_body(&server.host.data, body, u64::MAX).await {
        Ok(file) => file,
        Err(error) => return answer(Err(error)),
    };
    let host = server.host.clone();
    slowly(move || {
        let file = std::io::BufReader::new(file.reopen()?);
        crate::backup::unpack(&host.data, &by, file).map(drop)
    })
    .await
}

/// What a page sends, as a file.
async fn keep_body(
    data: &std::path::Path,
    body: axum::body::Body,
    most: u64,
) -> Result<tempfile::NamedTempFile> {
    let mut file = tempfile::NamedTempFile::new_in(data)?;
    let mut pieces = body.into_data_stream();
    let mut size = 0;
    while let Some(piece) = pieces.next().await {
        let piece = piece.map_err(|_| Error::Refused("it did not arrive whole".into()))?;
        size += piece.len() as u64;
        if size > most {
            return Err(Error::Refused(format!(
                "it may have at most {} MB",
                most / 1024 / 1024
            )));
        }
        std::io::Write::write_all(&mut file, &piece)?;
    }
    Ok(file)
}

fn answer(done: Result<()>) -> Response {
    match done {
        Ok(()) => Json(json!({})).into_response(),
        Err(error) => {
            let status = match error {
                Error::Missing(_) => StatusCode::NOT_FOUND,
                Error::Refused(_) => StatusCode::UNPROCESSABLE_ENTITY,
                _ => StatusCode::INTERNAL_SERVER_ERROR,
            };
            (status, Json(json!({ "error": error.to_string() }))).into_response()
        }
    }
}

/// A link for another device, and a picture of it for a phone's camera.
async fn invite(State(server): State<Server>, headers: HeaderMap) -> Response {
    let by = match server.own_page(&headers) {
        Ok(by) => by,
        Err(refused) => return refused,
    };
    let text = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
    let scheme = text("x-forwarded-proto")
        .filter(|proto| *proto == "https")
        .unwrap_or("http");
    let Some(host) = text("host") else {
        return answer(Err(Error::Refused(
            "where this Evoker is, is not known".into(),
        )));
    };
    let code = server.api.store().invite_device(&by);
    let made = code.and_then(|code| {
        let link = format!("{scheme}://{host}/sign-in/{code}");
        let picture = qrcode::QrCode::new(&link)
            .map_err(|error| Error::Refused(error.to_string()))?
            .render::<qrcode::render::svg::Color>()
            .min_dimensions(200, 200)
            .build();
        Ok(json!({ "link": link, "picture": picture }))
    });
    match made {
        Ok(made) => Json(made).into_response(),
        Err(error) => answer(Err(error)),
    }
}

/// What a person calls the device they are on.
fn device(headers: &HeaderMap) -> String {
    let agent = headers
        .get(header::USER_AGENT)
        .and_then(|agent| agent.to_str().ok())
        .unwrap_or_default();
    let first = |all: &[(&str, &str)]| {
        all.iter()
            .find(|(mark, _)| agent.contains(mark))
            .map(|(_, name)| (*name).to_owned())
    };
    let on = first(&[
        ("iPhone", "iPhone"),
        ("iPad", "iPad"),
        ("Android", "Android"),
        ("Macintosh", "Mac"),
        ("Windows", "Windows"),
        ("CrOS", "Chromebook"),
        ("Linux", "Linux"),
    ]);
    let with = first(&[
        ("Edg", "Edge"),
        ("Firefox", "Firefox"),
        ("FxiOS", "Firefox"),
        ("CriOS", "Chrome"),
        ("Chrome", "Chrome"),
        ("Safari", "Safari"),
    ]);
    match (with, on) {
        (Some(with), Some(on)) => format!("{with} on {on}"),
        (Some(one), None) | (None, Some(one)) => one,
        (None, None) => "Another device".into(),
    }
}

/// The add-on whose card or page stands in for this one of the core, and what the canvas calls it.
fn stands_in(store: &Store, by: &Caller, place: &str) -> Result<Option<(String, String)>> {
    let Some(name) = store.setting(&personal(by, &format!("screen.{place}")))? else {
        return Ok(None);
    };
    // Off, gone or changed, the core's own is there again.
    Ok(store
        .add_on(&name)?
        .filter(|add_on| add_on.on)
        .and_then(|add_on| Some((name, add_on.manifest.instead_of(place)?))))
}

fn set_screen(store: &mut Store, by: &Caller, place: &str, add_on: Option<String>) -> Result<()> {
    let name = add_on.unwrap_or_default();
    if !name.is_empty() {
        let found = store.add_on(&name)?.ok_or(Error::Missing(name.clone()))?;
        if found.manifest.instead_of(place).is_none() {
            return Err(Error::Refused(format!("{name} has nothing for that")));
        }
    } else if !crate::add_on::CARDS.contains(&place) && place != crate::add_on::HOME {
        return Err(Error::Missing(place.into()));
    }
    store.set(by, &personal(by, &format!("screen.{place}")), &name)
}

fn personal(by: &Caller, name: &str) -> String {
    format!("{}/{name}", by.key())
}

/// The person, and how they have set things.
async fn me(State(server): State<Server>, headers: HeaderMap) -> Response {
    let by = match server.own_page(&headers) {
        Ok(by) => by,
        Err(refused) => return refused,
    };
    let mut store = server.api.store();
    let push_key = crate::push::public_key(&mut store).ok();
    if let Some(secret) = secret(&headers) {
        let _ = store.here(secret, &device(&headers));
    }
    let read = || -> Result<serde_json::Value> {
        let kept = |name: &str| store.setting(&personal(&by, name));
        let own_pages = pages::all(&store, &by)?;
        let mut canvases = serde_json::Map::new();
        canvases.insert(pages::HOME.into(), pages::cards(&store, &by, pages::HOME)?);
        for page in &own_pages {
            canvases.insert(page.id.clone(), pages::cards(&store, &by, &page.id)?);
        }
        let add_ons: Vec<serde_json::Value> = store
            .add_ons()?
            .into_iter()
            .map(|add_on| {
                let manifest = &add_on.manifest;
                let wants: Vec<String> = manifest.wants.iter().map(crate::host::in_words).collect();
                let given = store.keys(&manifest.name).unwrap_or_default();
                let keys: Vec<serde_json::Value> = manifest
                    .keys
                    .iter()
                    .map(|key| {
                        let there = given.iter().any(|one| one.name == key.name && one.site == key.site);
                        json!({ "name": key.name, "title": key.title, "site": key.site, "help": key.help, "given": there })
                    })
                    .collect();
                json!({
                    "keys": keys,
                    "name": manifest.name,
                    "title": if manifest.title.is_empty() { &manifest.name } else { &manifest.title },
                    "on": add_on.on,
                    "why": add_on.why,
                    "base": format!("/add-ons/{}/{}/", manifest.name, add_on.secret),
                    "cards": manifest.cards,
                    "pages": manifest.pages,
                    "wants": wants,
                    "startsWork": manifest.work().is_some(),
                    "dayCents": add_on.day_cents,
                    "spentDayCents": store.spent_by_add_on(&manifest.name).unwrap_or_default(),
                })
            })
            .collect();
        let mut screens = serde_json::Map::new();
        for place in crate::add_on::CARDS
            .into_iter()
            .chain([crate::add_on::HOME])
        {
            if let Some((_, piece)) = stands_in(&store, &by, place)? {
                screens.insert(place.into(), piece.into());
            }
        }
        Ok(json!({
            "addOns": add_ons,
            "name": match by { Caller::Person(id) => store.person_name(id)?, _ => None },
            "theme": kept("theme")?.unwrap_or_else(|| "dark".into()),
            "settings": store.settings()?,
            "appsMay": crate::apps::said(&store)?,
            "spent": { "day": store.spent_lately()?.0, "week": store.spent_lately()?.1 },
            "waits": store.waits()?.map(crate::store::Waits::name),
            "disk": crate::disk::Room::of(&server.host.data).ok().map(|room| json!({ "free": room.free, "all": room.all })),
            "paused": store.paused()?.map(|(by, until)| json!({ "by": by, "until": until })),
            "devices": store.devices(&by, secret(&headers).unwrap_or_default())?,
            "ways": store.own_ways(&by)?,
            "pushKey": push_key,
            "github": crate::landing::signed_in(&store)?,
            "version": version(),
            "newer": crate::update::waiting(&store)?,
            "updates": crate::update::place().is_some(),
            "modelsLater": store.models_later()?,
            "screens": screens,
            "pages": own_pages,
            "canvases": canvases,
            "menu": pages::menu(&store, &by)?,
        }))
    };
    match read() {
        Ok(me) => Json(me).into_response(),
        Err(error) => answer(Err(error)),
    }
}

/// What offers models, for the person's own page. A token is never shown again.
async fn connectors(State(server): State<Server>, headers: HeaderMap) -> Response {
    if let Err(refused) = server.own_page(&headers) {
        return refused;
    }
    let read = || -> Result<serde_json::Value> {
        let store = server.api.store();
        let all: Result<Vec<serde_json::Value>> = store
            .connectors()?
            .into_iter()
            .map(|one| {
                Ok(json!({
                    "id": one.id,
                    "name": one.name,
                    "runtime": one.runtime.to_string(),
                    "service": one.service,
                    "url": one.url,
                    "token": one.key.is_some(),
                    "problem": one.problem(),
                    "efforts": crate::runtime::efforts(one.runtime),
                    "allowance": store.allowance(one.id)?,
                }))
            })
            .collect();
        let services: Vec<serde_json::Value> = crate::connector::SERVICES
            .iter()
            .map(|(name, title, _)| json!({ "name": name, "title": title }))
            .collect();
        Ok(json!({ "all": all?, "services": services }))
    };
    match read() {
        Ok(all) => Json(all).into_response(),
        Err(error) => answer(Err(error)),
    }
}

async fn models(State(server): State<Server>, headers: HeaderMap, Path(id): Path<i64>) -> Response {
    if let Err(refused) = server.own_page(&headers) {
        return refused;
    }
    let found = tokio::task::spawn_blocking(move || {
        let connector = server.api.store().connector(id)?;
        connector.models()
    })
    .await;
    match found {
        Ok(Ok(models)) => Json(
            models
                .into_iter()
                .map(|(id, title)| json!({ "id": id, "title": title }))
                .collect::<Vec<_>>(),
        )
        .into_response(),
        Ok(Err(error)) => answer(Err(error)),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// The version, and after a `+` which build its screens are of. Screens that are open load anew when it changes,
/// so two builds with the same number must differ.
fn version() -> String {
    let made = Screens::get("index.html").map(|page| page.metadata.sha256_hash());
    let build: String = made
        .iter()
        .flatten()
        .take(4)
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!("{}+{build}", env!("CARGO_PKG_VERSION"))
}

/// The core's own screens, as they were built.
#[derive(rust_embed::RustEmbed)]
#[folder = "client/dist"]
struct Screens;

/// DOORS are the ports where what was built is opened, on this same computer.
const POLICY: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'self'; \
    form-action 'self'; connect-src 'self' DOORS; frame-src 'self' DOORS; frame-ancestors 'none'";

fn app_key(repository: i64, work: Option<i64>) -> crate::apps::Key {
    use crate::apps::Which;
    (repository, work.map_or(Which::Mine, Which::Change))
}

#[derive(Deserialize)]
struct Tried {
    work: Option<i64>,
}

/// How an app stands that the person opens.
async fn app(
    State(server): State<Server>,
    headers: HeaderMap,
    Path(repository): Path<i64>,
    axum::extract::Query(Tried { work }): axum::extract::Query<Tried>,
) -> Response {
    if let Err(refused) = server.own_page(&headers) {
        return refused;
    }
    let host = server.host.clone();
    let read = move || crate::apps::about(&host, app_key(repository, work));
    match tokio::task::spawn_blocking(read).await {
        Ok(Ok(about)) => Json(about).into_response(),
        Ok(Err(error)) => answer(Err(error)),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// The addresses of those ports, as the browser that asks knows this computer.
fn doors(server: &Server, headers: &HeaderMap) -> String {
    let first = server.api.store().number("app.port").ok().flatten();
    let first = first.unwrap_or_default();
    let host = headers
        .get(header::HOST)
        .and_then(|host| host.to_str().ok())
        .and_then(|host| host.parse::<axum::http::uri::Authority>().ok());
    let Some(host) = host else {
        return String::new();
    };
    (first..first + i64::from(crate::apps::DOORS))
        .map(|port| format!("{}:{port}", host.host()))
        .collect::<Vec<_>>()
        .join(" ")
}

async fn screen(
    State(server): State<Server>,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    let path = uri.path().trim_start_matches('/');
    let Some((name, file)) = Screens::get(path)
        .map(|file| (path, file))
        .or_else(|| Screens::get("index.html").map(|file| ("index.html", file)))
    else {
        return (StatusCode::NOT_FOUND, "the screens were not built").into_response();
    };
    // The names of built files change with what is in them.
    let keep = if name.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    (
        [
            (header::CONTENT_TYPE, file.metadata.mimetype().to_owned()),
            (header::CACHE_CONTROL, keep.to_owned()),
            (
                header::CONTENT_SECURITY_POLICY,
                POLICY.replace("DOORS", &doors(&server, &headers)),
            ),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
            // The frames of add-ons have no origin, and use the look and the helper. All of this is
            // public.
            (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".to_owned()),
        ],
        file.data.into_owned(),
    )
        .into_response()
}

/// What a frame of an add-on may load: its own files, and Evoker's look. It reaches nothing else.
const FRAME_POLICY: &str = "default-src 'self'; script-src 'self' 'unsafe-inline'; \
    style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: IMAGES; font-src 'self' data:; \
    connect-src 'none'; form-action 'none'; frame-src 'none'; frame-ancestors 'self'; \
    sandbox allow-scripts allow-forms allow-modals";

async fn add_on_file(
    State(server): State<Server>,
    Path((name, secret, file)): Path<(String, String, String)>,
) -> Response {
    let found = server.api.store().add_on(&name).ok().flatten();
    let Some(add_on) = found.filter(|add_on| add_on.on && add_on.secret == secret) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let read = || -> Option<Vec<u8>> {
        if file
            .split('/')
            .any(|part| part.is_empty() || part.starts_with('.'))
        {
            return None;
        }
        // A link in the repository leads nowhere outside it.
        let folder = server.host.folder(&add_on).canonicalize().ok()?;
        let path = folder.join(&file).canonicalize().ok()?;
        path.starts_with(&folder)
            .then(|| std::fs::read(path).ok())?
    };
    let Some(content) = read() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    // Pictures of the sites it may reach anyway.
    let images: Vec<String> = add_on
        .manifest
        .sites()
        .iter()
        .map(|site| {
            if site == "*" {
                "https:".into()
            } else {
                format!("https://{site}")
            }
        })
        .collect();
    let images = images.join(" ");
    let kind = mime_guess::from_path(&file).first_or_octet_stream();
    (
        [
            (header::CONTENT_TYPE, kind.to_string()),
            (header::CACHE_CONTROL, "no-cache".to_owned()),
            (
                header::CONTENT_SECURITY_POLICY,
                FRAME_POLICY.replace("IMAGES", &images),
            ),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
            (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".to_owned()),
        ],
        content,
    )
        .into_response()
}

/// The newest version of a repository, to keep.
async fn repository(
    State(server): State<Server>,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Response {
    if let Err(refused) = server.person(&headers) {
        return refused;
    }
    match crate::git::zip(&server.host.data, id) {
        Ok(content) => (
            [
                (header::CONTENT_TYPE, "application/zip"),
                (header::CONTENT_DISPOSITION, "attachment"),
            ],
            content,
        )
            .into_response(),
        Err(error) => answer(Err(error)),
    }
}

async fn artifact(
    State(server): State<Server>,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Response {
    if let Err(refused) = server.person(&headers) {
        return refused;
    }
    let path = server.host.data.join("artifacts").join(id.to_string());
    let name = server.api.store().artifact(id).map(|one| one.name);
    match name {
        Ok(name) if is_page(&name) => mock(&path),
        _ => kept(&path),
    }
}

fn is_page(name: &str) -> bool {
    let name = name.to_lowercase();
    name.ends_with(".html") || name.ends_with(".htm")
}

/// What a page that an agent attached may do: run what is in it. It has no origin, so it is nobody
/// here, and it reaches nothing, neither Evoker nor the internet.
const MOCK_POLICY: &str = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; \
    style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; \
    form-action 'none'; base-uri 'none'; frame-ancestors 'self'; \
    sandbox allow-scripts allow-forms allow-modals";

fn mock(path: &std::path::Path) -> Response {
    let Ok(content) = std::fs::read(path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    (
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CONTENT_SECURITY_POLICY, MOCK_POLICY),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::CACHE_CONTROL, "private, no-cache"),
        ],
        content,
    )
        .into_response()
}

/// A file somebody gave or an agent made. Only a picture is shown, and nothing ever as a page of
/// Evoker's: see [`mock`] for the pages that agents make.
fn kept(path: &std::path::Path) -> Response {
    let Ok(content) = std::fs::read(path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let (kind, how) = match picture(&content) {
        Some(kind) => (kind, "inline"),
        None => ("application/octet-stream", "attachment"),
    };
    (
        [
            (header::CONTENT_TYPE, kind),
            (header::CONTENT_DISPOSITION, how),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; sandbox",
            ),
            (
                header::CACHE_CONTROL,
                "private, max-age=31536000, immutable",
            ),
        ],
        content,
    )
        .into_response()
}

/// What picture this is, by how it begins. One that is drawn from text could do more than show.
fn picture(content: &[u8]) -> Option<&'static str> {
    match content {
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', ..] => Some("image/gif"),
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => Some("image/webp"),
        _ => None,
    }
}

const MAX_FILE: u64 = 50 * 1024 * 1024;

/// Keeps a file for a message that a person writes.
async fn add_file(
    State(server): State<Server>,
    headers: HeaderMap,
    axum::extract::Query(asked): axum::extract::Query<std::collections::HashMap<String, String>>,
    body: axum::body::Body,
) -> Response {
    let by = match server.own_page(&headers) {
        Ok(by) => by,
        Err(refused) => return refused,
    };
    let data = &server.host.data;
    let keep = async || -> Result<i64> {
        let folder = data.join("files");
        crate::private::create_dir_all(&folder)?;
        let file = keep_body(data, body, MAX_FILE).await?;
        let bytes = file.as_file().metadata()?.len();
        let name = asked.get("name").map(String::as_str).unwrap_or_default();
        let id = server.api.store().add_file(&by, name, bytes)?;
        file.persist(folder.join(id.to_string()))
            .map_err(|error| error.error)?;
        Ok(id)
    };
    match keep().await {
        Ok(id) => Json(json!({ "id": id.to_string() })).into_response(),
        Err(error) => answer(Err(error)),
    }
}

async fn file(State(server): State<Server>, headers: HeaderMap, Path(id): Path<i64>) -> Response {
    if let Err(refused) = server.person(&headers) {
        return refused;
    }
    kept(&server.host.data.join("files").join(id.to_string()))
}

/// A preview of a link would use it up, so it takes a press.
async fn ask_sign_in() -> Response {
    axum::response::Html(
        "<!doctype html><meta name=viewport content='width=device-width'><title>Evoker</title>\
         <style>body{background:#0b0d10;color:#e8ebee;font:18px system-ui;display:grid;\
         place-items:center;height:90vh}button{font:inherit;padding:14px 28px;border:0;\
         border-radius:10px;background:#c8f542;color:#0b0d10}</style>\
         <form method=post><button>Sign in to Evoker</button></form>",
    )
    .into_response()
}

async fn sign_in(
    State(server): State<Server>,
    headers: HeaderMap,
    Path(code): Path<String>,
) -> Response {
    let secret = match server.api.store().sign_in(&code) {
        Ok(secret) => secret,
        Err(error) => return (StatusCode::FORBIDDEN, error.to_string()).into_response(),
    };
    (
        [(header::SET_COOKIE, cookie(&headers, &secret))],
        Redirect::to("/"),
    )
        .into_response()
}

/// What the browser keeps from then on.
fn cookie(headers: &HeaderMap, secret: &str) -> String {
    let secure = headers
        .get("x-forwarded-proto")
        .is_some_and(|proto| proto == "https");
    format!(
        "{COOKIE}={secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=5184000{}",
        if secure { "; Secure" } else { "" }
    )
}

/// Only a page of Evoker asks these, though nobody has to be signed in for them.
fn from_a_page(headers: &HeaderMap) -> std::result::Result<(), Response> {
    if headers.contains_key(HEADER) {
        return Ok(());
    }
    Err((StatusCode::FORBIDDEN, "not from a page of Evoker").into_response())
}

/// The ways to sign in there are, and something for a passkey to sign.
async fn ways(
    State(server): State<Server>,
    headers: HeaderMap,
    axum::extract::Query(asked): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> Response {
    if let Err(refused) = from_a_page(&headers) {
        return refused;
    }
    let read = || -> Result<serde_json::Value> {
        let origin = asked.get("at").map(String::as_str).unwrap_or_default();
        let mut ways = server.api.store().ways(origin)?;
        ways["challenge"] = server.door.challenge()?.into();
        Ok(ways)
    };
    match read() {
        Ok(ways) => Json(ways).into_response(),
        Err(error) => answer(Err(error)),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Way {
    Passkey(signing::Used),
    Password {
        #[serde(default)]
        name: String,
        password: String,
    },
}

async fn use_way(
    State(server): State<Server>,
    headers: HeaderMap,
    Json(way): Json<Way>,
) -> Response {
    if let Err(refused) = from_a_page(&headers) {
        return refused;
    }
    let done = tokio::task::spawn_blocking(move || {
        let person = match way {
            Way::Passkey(used) => server.door.with_passkey(&server.api.store(), &used)?,
            Way::Password { name, password } => {
                server.door.with_password(&server.api, &name, &password)?
            }
        };
        server.api.store().sign_in_as(person)
    })
    .await;
    match done {
        Ok(Ok(secret)) => (
            [(header::SET_COOKIE, cookie(&headers, &secret))],
            Json(json!({})),
        )
            .into_response(),
        Ok(Err(error)) => answer(Err(error)),
        Err(error) => answer(Err(Error::Refused(error.to_string()))),
    }
}
