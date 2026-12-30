//! Moves work along that is done but not in yet, and keeps repositories the same as where they came
//! from. What an agent changed gets into the newest version, or out to another place, only here.

use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};

use crate::caller::Caller;
use crate::error::{Error, Result, refused};
use crate::git::{self, MAIN, Merged};
use crate::host::Host;
use crate::outside;
use crate::store::{Held, Remote, SEND_AGAIN, own_line};

const LOOK_EVERY: Duration = Duration::from_millis(500);
/// How often a repository is compared with the one elsewhere, in minutes.
const SYNC_EVERY: i64 = 10;
const GITHUB: &str = "https://github.com/";
/// The settings that say how to sign in there: a token, or that the computer's own is good.
const TOKEN: &str = "github.token";
const COMPUTER: &str = "github.computer";
/// The address GitHub has for the person's commits, which tells nobody their own.
const MAIL: &str = "github.mail";

pub fn start(host: Arc<Host>) {
    let syncing = host.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(LOOK_EVERY);
            if let Err(error) = move_along(&host) {
                eprintln!("evoker: {error}");
            }
        }
    });
    // It may take long, and holds nothing else up.
    std::thread::spawn(move || {
        let mut looked = false;
        loop {
            // Whoever signed in with an earlier version has none yet.
            if !looked {
                looked = true;
                if let Err(error) = learn_mail(&syncing) {
                    eprintln!("evoker: {error}");
                }
            }
            let due = syncing.api.store().remotes_older(SYNC_EVERY);
            for remote in due.unwrap_or_default() {
                let _ = sync(&syncing, &remote);
            }
            std::thread::sleep(Duration::from_secs(5));
        }
    });
}

/// Takes every step that can be taken now.
pub fn move_along(host: &Host) -> Result<()> {
    let all = host.api.store().held()?;
    for held in all {
        let Some(_busy) = host.busy() else {
            return Ok(());
        };
        if let Err(error) = step(host, &held) {
            // Not lost and not tried forever: the person says.
            host.api.store().ask_held(
                held.id,
                held.round,
                &format!("The change is done, but it could not go in: {error}"),
                &[SEND_AGAIN, "Leave it out"],
                "send",
            )?;
        }
    }
    Ok(())
}

fn step(host: &Host, held: &Held) -> Result<()> {
    let store = || host.api.store();
    match held.stage.as_str() {
        "CHECK" => {
            let line = format!("refs/heads/{}", held.line);
            let tip = git::tip(&host.data, held.repository, &line);
            let Some(tip) = tip
                .filter(|tip| !git::is_in(&host.data, held.repository, tip, MAIN).unwrap_or(false))
            else {
                // It changed nothing.
                return store().landed(held.id, None);
            };
            store().look_at(held.id, held.round, &tip)?;
            let (files, added, removed) = git::touches(&host.data, held.repository, &tip)?;
            store().touches(held.id, files, added, removed)?;
            // What came out after its agent was done. One that is still searched holds up nothing that has no rule for it.
            let broken: Vec<String> = crate::checking::news(host, held.id)
                .into_iter()
                .filter_map(|(holds, said)| (!holds).then_some(said))
                .collect();
            if !broken.is_empty() {
                let why = format!(
                    "A formal model you had checked does not hold. Put right what is wrong, the model or what you built, \
                     and submit again.\n\n{}",
                    broken.join("\n\n")
                );
                return store().send_back(held.id, held.round, &why);
            }
            let needs = store().needs(held.id)?;
            let lacks = store().lacks(held.id, &needs.proof)?;
            if lacks.iter().any(|kind| kind == "MODEL") && crate::checking::is_open(host, held.id) {
                return Ok(());
            }
            if !lacks.is_empty() {
                let how: Vec<&str> = lacks
                    .iter()
                    .map(|kind| match kind.as_str() {
                        "TESTS" => "tests that pass (`prove` with TESTS)",
                        "MODEL" => "a formal model that holds (`check_model`)",
                        _ => "a review that passes",
                    })
                    .collect();
                let why = format!("This may only go in with {}.", how.join(" and "));
                return store().send_back(held.id, held.round, &why);
            }
            if needs.reviewers.is_empty() {
                return store().passed(held.id, held.round);
            }
            store().review(held.id, held.round, &needs.reviewers)
        }
        "REVIEW" => {
            let reviews = store().reviews(held.id)?;
            if reviews.iter().any(|review| review.open) {
                return Ok(());
            }
            if reviews.is_empty() || reviews.iter().any(|review| review.passes.is_none()) {
                return store().ask_held(
                    held.id,
                    held.round,
                    "Its review ended without a result.",
                    &["Take it as it is", "Stop it"],
                    "review",
                );
            }
            let findings: Vec<String> = reviews
                .iter()
                .filter(|review| review.passes == Some(false))
                .map(|review| format!("{} found:\n{}", review.agent, review.said))
                .collect();
            if !findings.is_empty() {
                let why = format!(
                    "Your change was reviewed and sent back. Put this right and submit again. If \
                     a finding is wrong, say why in your answer.\n\n{}",
                    findings.join("\n\n")
                );
                return store().send_back(held.id, held.round, &why);
            }
            for review in &reviews {
                store().prove(
                    held.id,
                    &format!("{} reviewed the change and let it pass", review.agent),
                    "REVIEW",
                    Some(true),
                    &review.said,
                )?;
            }
            store().passed(held.id, held.round)
        }
        "PASSED" => store().passed(held.id, held.round),
        "LAND" => land(host, held),
        _ => Ok(()),
    }
}

