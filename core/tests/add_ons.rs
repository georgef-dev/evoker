//! An add-on from its repository to what it does: offered, installed, woken and used by the lead. Its
//! program runs in the real sandbox.

use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use std::time::{Duration, Instant};

use evoker::api::Api;
use evoker::caller::{Caller, Permission};
use evoker::git;
use evoker::host::Host;
use evoker::store::{Outcome, Store};
use serde_json::{Value, json};

const PERSON: Caller = Caller::Person(1);

/// An Evoker with the example's repository in it.
struct Place {
    host: Arc<Host>,
    data: tempfile::TempDir,
}

fn place() -> Place {
    let data = tempfile::tempdir().unwrap();
    let mut store = Store::in_memory().unwrap();
    store
        .add_agent(&PERSON, "opus", 1, "opus", None, 2)
        .unwrap();
    store
        .add_repository(&PERSON, "core", "notes", "Notes")
        .unwrap();
    let api = Arc::new(Api::new(store, &[]).unwrap());
    let host = Arc::new(Host::new(api, data.path(), None).unwrap());
    // Here the program that runs is this test.
    std::fs::copy(env!("CARGO_BIN_EXE_evoker"), data.path().join("bin/evoker")).unwrap();
    Place { host, data }
}

fn sh(folder: &Path, command: &str) {
    let done = Command::new("sh")
        .args(["-ec", command])
        .current_dir(folder)
        .status()
        .unwrap();
    assert!(done.success(), "{command}");
}

impl Place {
    /// Puts a new version in the repository: the example, changed by a command.
    fn version(&self, change: &str) {
        let folder = tempfile::tempdir().unwrap();
        let to = folder.path().join("notes");
        git::clone(self.data.path(), 1, None, &to).unwrap();
        let example = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/add-on");
        sh(&to, &format!("cp -r {example}/. ."));
        sh(&to, change);
        sh(
            &to,
            "git add -A; git -c user.name=a -c user.email=a@b -c core.hooksPath=/dev/null commit -qm a; git push -q origin HEAD:main",
        );
    }

