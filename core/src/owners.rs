//! New repositories on GitHub, for add-ons: under whom they can be made, and making one there. The
//! sign-in stays here.

use std::sync::{Arc, Weak};

use serde_json::{Value, json};

use crate::api::Elsewhere;
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};
use crate::git;
use crate::host::Host;
use crate::landing;

/// Somebody a repository can belong to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Owner {
    pub name: String,
    /// Whether it is the person's own account, and not an organisation.
    pub own: bool,
}

/// Whom there are while an add-on is tried. Nothing can be made under the last.
pub const PRETEND: [&str; 3] = ["you", "a-company", "refuses"];

struct Github(Weak<Host>);

/// Lets the API reach GitHub, for as long as Evoker runs.
pub fn connect(host: &Arc<Host>) {
    host.api.reach(Box::new(Github(Arc::downgrade(host))));
}

impl Github {
    fn host(&self) -> Result<Arc<Host>> {
        self.0
            .upgrade()
            .ok_or_else(|| Error::Refused("Evoker is stopping".into()))
    }
}

impl Elsewhere for Github {
    fn owners(&self) -> Result<Option<Vec<Owner>>> {
        let host = self.host()?;
        if host.is_trying() {
            let all = PRETEND.iter().enumerate();
            let all = all.map(|(at, name)| Owner {
                name: (*name).into(),
                own: at == 0,
            });
            return Ok(Some(all.collect()));
        }
        if landing::signed_in(&host.api.store())?.is_none() {
            return Ok(None);
        }
        owners(&|method, path, body| landing::hub(&host, method, path, body)).map(Some)
    }

    fn make(&self, by: &Caller, owner: &str, name: &str, about: &str) -> Result<i64> {
        let host = self.host()?;
        by.check(&Permission::RepositoriesMake)?;
        host.api.store().may_make(by)?;
        if !is_repository_name(name) {
            return refused(format!("{name:?} is no name for a repository on GitHub"));
        }
        if !is_owner_name(owner) {
            return refused(format!(
                "{owner:?} is no name of an account or organisation"
            ));
        }
        if host.is_trying() {
            if owner == PRETEND[2] {
                return refused("GitHub does not let you make a repository under refuses");
            }
            let mut store = host.api.store();
            let url = format!("https://github.com/{owner}/{name}");
            if store.is_connected(&url)? {
                return refused(format!(
                    "{owner} already has a repository called {name} on GitHub"
                ));
            }
            return store.add_elsewhere(by, about, &url, git::MAIN, "HERE");
        }
        let url = make(
            &|method, path, body| landing::hub(&host, method, path, body),
            &|url| host.api.store().is_connected(url),
            owner,
            name,
            about,
        )?;
        let id = host
            .api
            .store()
            .add_elsewhere(by, about, &url, git::MAIN, "PUSH")?;
        git::ensure(&host.data, id)?;
        // If it cannot be sent there now, the repository says so, and it is tried again by itself.
        let remote = host.api.store().remote(id)?;
        if let Some(remote) = remote {
            let _ = landing::sync(&host, &remote);
        }
        Ok(id)
    }

    fn ask_to_put(&self, by: &Caller, repository: i64, owner: &str, name: &str) -> Result<()> {
        let host = self.host()?;
        if !is_owner_name(owner) || !is_repository_name(name) {
            return refused(format!(
                "{owner}/{name} is no name for a repository on GitHub"
            ));
        }
        if !host.is_trying() && landing::signed_in(&host.api.store())?.is_none() {
            return refused("you did not sign in to GitHub yet. That is in Evoker's Settings");
        }
        let mut store = host.api.store();
        store.ask_to_put(by, repository, owner, name)
    }
}

/// Puts one that is only here on GitHub too, private. What changes goes there from now. Without a place it
/// goes under the person's own account, with the name it has here.
pub fn put(host: &Host, by: &Caller, repository: i64, place: Option<(&str, &str)>) -> Result<()> {
    crate::store::person(by)?;
    if host.api.store().remote(repository)?.is_some() {
        return refused("it is elsewhere already");
    }
    let (known, about) = host.api.store().repository_name(repository)?;
    if host.is_trying() {
        let (owner, name) = place.unwrap_or((PRETEND[0], &known));
        if owner == PRETEND[2] {
            return refused("GitHub does not let you make a repository under refuses");
        }
        let url = format!("https://github.com/{owner}/{name}");
        let mut store = host.api.store();
        return store.set_remote(by, repository, &url, git::MAIN, "HERE");
    }
    git::ensure(&host.data, repository)?;
    let hub = |method: &str, path: &str, body: &Value| landing::hub(host, method, path, body);
    let own;
    let (owner, name) = match place {
        Some(place) => place,
        None => {
            own = me(&hub)?;
            (own.as_str(), known.as_str())
        }
    };
    let known_there = |url: &str| host.api.store().is_connected(url);
    let url = make(&hub, &known_there, owner, name, &about)?;
    host.api
        .store()
        .set_remote(by, repository, &url, git::MAIN, "PUSH")?;
    let remote = host.api.store().remote(repository)?;
    remote.map_or(Ok(()), |remote| landing::sync(host, &remote))
}

/// What GitHub takes as a name for one.
fn is_repository_name(name: &str) -> bool {
    is_owner_name(&name.replace('.', "-")) && !name.starts_with('.')
}