fn land(host: &Host, held: &Held) -> Result<()> {
    let id = held.repository;
    let Some(tip) = held.tip.as_deref() else {
        return refused("it was never looked at");
    };
    let remote = host.api.store().remote(id)?;
    if let Some(remote) = &remote {
        sync(host, remote)?;
    }
    let _lock = host.repository(id);
    let merged = git::merge(&host.data, id, MAIN, tip, &held.title)?;
    let commit = match merged {
        Merged::As(commit) => commit,
        Merged::Not(files) => {
            let why = format!(
                "The newest version has changed meanwhile, in the same places as you. Run \
                 `git fetch && git merge origin/{MAIN}`, solve it, check your work again, commit and \
                 submit. It is in: {files}"
            );
            return host.api.store().send_back(held.id, held.round, &why);
        }
    };
    if let Some(remote) = remote.as_ref().filter(|one| one.sends == "PULL_REQUEST") {
        let link = pull_request(host, remote, held, tip)?;
        return host.api.store().landed(held.id, Some(&link));
    }
    git::move_main(&host.data, id, &commit)?;
    if let Some(remote) = remote.filter(|one| one.sends == "PUSH") {
        push_main(host, &remote)?;
    }
    host.api.store().repository_changed(Some(held.id), id)?;
    host.api.store().landed(held.id, None)?;
    git::drop_line(&host.data, id, &held.line)
}

/// Brings here what is new elsewhere, and there what is new here, if it goes there right away.
pub fn sync(host: &Host, remote: &Remote) -> Result<()> {
    let Some(_busy) = host.busy() else {
        return refused("Evoker is going back to a backup");
    };
    let done = {
        let _lock = host.repository(remote.repository);
        sync_locked(host, remote)
    };
    let why = done.as_ref().err().map(ToString::to_string);
    host.api
        .store()
        .looked_at(remote.repository, why.as_deref())?;
    if done? {
        host.api
            .store()
            .repository_changed(None, remote.repository)?;
    }
    Ok(())
}

