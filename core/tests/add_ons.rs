//! An add-on from its repository to what it does: offered, installed, woken and used by the lead. Its
//! program runs in the real sandbox.

use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use std::time::{Duration, Instant};

use evoker::api::Api;
use evoker::caller::Caller;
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
        .add_agent(&PERSON, "opus", "claude", "opus", None, 2)
        .unwrap();
    store.add_repository(&PERSON, "notes", "Notes").unwrap();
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
        git::clone(self.data.path(), 1, &to).unwrap();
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
    place.host.offer(None, 1).unwrap();
    let asked = place.ask("{ questions { nodes { text } } }").to_string();
    assert!(
        asked.contains("have agents look into things, for up to $1.00"),
        "{asked}"
    );
    assert!(
        place.host.api.store().add_ons().unwrap().is_empty(),
        "not before the yes"
    );
    place.say_yes();

    let tools = place.host.tools(None).unwrap();
    assert_eq!(tools[0]["name"], "notes_keep");
    assert!(
        place
            .host
            .use_ability(None, "notes_burn", &json!({}))
            .is_err()
    );
    let said = place
        .host
        .use_ability(None, "notes_keep", &json!({ "text": "Why is it blue?" }))
        .unwrap();
    assert_eq!(said, "Kept.");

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
            .end(&turn, None, None, &Outcome::Said("The light".into()))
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
    assert!(place.host.tools(None).unwrap().is_empty());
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
    place.host.offer(None, 1).unwrap();
    place.say_yes();
    place.version(r#"sed -i 's/"done": "Boolean!"/"done": "Int!"/' evoker.json"#);
    let why = place.host.offer(None, 1).unwrap_err().to_string();
    assert!(
        why.contains("Note.done was Boolean! and cannot become Int!"),
        "{why}"
    );

    // It cannot reach the network or change its folder, and says so.
    place.version("printf '%s' 'import { writeFileSync } from \"node:fs\"; writeFileSync(\"x\", \"y\");' > program.mjs");
    place.host.offer(None, 1).unwrap();
    place.say_yes();
    let until = Instant::now() + Duration::from_secs(20);
    loop {
        place.host.look().unwrap();
        let why = place.host.api.store().add_on("notes").unwrap().unwrap().why;
        if let Some(why) = why {
            assert!(why.contains("read-only file system"), "{why}");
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
    place.host.offer(None, 1).unwrap();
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