fn is_owner_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c))
}

type Hub<'a> = &'a dyn Fn(&str, &str, &Value) -> Result<(u16, Value)>;

fn says<T>(said: &Value) -> Result<T> {
    refused(format!("GitHub says: {}", landing::words(said)))
}

fn me(hub: Hub) -> Result<String> {
    match hub("GET", "/user", &Value::Null)? {
        (200, me) => Ok(me["login"].as_str().unwrap_or_default().to_owned()),
        (_, said) => says(&said),
    }
}

fn owners(hub: Hub) -> Result<Vec<Owner>> {
    let mut all = vec![Owner {
        name: me(hub)?,
        own: true,
    }];
    for page in 1..=5 {
        let path = format!("/user/orgs?per_page=100&page={page}");
        // A sign-in that may not list them still has the person's own account.
        let (200, Value::Array(some)) = hub("GET", &path, &Value::Null)? else {
            break;
        };
        let names = some.iter().filter_map(|one| one["login"].as_str());
        all.extend(names.map(|name| Owner {
            name: name.into(),
            own: false,
        }));
        if some.len() < 100 {
            break;
        }
    }
    Ok(all)
}

/// Makes a private repository there, and gives its address. One that an earlier try made, without
/// Evoker hearing of it, is taken instead of making a second.
fn make(
    hub: Hub,
    connected: &dyn Fn(&str) -> Result<bool>,
    owner: &str,
    name: &str,
    about: &str,
) -> Result<String> {
    let own = me(hub)?.eq_ignore_ascii_case(owner);
    let path = if own {
        "/user/repos".to_owned()
    } else {
        format!("/orgs/{owner}/repos")
    };
    let asked = json!({ "name": name, "description": about, "private": true });
    let made = match hub("POST", &path, &asked)? {
        (200..300, made) => made,
        (422, said) => {
            let (status, there) = hub("GET", &format!("/repos/{owner}/{name}"), &Value::Null)?;
            if status != 200 {
                return says(&said);
            }
            let url = there["html_url"].as_str().unwrap_or_default();
            let ours = there["size"] == 0
                && there["private"] == true
                && there["description"] == about
                && !connected(url)?;
            if !ours {
                return refused(format!(
                    "{owner} already has a repository called {name} on GitHub"
                ));
            }
            there
        }
        (403 | 404, _) => {
            return refused(format!(
                "GitHub does not let you make a repository under {owner}"
            ));
        }
        (_, said) => return says(&said),
    };
    landing::address(made["html_url"].as_str().unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    /// Answers in turn, and notes what was asked.
    fn play<'a>(
        answers: Vec<(u16, Value)>,
        asked: &'a RefCell<Vec<String>>,
    ) -> impl Fn(&str, &str, &Value) -> Result<(u16, Value)> + 'a {
        let answers = RefCell::new(answers.into_iter());
        move |method, path, _| {
            asked.borrow_mut().push(format!("{method} {path}"));
            Ok(answers.borrow_mut().next().expect("one more was asked"))
        }
    }

    fn ann() -> (u16, Value) {
        (200, json!({ "login": "ann" }))
    }

    fn there(size: i64) -> (u16, Value) {
        let url = "https://github.com/club/map";
        (
            200,
            json!({ "html_url": url, "size": size, "private": true, "description": "A map" }),
        )
    }

    fn try_make(
        owner: &str,
        answers: Vec<(u16, Value)>,
        known: bool,
    ) -> (Result<String>, Vec<String>) {
        let asked = RefCell::default();
        let made = make(
            &play(answers, &asked),
            &|_| Ok(known),
            owner,
            "map",
            "A map",
        );
        (made, asked.into_inner())
    }

    #[test]
    fn it_lists_the_person_first_and_does_without_organisations() {
        let asked = RefCell::default();
        let club = (200, json!([{ "login": "club" }]));
        let all = owners(&play(vec![ann(), club], &asked)).unwrap();
        let names: Vec<_> = all.iter().map(|one| (one.name.as_str(), one.own)).collect();
        assert_eq!(names, [("ann", true), ("club", false)]);
        let all = owners(&play(vec![ann(), (403, json!({}))], &asked)).unwrap();
        assert_eq!(all.len(), 1);
    }

    #[test]
    fn it_makes_one_under_whom_was_chosen() {
        let (made, asked) = try_make("club", vec![ann(), there(0)], false);
        assert_eq!(made.unwrap(), "https://github.com/club/map");
        assert_eq!(asked, ["GET /user", "POST /orgs/club/repos"]);
        let (_, asked) = try_make("Ann", vec![ann(), there(0)], false);
        assert_eq!(asked, ["GET /user", "POST /user/repos"]);
    }

    #[test]
    fn it_takes_only_what_an_earlier_try_made() {
        let taken = || (422, json!({ "message": "name already exists" }));
        let (made, _) = try_make("club", vec![ann(), taken(), there(0)], false);
        assert!(made.is_ok());
        for (size, known) in [(12, false), (0, true)] {
            let (made, _) = try_make("club", vec![ann(), taken(), there(size)], known);
            assert!(made.unwrap_err().to_string().contains("already has"));
        }
        let (made, _) = try_make("club", vec![ann(), (403, json!({}))], false);
        assert!(made.unwrap_err().to_string().contains("does not let you"));
    }
}