/// Whether there is something new here.
fn sync_locked(host: &Host, remote: &Remote) -> Result<bool> {
    let (data, id) = (&host.data, remote.repository);
    let login = login(host, &remote.url)?;
    git::begin(data, id)?;
    let before = git::tip(data, id, git::THERE);
    let there = git::fetch(data, id, &remote.url, &remote.branch, login.as_deref())?;
    let here = git::tip(data, id, MAIN);
    let Some(there) = there else {
        // It is still empty.
        if here.is_some() && remote.sends == "PUSH" {
            push_main(host, remote)?;
        }
        return Ok(false);
    };
    let changed = match &here {
        Some(here) if *here == there => false,
        // Nothing was changed here, so it is as it is there, whatever happened to it.
        Some(here) if before.as_ref() != Some(here) => {
            match git::merge(data, id, MAIN, git::THERE, "Bring in what is new")? {
                Merged::As(commit) if commit == *here => false,
                Merged::As(commit) => git::move_main(data, id, &commit).map(|()| true)?,
                Merged::Not(files) => {
                    return refused(format!(
                        "it was changed here and there in the same places: {files}"
                    ));
                }
            }
        }
        _ => git::move_main(data, id, &there).map(|()| true)?,
    };
    if remote.sends == "PUSH" && git::tip(data, id, MAIN).as_ref() != Some(&there) {
        push_main(host, remote)?;
    }
    Ok(changed)
}

fn push_main(host: &Host, remote: &Remote) -> Result<()> {
    let login = login(host, &remote.url)?;
    git::push(
        &host.data,
        remote.repository,
        &remote.url,
        &format!("refs/heads/{MAIN}:refs/heads/{}", remote.branch),
        login.as_deref(),
    )?;
    git::note_there(&host.data, remote.repository)
}

/// Makes sure that there is something to begin with, and that it is not old.
pub fn ready(host: &Host, repository: i64) -> Result<()> {
    let Some(remote) = host.api.store().remote(repository)? else {
        return Ok(());
    };
    let done = sync(host, &remote);
    if git::tip(&host.data, repository, MAIN).is_some() {
        // Work goes on without what is new. The person sees that it could not be reached.
        return Ok(());
    }
    done.and_then(|()| refused(format!("there is nothing in {} yet", remote.url)))
}

/// Checks an address a person gave, and brings the repository in.
pub fn bring_in(host: &Host, by: &Caller, url: &str, sends: Option<&str>) -> Result<i64> {
    let url = address(url)?;
    let login = login(host, &url)?;
    let branch = git::branch_there(&url, login.as_deref()).map_err(|error| {
        let why = error.to_string();
        let hidden = [
            "could not read Username",
            "not found",
            "Authentication failed",
        ];
        Error::Refused(if hidden.iter().any(|said| why.contains(said)) {
            "there is none at that address, or it is private and needs another sign-in".into()
        } else {
            format!("it cannot be read: {why}")
        })
    })?;
    let github = url.starts_with(GITHUB);
    let sends = match sends {
        Some(sends) => sends,
        None if github && login.is_some() => "PULL_REQUEST",
        None => "HERE",
    };
    if sends != "HERE" && login.is_none() {
        return refused("to send changes there, sign in to GitHub first");
    }
    host.api.store().bring_in(by, &url, &branch, sends)
}

pub fn change(host: &Host, by: &Caller, repository: i64, sends: &str) -> Result<()> {
    let Some(remote) = host.api.store().remote(repository)? else {
        return refused("this one is only here");
    };
    if sends != "HERE" && login(host, &remote.url)?.is_none() {
        return refused("to send changes there, sign in to GitHub first");
    }
    host.api
        .store()
        .set_remote(by, repository, &remote.url, &remote.branch, sends)
}

