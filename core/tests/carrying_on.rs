//! Work that carries on earlier work: the same agent, in the same place, with what it has in mind.

use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::sync::Arc;

use evoker::api::Api;
use evoker::caller::Caller;
use evoker::host::Host;
use evoker::store::{Outcome, Store, Turn};
use evoker::tools::{Desk, answer};
use rusqlite::Connection;
use serde_json::{Value, json};

const ME: Caller = Caller::Person(1);

struct Here {
    store: Store,
    data: tempfile::TempDir,
}

impl Here {
    fn new() -> Here {
        let data = tempfile::tempdir().unwrap();
        let mut store = Store::open(&data.path().join("evoker.db")).unwrap();
        store.add_agent(&ME, "maker", 1, "opus", None, 4).unwrap();
        store.add_agent(&ME, "other", 2, "gpt", None, 4).unwrap();
        Here { store, data }
    }

    fn work(&mut self, ask: &str, agent: Option<&str>, continues: Option<i64>) -> i64 {
        self.store
            .delegate(None, ask, ask, false, None, agent, None, continues)
            .unwrap()
    }

    fn turn(&mut self) -> Turn {
        let due = self.store.due().unwrap().expect("something is due");
        self.store.begin(due).unwrap()
    }

    fn end(&mut self, turn: &Turn, session: &str, context: Option<i64>, outcome: &Outcome) {
        self.store
            .end(turn, Some(session), None, context, outcome)
            .unwrap();
    }

    fn done(&mut self, turn: &Turn, session: &str, context: i64) {
        self.end(turn, session, Some(context), &Outcome::Said("Done".into()));
    }

    fn hours_later(&self) {
        let db = Connection::open(self.data.path().join("evoker.db")).unwrap();
        db.execute(
            "UPDATE turns SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', ended_at, '-3 hours')",
            [],
        )
        .unwrap();
    }
}

#[test]
fn the_same_agent_goes_on_with_what_it_has_in_mind() {
    let mut here = Here::new();
    let first = here.work("Draw it", Some("maker"), None);
    let turn = here.turn();
    assert_eq!((turn.session.as_deref(), turn.home), (None, None));

    // Said while the first still goes on, it waits for it, as they share a folder.
    let second = here.work("Make it blue", None, Some(first));
    assert!(here.store.due().unwrap().is_none());
    here.done(&turn, "s1", 40_000);

    let turn = here.turn();
    assert_eq!(turn.work, Some(second));
    assert_eq!(turn.agent.name, "maker");
    assert_eq!(turn.home, Some(first));
    assert_eq!(turn.session.as_deref(), Some("s1"));
    assert!(turn.prompt.contains("Make it blue"), "{}", turn.prompt);
    assert!(turn.prompt.contains("still counts"), "{}", turn.prompt);
    here.done(&turn, "s1", 60_000);

    // Whichever of the line is named, it goes on from the last.
    here.work("Now green", None, Some(first));
    let turn = here.turn();
    assert_eq!(turn.home, Some(first));
    assert_eq!(turn.session.as_deref(), Some("s1"));
}

#[test]
fn it_begins_anew_when_going_on_would_be_dear_or_cannot_work() {
    // How much it has in mind, whether hours went by, and whether it still goes on from there.
    for (context, later, goes_on) in [
        (Some(200_000), false, true),
        (Some(200_000), true, false),
        (Some(80_000), true, true),
        (Some(400_000), false, false),
        (None, false, true),
        (None, true, false),
    ] {
        let mut here = Here::new();
        let first = here.work("Draw it", Some("maker"), None);
        let turn = here.turn();
        here.end(&turn, "s1", context, &Outcome::Said("Done".into()));
        if later {
            here.hours_later();
        }
        here.work("Make it blue", None, Some(first));
        let turn = here.turn();
        assert_eq!(turn.session.is_some(), goes_on, "{context:?} {later}");
        assert_eq!(turn.prompt.contains("do not remember"), !goes_on);
    }

    // Another agent, or the same one with another program, knows nothing of it.
    let mut here = Here::new();
    let first = here.work("Draw it", Some("maker"), None);
    let turn = here.turn();
    here.done(&turn, "s1", 10);
    here.work("Make it blue", Some("other"), Some(first));
    let turn = here.turn();
    assert_eq!((turn.agent.name.as_str(), turn.session), ("other", None));

    let mut here = Here::new();
    let first = here.work("Draw it", Some("maker"), None);
    let turn = here.turn();
    here.done(&turn, "s1", 10);
    here.store
        .change_agent(&ME, 1, "maker", Some(2), "gpt", None, 4, true, false)
        .unwrap();
    here.work("Make it blue", None, Some(first));
    assert_eq!(here.turn().session, None);

    // A session that broke is not tried again and again.
    let mut here = Here::new();
    let first = here.work("Draw it", Some("maker"), None);
    let turn = here.turn();
    here.done(&turn, "s1", 10);
    here.work("Make it blue", None, Some(first));
    let turn = here.turn();
    assert_eq!(turn.session.as_deref(), Some("s1"));
    here.store
        .end(&turn, None, None, None, &Outcome::Broke("gone".into()))
        .unwrap();
    assert_eq!(here.turn().session, None);
}

#[test]
fn only_whoever_started_work_has_it_carried_on() {
    let mut here = Here::new();
    let first = here.work("Draw it", None, None);
    let turn = here.turn();
    let mut from = |work, continues| {
        here.store
            .delegate(work, "x", "x", false, None, None, None, Some(continues))
            .map_err(|error| error.to_string())
    };
    assert!(from(turn.work, first).unwrap_err().contains("from here"));
    assert!(from(None, 99).is_err());
    assert!(from(None, first).is_ok());
}

#[test]
fn an_agent_opens_what_earlier_work_attached() {
    let mut here = Here::new();
    let work = here.work("Draw it", None, None);
    let id = here.store.attach(work, "my board.png", 3).unwrap();
    let Here { store, data } = here;
    let (artifacts, files) = (
        data.path().join("artifacts"),
        data.path().join("files-of-it"),
    );
    std::fs::create_dir_all(&artifacts).unwrap();
    std::fs::create_dir_all(&files).unwrap();
    std::fs::write(artifacts.join(id.to_string()), "png").unwrap();
    let api = Arc::new(Api::new(store, &[]).unwrap());
    let desk = Desk {
        turn: 0,
        thread: None,
        host: Arc::new(Host::new(api, data.path(), None).unwrap()),
        work: None,
        repository: None,
        change: false,
        line: None,
        files: files.clone(),
    };
    let open = |id: i64| -> Value {
        let (mut mine, its) = UnixStream::pair().unwrap();
        let call = json!({ "tool": "open_artifact", "with": { "id": id }, "file": null });
        mine.write_all(call.to_string().as_bytes()).unwrap();
        mine.shutdown(std::net::Shutdown::Write).unwrap();
        answer(&desk, its);
        let mut said = String::new();
        mine.read_to_string(&mut said).unwrap();
        serde_json::from_str(&said).unwrap()
    };
    for _ in 0..2 {
        let said = open(id);
        assert_eq!(said["failed"], false, "{said}");
        assert!(
            said["text"]
                .as_str()
                .unwrap()
                .ends_with("artifact-1-my_board.png")
        );
    }
    assert_eq!(
        std::fs::read_to_string(files.join("artifact-1-my_board.png")).unwrap(),
        "png"
    );
    assert_eq!(open(77)["failed"], true);
}