    fn say_yes(&self) {
        let question = self.ask("{ questions(first: 1) { nodes { id } } }")["questions"]["nodes"]
            [0]["id"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        let (repository, commit) = self.host.api.store().offered(question).unwrap().unwrap();
        self.host.install(&PERSON, repository, &commit).unwrap();
        self.host
            .api
            .store()
            .answer(&PERSON, question, "Yes")
            .unwrap();
    }

    fn ask(&self, query: &str) -> Value {
        self.ask_as(PERSON, query)
    }

    fn ask_as(&self, caller: Caller, query: &str) -> Value {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();
        let answer = runtime.block_on(self.host.api.ask(caller, query));
        assert!(answer.errors.is_empty(), "{query}: {:?}", answer.errors);
        answer.data.into_json().unwrap()
    }

    /// Looks as the engine does, until a query answers this.
    fn until(&self, query: &str, at: &str, expected: &Value) {
        let until = Instant::now() + Duration::from_secs(20);
        loop {
            self.host.look().unwrap();
            let data = self.ask(query);
            if data.pointer(at) == Some(expected) {
                return;
            }
            assert!(
                Instant::now() < until,
                "{data} and {:?}",
                self.host.api.store().add_ons()
            );
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

#[test]
fn an_add_on_is_offered_installed_and_does_its_work() {
    let place = place();
    place.version("true");
    place.host.offer(None, 1, None).unwrap();
    let asked = place.ask("{ questions { nodes { text } } }").to_string();
    assert!(asked.contains("have agents look into things ("), "{asked}");
    assert!(
        place.host.api.store().add_ons().unwrap().is_empty(),
        "not before the yes"
    );
    place.say_yes();

    let tools = place.host.tools(None, None).unwrap();
    assert_eq!(tools[0]["name"], "notes_keep");
    assert!(
        place
            .host
            .use_ability(None, None, "notes_burn", &json!({}))
            .is_err()
    );
    let said = place
        .host
        .use_ability(
            None,
            None,
            "notes_keep",
            &json!({ "text": "Why is it blue?" }),
        )
        .unwrap();
    assert_eq!(said.say, "Kept.");

    let query = "{ notes_notes { nodes { text answer work { state by about { ... on notes_Note { text } } } } } }";
    let started = place.ask(query);
    let work = &started["notes_notes"]["nodes"][0]["work"];
    assert_eq!(work["state"], "WAITING");
    assert_eq!(work["about"]["text"], "Why is it blue?");
    {
        let mut store = place.host.api.store();
        let due = store.due().unwrap().unwrap();
        let turn = store.begin(due).unwrap();
        store
            .end(&turn, None, None, None, &Outcome::Said("The light".into()))
            .unwrap();
    }
    // Its end wakes the program, which keeps the answer. The chat is not told.
    place.until(query, "/notes_notes/nodes/0/answer", &json!("The light"));
    let chat = place.ask("{ messages { nodes { by } } }").to_string();
    assert!(!chat.contains("work:"), "{chat}");

    // What its own page changes wakes it too.
    let page = place
        .host
        .api
        .store()
        .add_on("notes")
        .unwrap()
        .unwrap()
        .caller(false)
        .unwrap();
    place.ask_as(
        page,
        r#"mutation { notes_putNote(input: { text: "And red?", done: false }) { id } }"#,
    );
    place.until(query, "/notes_notes/nodes/0/work/state", &json!("WAITING"));

    place.host.switch(&PERSON, "notes", false).unwrap();
    assert!(place.host.tools(None, None).unwrap().is_empty());
    assert!(!place.host.api.describe().contains("notes_Note"));
    place.host.switch(&PERSON, "notes", true).unwrap();
    assert_eq!(
        place.ask(query)["notes_notes"]["nodes"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn a_new_version_keeps_what_is_stored_and_a_broken_program_is_told() {
    let place = place();
    place.version("true");
    place.host.offer(None, 1, None).unwrap();
    place.say_yes();
    place.version(r#"sed -i 's/"done": "Boolean!"/"done": "Int!"/' evoker.json"#);
    let why = place.host.offer(None, 1, None).unwrap_err().to_string();
    assert!(
        why.contains("Note.done was Boolean! and cannot become Int!"),
        "{why}"
    );

    // It cannot reach the network or change its folder, and says so.
    place.version("printf '%s' 'import { writeFileSync } from \"node:fs\"; writeFileSync(\"x\", \"y\");' > program.mjs");
    place.host.offer(None, 1, None).unwrap();
    place.say_yes();
    let until = Instant::now() + Duration::from_secs(20);
    loop {
        place.host.look().unwrap();
        let why = place.host.api.store().add_on("notes").unwrap().unwrap().why;
        if let Some(why) = why {
            // Linux and the Mac each say it their way.
            let refused = ["read-only file system", "operation not permitted"];
            assert!(refused.iter().any(|one| why.contains(one)), "{why}");
            return;
        }
        assert!(Instant::now() < until);
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn an_add_on_wakes_at_a_time_and_only_itself() {
    let place = place();
    place.version("true");
    place.host.offer(None, 1, None).unwrap();
    place.say_yes();
    let program = place
        .host
        .api
        .store()
        .add_on("notes")
        .unwrap()
        .unwrap()
        .caller(true)
        .unwrap();
    let mut store = place.host.api.store();
    assert!(store.wake_at(&PERSON, "x", None).is_err());
    assert!(store.wake_at(&program, "x", Some("tomorrow")).is_err());
    store
        .wake_at(&program, "late", Some("2020-01-01T08:00:00Z"))
        .unwrap();
    store
        .wake_at(&program, "later", Some("2999-01-01T08:00:00+02:00"))
        .unwrap();
    let due = store.due_timers("notes").unwrap();
    assert_eq!(
        due.iter()
            .map(|(name, _)| name.as_str())
            .collect::<Vec<_>>(),
        ["late", "installed"]
    );
    store.told("notes", 0, &due, None).unwrap();
    assert!(store.due_timers("notes").unwrap().is_empty());
}

#[test]
fn a_program_reaches_only_what_the_person_allowed() {
    let place = place();
    // It keeps what it was told as a note.
    let program = r#"cat > program.mjs <<'E'
import { execFileSync } from "node:child_process";
const run = (what, input) => execFileSync("evoker", [what], { input: JSON.stringify(input) }).toString();
const said = ["https://other.com/", "https://api.example.com/?k={{token}}"].map((url) => JSON.parse(run("fetch", { url })).error);
const query = "mutation ($input: notes_NoteInput!) { notes_putNote(input: $input) { id } }";
run("ask", { query, variables: { input: { text: said.join(" | "), done: true } } });
E
"#;
    let said = "{ notes_notes { nodes { text } } }";
    place.version(program);
    place.host.offer(None, 1, None).unwrap();
    place.say_yes();
    let not_allowed = "the add-on notes needs the permission network";
    place.until(
        said,
        "/notes_notes/nodes/0/text",
        &json!(format!("{not_allowed} | {not_allowed}")),
    );

    place.version(&format!(r#"{program}
sed -i 's/"wants": \[/"keys": [{{ "name": "token", "title": "Key", "site": "api.example.com" }}], "wants": [ {{ "permission": "network", "sites": ["api.example.com"], "why": "To look" }},/' evoker.json"#));
    place.host.offer(None, 1, None).unwrap();
    let asked = place
        .ask("{ questions(first: 1) { nodes { text } } }")
        .to_string();
    assert!(
        asked.contains("reach api.example.com, and send it what it knows"),
        "{asked}"
    );
    place.say_yes();
    place.until(said, "/notes_notes/nodes/0/text", &json!(
        "it may not reach other.com: only api.example.com | the person has not given the key token yet, in Settings"));

    let mut store = place.host.api.store();
    let program = store
        .add_on("notes")
        .unwrap()
        .unwrap()
        .caller(true)
        .unwrap();
    assert!(
        store.set_key(&program, "notes", "token", "x").is_err(),
        "only a person gives one"
    );
    assert!(store.set_key(&PERSON, "notes", "other", "x").is_err());
    store.set_key(&PERSON, "notes", "token", "s3cret").unwrap();
    assert_eq!(store.keys("notes").unwrap()[0].site, "api.example.com");
    store.uninstall(&PERSON, "notes", false).unwrap();
    assert!(store.keys("notes").unwrap().is_empty());
}

#[test]
fn an_add_on_can_stand_in_for_a_screen_of_the_core() {
    use evoker::add_on::Manifest;
    use evoker::api::Typed;
    let manifest = |card: &str, wants: &str| {
        Manifest::read(&format!(
            r#"{{"name":"talk","api":0,"cards":[{{"name":"chat","title":"Talk","page":"a.html"{card}}}],"wants":[{wants}]}}"#
        ))
    };
    let want = r#"{"permission":"replace","why":"To be the chat"}"#;
    let talk = manifest(r#","replaces":"chat""#, want).unwrap();
    assert_eq!(talk.instead_of("chat").as_deref(), Some("talk/chat"));
    assert_eq!(talk.instead_of("work"), None);
    // One written when the core still had a list of work has a card of its own now.
    let board = manifest(
        r#","replaces":"work","was":["evoker/work","lists/all"]"#,
        want,
    )
    .unwrap();
    assert_eq!(board.instead_of("work"), None);
    assert_eq!(board.cards[0].replaces, None);
    for (card, wants) in [
        (r#","replaces":"chat""#, ""),
        ("", want),
        (r#","replaces":"home""#, want),
        (r#","replaces":"settings""#, want),
        (r#","was":["talk/old"]"#, ""),
        (r#","was":["/old"]"#, ""),
        (r#","was":["lists/a/b"]"#, ""),
        (r#","was":["lists/all","lists/all"]"#, ""),
    ] {
        assert!(manifest(card, wants).is_err(), "{card} {wants}");
    }

    // The three of ours are fine as they are, and are offered from their folders.
    let place = place();
    for name in ["talk", "board", "today"] {
        let folder = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../addons")
            .join(name);
        place.host.offer_folder(&folder).unwrap();
        place.host.offer_folder(&folder).unwrap();
        place.say_yes();
        assert!(place.host.api.store().add_on(name).unwrap().is_some());
    }
    // From elsewhere, one takes the place of another only when both are from the same place.
    let there = tempfile::tempdir().unwrap();
    let folder = there.path().join("all/add-on");
    std::fs::create_dir_all(&folder).unwrap();
    let write = |name: &str, version: &str| {
        let text = format!(r#"{{"name":"{name}","version":"{version}","api":0}}"#);
        std::fs::write(folder.join("evoker.json"), text).unwrap();
        sh(
            there.path(),
            "git init -q -b trunk 2>/dev/null; git add -A; git -c user.name=a -c user.email=a@b.c commit -qm x",
        );
    };
    let from = |url: &Path, folder: &str| evoker::get::From {
        url: format!("file://{}", url.display()),
        branch: None,
        folder: folder.into(),
    };
    let here = from(there.path(), "all/add-on");
    write("walks", "1");
    assert_eq!(place.host.get_from(&here).unwrap(), "walks");
    let asked = place
        .ask("{ questions(first: 1) { nodes { text } } }")
        .to_string();
    assert!(
        asked.contains("From file://") && asked.contains("made by others"),
        "{asked}"
    );
    place.say_yes();
    let why = place.host.get_from(&here).unwrap_err().to_string();
    assert!(why.contains("the newest"), "{why}");
    write("walks", "2");
    place.host.get_from(&here).unwrap();
    place.say_yes();
    let version = || {
        place
            .host
            .api
            .store()
            .add_on("walks")
            .unwrap()
            .unwrap()
            .manifest
            .version
    };
    assert_eq!(version(), "2");
    let copy = tempfile::tempdir().unwrap();
    sh(
        copy.path(),
        &format!("git clone -q {} .", there.path().display()),
    );
    let why = place
        .host
        .get_from(&from(copy.path(), "all/add-on"))
        .unwrap_err()
        .to_string();
    assert!(why.contains("not from file://"), "{why}");
    write("talk", "9");
    assert!(
        place.host.get_from(&here).is_err(),
        "one from a folder is not theirs"
    );
    assert!(
        place
            .host
            .get_from(&from(there.path(), "nowhere"))
            .unwrap_err()
            .to_string()
            .contains("no folder")
    );
    // With all it stored gone, the name is free.
    place.host.uninstall(&PERSON, "walks", true).unwrap();
    place
        .host
        .get_from(&from(copy.path(), "all/add-on"))
        .unwrap();

    // One of the person's own with that name is left alone.
    let other = tempfile::tempdir().unwrap();
    std::fs::write(
        other.path().join("evoker.json"),
        r#"{"name":"mine","api":0}"#,
    )
    .unwrap();
    place
        .host
        .api
        .store()
        .add_repository(&PERSON, "addons", "mine", "Mine")
        .unwrap();
    git::ensure(place.data.path(), 6).unwrap();
    assert!(place.host.offer_folder(other.path()).is_err());

    // What a person types there is theirs, and only there.
    let caller = place
        .host
        .api
        .store()
        .add_on("talk")
        .unwrap()
        .unwrap()
        .caller(false)
        .unwrap();
    let say = |typed: bool| {
        let mut request = async_graphql::Request::new(r#"mutation { say(text: "Hi") }"#);
        if typed {
            request = request.data(Typed(PERSON));
        }
        let runtime = tokio::runtime::Runtime::new().unwrap();
        assert!(
            runtime
                .block_on(place.host.api.ask(caller.clone(), request))
                .errors
                .is_empty()
        );
        place.ask("{ messages(first: 1) { nodes { by } } }")["messages"]["nodes"][0]["by"].clone()
    };
    assert_eq!(say(false), "add-on:talk");
    assert_eq!(say(true), "person:1");
}

#[test]
fn an_add_on_makes_a_repository_under_the_owner_that_was_chosen() {
    let data = tempfile::tempdir().unwrap();
    let mut store = Store::in_memory().unwrap();
    let text = r#"{ "name": "maps", "api": 0, "wants": [
        { "permission": "work.start", "may": "CHANGE", "why": "x" },
        { "permission": "repositories.make", "why": "x" }] }"#;
    let from = store
        .add_repository(&PERSON, "core", "maps", "Maps")
        .unwrap();
    store.install(&PERSON, text, from, "first").unwrap();
    let api = Arc::new(Api::new(store, &[]).unwrap());
    // Where one is only tried, GitHub pretends.
    let host = Host::new(api, data.path(), Some(data.path().into())).unwrap();
    let host = Arc::new(host);
    evoker::owners::connect(&host);
    let place = Place { host, data };
    let caller = |allowed: &[Permission]| Caller::AddOn {
        name: "maps".into(),
        allowed: allowed.iter().cloned().collect(),
        program: false,
    };
    let fails = |caller: Caller, query: &str| {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let answer = runtime.block_on(place.host.api.ask(caller, query));
        answer.errors.first().expect(query).message.clone()
    };
    let all = [
        Permission::WorkStart,
        Permission::RepositoriesMake,
        Permission::RepositoriesRead,
    ];
    let without = [Permission::WorkStart, Permission::RepositoriesRead];

    let there = place.ask_as(caller(&all), "{ owners { name own } }");
    assert_eq!(there["owners"][0], json!({ "name": "you", "own": true }));
    assert_eq!(there["owners"][1]["name"], "a-company");

    let make = r#"mutation { newRepository(name: "walks", about: "x", owner: "a-company") }"#;
    assert!(fails(caller(&without), "{ owners { name } }").contains("repositories.make"));
    assert!(fails(caller(&without), make).contains("repositories.make"));
    let id = place.ask_as(caller(&all), make)["newRepository"].clone();
    let made = place.ask(&format!("{{ repository(id: {id}) {{ name url }} }}"));
    assert_eq!(
        made["repository"]["url"],
        "https://github.com/a-company/walks"
    );

    // Nothing is left behind by one that could not be made.
    assert!(fails(caller(&all), make).contains("already"));
    let refused = r#"mutation { newRepository(name: "roads", about: "x", owner: "refuses") }"#;
    assert!(fails(caller(&all), refused).contains("does not let you"));
    let odd = r#"mutation { newRepository(name: "roads", about: "x", owner: "../you") }"#;
    assert!(fails(caller(&all), odd).contains("no name"));
    let kept = place.ask("{ repositories { nodes { name } } }").to_string();
    assert!(!kept.contains("roads"), "{kept}");

    // The same name under another owner is another repository, and one more is only here.
    let other = r#"mutation { newRepository(name: "walks", about: "x", owner: "you") }"#;
    place.ask_as(caller(&all), other);
    let inside = r#"mutation { newRepository(name: "walks", about: "x") }"#;
    place.ask_as(caller(&all), inside);
    assert!(fails(caller(&all), inside).contains("in Evoker already"));
    let owners = place
        .ask("{ repositories { nodes { owner name } } }")
        .to_string();
    for owner in ["a-company", "you", "core"] {
        let one = json!({ "owner": owner, "name": "walks" }).to_string();
        assert!(owners.contains(&one), "{owners}");
    }

    // Without an owner it is only here, as before.
    let here = r#"mutation { newRepository(name: "here", about: "x") }"#;
    let id = place.ask_as(caller(&without), here)["newRepository"].clone();
    let made = place.ask(&format!("{{ repository(id: {id}) {{ url }} }}"));
    assert_eq!(made["repository"]["url"], Value::Null);

    // To put it there as well it asks the person, who alone says yes.
    let put = |owner: &str| {
        format!(r#"mutation {{ putOnGithub(repository: {id}, owner: "{owner}", name: "map.js") }}"#)
    };
    assert!(fails(caller(&without), &put("you")).contains("repositories.make"));
    assert!(fails(caller(&all), &put("a b")).contains("no name"));
    let open = "{ questions { nodes { id text needsYes answer } } }";
    place.ask_as(caller(&all), &put("you"));
    place.ask_as(caller(&all), &put("a-company"));
    let asked = place.ask(open)["questions"]["nodes"].clone();
    let asked: Vec<_> = asked
        .as_array()
        .unwrap()
        .iter()
        .filter(|one| one["answer"].is_null())
        .collect();
    assert_eq!(asked.len(), 1, "the later one replaces the first");
    assert_eq!(asked[0]["needsYes"], true);
    assert!(
        asked[0]["text"]
            .as_str()
            .unwrap()
            .contains("**here** on GitHub, as **a-company/map.js**")
    );
    let question = asked[0]["id"].as_str().unwrap().parse().unwrap();
    let does = place.host.api.store().to_put(question).unwrap();
    let (repository, owner, name) = does.expect("a yes puts it there");
    let there = Some((owner.as_str(), name.as_str()));
    let not_person = evoker::owners::put(&place.host, &caller(&all), repository, there);
    assert!(not_person.is_err());
    evoker::owners::put(&place.host, &PERSON, repository, there).unwrap();
    let made = place.ask(&format!("{{ repository(id: {id}) {{ url }} }}"));
    assert_eq!(
        made["repository"]["url"],
        "https://github.com/a-company/map.js"
    );
    assert!(fails(caller(&all), &put("you")).contains("elsewhere already"));
}