/// `https://example.com/who/what`, however it was written.
pub fn address(text: &str) -> Result<String> {
    let text = text.trim().trim_end_matches('/');
    let text = match text.strip_prefix("git@github.com:") {
        Some(rest) => format!("{GITHUB}{rest}"),
        None if !text.contains("://") && text.split('/').count() == 2 => format!("{GITHUB}{text}"),
        None if !text.contains("://") => format!("https://{text}"),
        None => text.to_owned(),
    };
    outside::host_of(&text)?;
    let url = url::Url::parse(&text).map_err(|_| Error::Refused("that is no address".into()))?;
    if url.query().is_some() || url.fragment().is_some() || url.path().len() < 2 {
        return refused("give the address of a repository, like https://github.com/who/what");
    }
    let url = url.to_string();
    if let Some(place) = url.strip_prefix(GITHUB) {
        let mut parts = place.split('/');
        return match (parts.next(), parts.next()) {
            (Some(who), Some(what)) if !who.is_empty() && !what.is_empty() => {
                Ok(format!("{GITHUB}{who}/{}", what.trim_end_matches(".git")))
            }
            _ => refused("give the address of a repository, like https://github.com/who/what"),
        };
    }
    Ok(url)
}

/// The token for a place, if the person gave one. It goes to GitHub only.
pub(crate) fn login(host: &Host, url: &str) -> Result<Option<String>> {
    if !url.starts_with(GITHUB) {
        return Ok(None);
    }
    let store = host.api.store();
    if let Some(token) = store.setting(TOKEN)? {
        return Ok(Some(token));
    }
    if store.setting(COMPUTER)?.is_none() {
        return Ok(None);
    }
    drop(store);
    computers_token().map(Some)
}

fn computers_token() -> Result<String> {
    let said = std::process::Command::new("gh")
        .args(["auth", "token", "--hostname", "github.com"])
        .stdin(std::process::Stdio::null())
        .output();
    let token = said
        .ok()
        .filter(|said| said.status.success())
        .map(|said| String::from_utf8_lossy(&said.stdout).trim().to_owned())
        .filter(|token| !token.is_empty());
    token.ok_or_else(|| {
        Error::Refused("this computer is not signed in to GitHub (`gh auth login`)".into())
    })
}

/// How the person is signed in to GitHub, for the screens.
pub fn signed_in(store: &crate::store::Store) -> Result<Option<&'static str>> {
    Ok(if store.setting(TOKEN)?.is_some() {
        Some("token")
    } else {
        store.setting(COMPUTER)?.map(|_| "computer")
    })
}

/// Signs in with a token, with what the computer has, or out.
pub fn sign_in(host: &Host, by: &Caller, how: &str, token: &str) -> Result<()> {
    crate::store::person(by)?;
    let token = token.trim();
    match how {
        "token" if !token.is_empty() && token.chars().all(|c| c.is_ascii_graphic()) => {
            let mail = check_token(token)?;
            host.api
                .store()
                .change_login(&[(TOKEN, token), (MAIL, &mail)])
        }
        "computer" => {
            let mail = check_token(&computers_token()?)?;
            host.api
                .store()
                .change_login(&[(COMPUTER, "yes"), (MAIL, &mail)])
        }
        "out" => host.api.store().change_login(&[]),
        _ => refused("that is not a token"),
    }
}

/// Under what address agents commit while the person is signed in. Many keep their own private there, and
/// GitHub then takes no commit that carries it.
pub fn mail(store: &crate::store::Store) -> Result<Option<String>> {
    store.setting(MAIL)
}

fn learn_mail(host: &Host) -> Result<()> {
    {
        let store = host.api.store();
        if signed_in(&store)?.is_none() || mail(&store)?.is_some() {
            return Ok(());
        }
    }
    let Some(token) = login(host, GITHUB)? else {
        return Ok(());
    };
    let found = check_token(&token)?;
    host.api.store().keep(MAIL, &found)
}

fn private_mail(me: &Value) -> Result<String> {
    match (me["id"].as_u64(), me["login"].as_str()) {
        (Some(id), Some(name)) => Ok(format!("{id}+{name}@users.noreply.github.com")),
        _ => refused("GitHub did not say who you are"),
    }
}

/// Whether GitHub takes it, and the address it has for the person's commits.
fn check_token(token: &str) -> Result<String> {
    match ask_github("GET", "/user", token, None)? {
        (200, me) => private_mail(&me),
        (_, said) => refused(format!("GitHub does not take it: {}", words(&said))),
    }
}

/// Asks GitHub as the person, and gives the status with what it said.
pub fn hub(host: &Host, method: &str, path: &str, body: &Value) -> Result<(u16, Value)> {
    let Some(token) = login(host, GITHUB)? else {
        return refused("sign in to GitHub first");
    };
    ask_github(method, path, &token, Some(body))
}

fn github(host: &Host, method: &str, path: &str, body: &Value) -> Result<Value> {
    match hub(host, method, path, body)? {
        (200..300, said) => Ok(said),
        (_, said) => refused(format!("GitHub says: {}", words(&said))),
    }
}

fn ask_github(method: &str, path: &str, token: &str, body: Option<&Value>) -> Result<(u16, Value)> {
    let headers = [
        ("Authorization", format!("Bearer {token}")),
        ("Accept", "application/vnd.github+json".into()),
        ("X-GitHub-Api-Version", "2022-11-28".into()),
    ];
    outside::json(
        method,
        &format!("https://api.github.com{path}"),
        &headers,
        body,
    )
}

pub fn words(said: &Value) -> String {
    let more = said["errors"][0]["message"].as_str();
    let what = said["message"].as_str().unwrap_or("something went wrong");
    more.map_or_else(|| what.to_owned(), |more| format!("{what}: {more}"))
}

/// Sends a branch and asks for it to be taken in. Said again, the same request has the new state.
fn pull_request(host: &Host, remote: &Remote, held: &Held, tip: &str) -> Result<String> {
    let login = login(host, &remote.url)?;
    let line = own_line(held.id);
    git::push(
        &host.data,
        remote.repository,
        &remote.url,
        &format!("+{tip}:refs/heads/{line}"),
        login.as_deref(),
    )?;
    let place = remote.url.trim_start_matches(GITHUB);
    let who = place.split('/').next().unwrap_or_default();
    let open = github(
        host,
        "GET",
        &format!("/repos/{place}/pulls?state=open&head={who}:{line}"),
        &Value::Null,
    )?;
    if let Some(link) = open[0]["html_url"].as_str() {
        return Ok(link.into());
    }
    let made = github(
        host,
        "POST",
        &format!("/repos/{place}/pulls"),
        &json!({ "title": held.title, "body": held.answer, "head": line, "base": remote.branch }),
    )?;
    let link = made["html_url"].as_str().map(Into::into);
    link.ok_or_else(|| Error::Refused("GitHub did not say where the pull request is".into()))
}

#[cfg(test)]
mod tests {
    use super::{address, private_mail};

    #[test]
    fn the_address_for_commits_is_the_one_github_gives() {
        let me = serde_json::json!({ "id": 7, "login": "ann", "email": "ann@home.example" });
        assert_eq!(private_mail(&me).unwrap(), "7+ann@users.noreply.github.com");
        assert!(private_mail(&serde_json::json!({ "message": "?" })).is_err());
    }

    #[test]
    fn an_address_is_read_however_it_is_written() {
        for text in [
            "https://github.com/who/what",
            "https://github.com/who/what.git",
            "https://github.com/who/what/",
            "https://github.com/who/what/tree/main/src",
            "github.com/who/what",
            "who/what",
            "git@github.com:who/what.git",
        ] {
            assert_eq!(
                address(text).unwrap(),
                "https://github.com/who/what",
                "{text}"
            );
        }
        for text in [
            "",
            "what",
            "http://github.com/a/b",
            "file:///etc",
            "https://localhost/a/b",
            "https://a@github.com/a/b",
            "https://github.com/who",
            "ext::sh -c x",
        ] {
            assert!(address(text).is_err(), "{text}");
        }
        assert_eq!(
            address("https://codeberg.org/a/b").unwrap(),
            "https://codeberg.org/a/b"
        );
    }
}
