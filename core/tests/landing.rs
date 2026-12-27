//! How changes get in: reviews, rules, and repositories that are elsewhere too. The agents here only
//! pretend, and git is real.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

use evoker::api::Api;
use evoker::caller::{Caller, Permission};
use evoker::git;
use evoker::host::Host;
use evoker::landing;
use evoker::store::{Needs, Outcome, Rule, Store, Turn};

const ME: Caller = Caller::Person(1);

struct Here {
    host: Host,
    data: tempfile::TempDir,
}

fn run(folder: &Path, args: &[&str]) -> String {
    let done = Command::new("git")
        .arg("-C")
        .arg(folder)
        .args(["-c", "user.name=a", "-c", "user.email=a@example.com"])
        .args(args)
        .output()
        .unwrap();
    assert!(done.status.success(), "{args:?}: {done:?}");
    String::from_utf8(done.stdout).unwrap().trim().to_owned()
}

impl Here {
    fn new() -> Here {
        let data = tempfile::tempdir().unwrap();
        let mut store = Store::open(&data.path().join("evoker.db")).unwrap();
        store.invite("ann").unwrap();
        store.add_agent(&ME, "maker", 1, "opus", None, 4).unwrap();
        store.add_agent(&ME, "critic", 2, "gpt", None, 4).unwrap();
        let api = Arc::new(Api::new(store, &[]).unwrap());
        let host = Host::new(api, data.path(), None).unwrap();
        Here { host, data }
    }

    fn change(&self, repository: i64) -> i64 {
        self.host
            .api
            .store()
            .delegate(
                None,
                "Change it",
                "Do it",
                true,
                Some(repository),
                Some("maker"),
                None,
                None,
            )
            .unwrap()
    }

    fn turn(&self) -> Turn {
        let mut store = self.host.api.store();
        let due = store.due().unwrap().expect("something is due");
        store.begin(due).unwrap()
    }

    fn end(&self, turn: &Turn, said: &str) {
        let said = Outcome::Said(said.into());
        self.host
            .api
            .store()
            .end(turn, None, None, None, &said)
            .unwrap();
        self.along();
    }

    /// As often as it takes until nothing changes.
    fn along(&self) {
        for _ in 0..4 {
            landing::move_along(&self.host).unwrap();
        }
    }

    /// Writes a file in the agent's folder and submits it.
    fn write(
        &self,
        turn: &Turn,
        file: &str,
        content: &str,
    ) -> Result<String, evoker::error::Error> {
        let folder = self.folder(turn);
        std::fs::write(folder.join(file), content).unwrap();
        run(&folder, &["add", "."]);
        run(&folder, &["commit", "-qm", "x"]);
        self.submit(turn, &folder)
    }

    fn submit(&self, turn: &Turn, folder: &Path) -> Result<String, evoker::error::Error> {
        let to = folder.join("../bundle");
        run(
            folder,
            &[
                "bundle",
                "create",
                "-q",
                &to.to_string_lossy(),
                "HEAD",
                "^origin/HEAD",
            ],
        );
        let bundle = std::fs::read(to).unwrap();
        git::submit(
            self.data.path(),
            turn.repository.unwrap(),
            turn.line.as_deref(),
            &bundle,
        )
    }

    fn folder(&self, turn: &Turn) -> PathBuf {
        let folder = self
            .data
            .path()
            .join(format!("agents/{}/folder", turn.work.unwrap()));
        if !folder.exists() {
            std::fs::create_dir_all(folder.parent().unwrap()).unwrap();
            let id = turn.repository.unwrap();
            landing::ready(&self.host, id).unwrap();
            git::clone(self.data.path(), id, turn.line.as_deref(), &folder).unwrap();
        }
        folder
    }

    fn main(&self, id: i64, file: &str) -> Option<String> {
        git::read(self.data.path(), id, "main", file).ok()
    }

    async fn work(&self, id: i64) -> serde_json::Value {
        let asked = format!(
            "{{ work(id: {id}) {{ state waitsFor answer proof {{ nodes {{ how held }} }} }} }}"
        );
        let said = serde_json::to_value(self.host.api.ask(ME, &asked).await).unwrap();
        said["data"]["work"].clone()
    }

    fn set(&self, name: &str, value: &str) {
        self.host
            .api
            .store()
            .change_setting(&ME, name, value)
            .unwrap();
    }

    fn question(&self) -> i64 {
        let store = self.host.api.store();
        (1..20)
            .rev()
            .find(|id| store.is_open(*id).unwrap())
            .expect("something is asked")
    }
}

#[tokio::test]
async fn without_rules_a_change_goes_in_at_once() {
    let here = Here::new();
    let id = here
        .host
        .api
        .store()
        .add_repository(&ME, "core", "a", "x")
        .unwrap();
    let work = here.change(id);
    let turn = here.turn();
    assert_eq!(turn.line, None);
    here.write(&turn, "a.txt", "one").unwrap();
    assert_eq!(here.main(id, "a.txt").as_deref(), Some("one"));
    here.end(&turn, "Done");
    assert_eq!(here.work(work).await["state"], "DONE");
}

#[tokio::test]
async fn a_reviewed_change_goes_in_when_it_passes() {
    let here = Here::new();
    let id = here
        .host
        .api
        .store()
        .add_repository(&ME, "core", "a", "x")
        .unwrap();
    here.set("review.agent", "2");
    let work = here.change(id);
    let turn = here.turn();
    here.write(&turn, "a.txt", "wrong").unwrap();
    here.end(&turn, "Done");
    assert_eq!(here.main(id, "a.txt"), None);
    assert_eq!(here.work(work).await["waitsFor"], "REVIEW");

    // The reviewer has the change in its folder, and sends it back.
    let review = here.turn();
    assert_eq!(review.agent.name, "critic");
    assert!(review.prompt.contains("Do it") && !review.change);
    let folder = here.folder(&review);
    assert_eq!(
        run(&folder, &["diff", "--name-only", "origin/main...HEAD"]),
        "a.txt"
    );
    // Without a result it goes on.
    here.end(&review, "Looks fine");
    let review = here.turn();
    assert!(review.prompt.contains("judge"));
    let judge = |turn: &Turn, passes, findings| {
        let mut store = here.host.api.store();
        store.judge(turn.work.unwrap(), passes, findings).unwrap();
    };
    judge(&review, false, "It says wrong.");
    let first = review.work;
    let said = Outcome::Said("Sent back".into());
    here.host
        .api
        .store()
        .end(&review, Some("r1"), None, Some(9000), &said)
        .unwrap();
    here.along();

    let turn = here.turn();
    assert_eq!(turn.work, Some(work));
    assert!(
        turn.prompt.contains("critic found:\nIt says wrong."),
        "{}",
        turn.prompt
    );
    let folder = here.folder(&turn);
    run(&folder, &["fetch", "-q"]);
    here.write(&turn, "a.txt", "right").unwrap();
    here.end(&turn, "Done now");
    let review = here.turn();
    // The same reviewer looks again, and remembers.
    assert_eq!(
        (review.home, review.session.as_deref()),
        (first, Some("r1"))
    );
    assert!(review.prompt.contains("still counts"));
    let folder = here.folder(&review);
    assert_eq!(
        std::fs::read_to_string(folder.join("a.txt")).unwrap(),
        "right"
    );
    assert!(
        review.prompt.contains("It says wrong."),
        "{}",
        review.prompt
    );
    judge(&review, true, "");
    here.end(&review, "Good");
    let said = here.work(work).await;
    assert_eq!(
        (&said["state"], &said["answer"]),
        (&"DONE".into(), &"Done now".into())
    );
    assert_eq!(said["proof"]["nodes"][0]["how"], "REVIEW");
    assert_eq!(here.main(id, "a.txt").as_deref(), Some("right"));
    assert!(!git::has_line(
        here.data.path(),
        id,
        turn.line.as_deref().unwrap()
    ));
}

#[tokio::test]
async fn after_three_rounds_the_person_is_asked() {
    let here = Here::new();
    let id = here
        .host
        .api
        .store()
        .add_repository(&ME, "core", "a", "x")
        .unwrap();
    here.set("review.agent", "2");
    let work = here.change(id);
    for round in 0..3 {
        let turn = here.turn();
        assert_eq!(turn.work, Some(work));
        if round > 0 {
            run(&here.folder(&turn), &["fetch", "-q"]);
        }
        here.write(&turn, "a.txt", &format!("{round}")).unwrap();
        here.end(&turn, "Done");
        let review = here.turn();
        let judged = here
            .host
            .api
            .store()
            .judge(review.work.unwrap(), false, "No.");
        judged.unwrap();
        here.end(&review, "No");
    }
    assert_eq!(here.work(work).await["state"], "ASKING");
    let question = here.question();
    let answered = here
        .host
        .api
        .store()
        .answer(&ME, question, "Take it as it is");
    answered.unwrap();
    here.along();
    assert_eq!(here.work(work).await["state"], "DONE");
    assert_eq!(here.main(id, "a.txt").as_deref(), Some("2"));
}

#[tokio::test]
async fn changes_that_meet_are_put_together_or_sent_back() {
    let here = Here::new();
    let id = here
        .host
        .api
        .store()
        .add_repository(&ME, "core", "a", "x")
        .unwrap();
    here.set("review.agent", "2");
    let works = [here.change(id), here.change(id), here.change(id)];
    let turns = [here.turn(), here.turn(), here.turn()];
    for (turn, (file, content)) in
        turns
            .iter()
            .zip([("a.txt", "one"), ("b.txt", "two"), ("a.txt", "three")])
    {
        here.write(turn, file, content).unwrap();
        here.end(turn, "Done");
    }
    for _ in 0..3 {
        let review = here.turn();
        here.host
            .api
            .store()
            .judge(review.work.unwrap(), true, "")
            .unwrap();
        here.end(&review, "Good");
    }
    assert_eq!(here.main(id, "a.txt").as_deref(), Some("one"));
    assert_eq!(here.main(id, "b.txt").as_deref(), Some("two"));
    let turn = here.turn();
    assert_eq!(turn.work, Some(works[2]));
    assert!(turn.prompt.contains("It is in: a.txt"), "{}", turn.prompt);
    // As it is told to.
    let folder = here.folder(&turn);
    run(&folder, &["fetch", "-q"]);
    run(
        &folder,
        &["merge", "-q", "-s", "ours", "-m", "x", "origin/main"],
    );
    here.submit(&turn, &folder).unwrap();
    here.end(&turn, "Done");
    let review = here.turn();
    here.host
        .api
        .store()
        .judge(review.work.unwrap(), true, "")
        .unwrap();
    here.end(&review, "Good");
    assert_eq!(here.main(id, "a.txt").as_deref(), Some("three"));
}

#[tokio::test]
async fn a_repository_elsewhere_is_kept_the_same() {
    let here = Here::new();
    // Somebody else's, with something in it.
    let there = tempfile::tempdir().unwrap();
    let (theirs, bare) = (there.path().join("theirs"), there.path().join("b.git"));
    run(
        there.path(),
        &["init", "-q", "--bare", "-b", "trunk", "b.git"],
    );
    run(there.path(), &["clone", "-q", "b.git", "theirs"]);
    let push = |file: &str, content: &str| {
        std::fs::write(theirs.join(file), content).unwrap();
        run(&theirs, &["add", "."]);
        run(&theirs, &["commit", "-qm", "x"]);
        run(&theirs, &["push", "-q", "origin", "HEAD:trunk"]);
    };
    push("a.txt", "one");
    let url = bare.to_string_lossy();
    assert_eq!(git::branch_there(&url, None).unwrap(), "trunk");
    let id = here
        .host
        .api
        .store()
        .bring_in(&ME, &url, "trunk", "PUSH")
        .unwrap();
    let work = here.change(id);
    let turn = here.turn();
    let folder = here.folder(&turn);
    assert_eq!(
        std::fs::read_to_string(folder.join("a.txt")).unwrap(),
        "one"
    );

    // Both change something, and both have it in the end.
    push("b.txt", "theirs");
    here.write(&turn, "c.txt", "ours").unwrap();
    assert_eq!(
        here.main(id, "c.txt"),
        None,
        "it is not in before it is done"
    );
    here.end(&turn, "Done");
    assert_eq!(here.work(work).await["state"], "DONE");
    assert_eq!(here.main(id, "b.txt").as_deref(), Some("theirs"));
    run(&theirs, &["fetch", "-q"]);
    assert_eq!(run(&theirs, &["show", "origin/trunk:c.txt"]), "ours");

    // What they made anew is taken as it is, as nothing here is lost by it.
    run(&theirs, &["reset", "-q", "--hard", "HEAD"]);
    std::fs::write(theirs.join("a.txt"), "anew").unwrap();
    run(&theirs, &["commit", "-qam", "x", "--amend"]);
    run(&theirs, &["push", "-q", "--force", "origin", "HEAD:trunk"]);
    let remote = here.host.api.store().remote(id).unwrap().unwrap();
    landing::sync(&here.host, &remote).unwrap();
    assert_eq!(here.main(id, "a.txt").as_deref(), Some("anew"));

    // When it is out of reach, work that needs it is not lost.
    let _work = here.change(id);
    let turn = here.turn();
    here.write(&turn, "d.txt", "later").unwrap();
    std::fs::rename(&bare, there.path().join("away.git")).unwrap();
    here.end(&turn, "Done");
    std::fs::rename(there.path().join("away.git"), &bare).unwrap();
    let question = here.question();
    here.host
        .api
        .store()
        .answer(&ME, question, "Try again")
        .unwrap();
    here.along();
    run(&theirs, &["fetch", "-q"]);
    assert_eq!(run(&theirs, &["show", "origin/trunk:d.txt"]), "later");
}

#[test]
fn reviewers_are_told_what_else_to_look_at() {
    let here = Here::new();
    let store = || here.host.api.store();
    let id = store().add_repository(&ME, "core", "a", "x").unwrap();
    let by = Caller::AddOn {
        name: "notes".into(),
        allowed: vec![Permission::RulesSet, Permission::WorkStart]
            .into_iter()
            .collect(),
        program: true,
    };
    let rule = Rule {
        of: "notes_Note".into(),
        thing: 1,
        limit_cents: None,
        at_once: None,
        before: Needs {
            reviewers: vec![2],
            ..Needs::default()
        },
        look_at: Some("Compare it with artifact 12".into()),
    };
    store().set_rule(&by, &rule).unwrap();
    let work = here.change(id);
    rusqlite::Connection::open(here.data.path().join("evoker.db"))
        .unwrap()
        .execute("UPDATE work SET about_type = 'notes_Note', about = 1", [])
        .unwrap();
    let turn = here.turn();
    here.write(&turn, "a.txt", "one").unwrap();
    here.end(&turn, "Done");
    let review = here.turn();
    assert!(
        review.prompt.contains("Compare it with artifact 12")
            && review
                .prompt
                .contains(&format!("The change is work {work}")),
        "{}",
        review.prompt
    );
}

#[tokio::test]
async fn a_change_that_waits_shows_what_there_is_to_know() {
    let here = Here::new();
    let store = || here.host.api.store();
    let id = store().add_repository(&ME, "core", "a", "x").unwrap();
    let by = Caller::AddOn {
        name: "notes".into(),
        allowed: [Permission::RulesSet, Permission::WorkStart].into(),
        program: true,
    };
    let rule = Rule {
        of: "notes_Note".into(),
        thing: 1,
        limit_cents: None,
        at_once: None,
        before: Needs {
            hold: true,
            ..Needs::default()
        },
        look_at: None,
    };
    store().set_rule(&by, &rule).unwrap();
    let work = here.change(id);
    rusqlite::Connection::open(here.data.path().join("evoker.db"))
        .unwrap()
        .execute("UPDATE work SET about_type = 'notes_Note', about = 1", [])
        .unwrap();
    let turn = here.turn();
    here.write(&turn, "a.txt", "one\ntwo\n").unwrap();
    assert_eq!(store().approval(work).unwrap(), None, "it is not done");
    here.end(&turn, "Made it");
    let approval = store().approval(work).unwrap().unwrap();
    assert_eq!(approval.changes, "1 file, with 2 lines added and 0 removed");
    assert_eq!(approval.checked, "Nobody checked it");
    assert!(approval.unchecked);
    assert_eq!(approval.goes, "Into the newest version, in Evoker");

    // The same check counts as it came out last.
    let prove = |claim: &str, how: &str, held| {
        store().prove(work, claim, how, held, "").unwrap();
    };
    prove("it adds up", "TESTS", Some(false));
    let approval = store().approval(work).unwrap().unwrap();
    assert_eq!(approval.checked, "Nobody checked it, 1 check failed");
    prove("it adds up", "TESTS", Some(true));
    prove("on a real phone", "NONE", None);
    let approval = store().approval(work).unwrap().unwrap();
    assert_eq!(
        (approval.checked.as_str(), approval.unchecked),
        ("Its tests pass, 1 thing was not checked", false)
    );

    let all = store().all_needs(&ME).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(
        (all[0].work, all[0].title.as_str(), all[0].text.as_str()),
        (Some(work), "Change it", "Made it")
    );
    let query = "{ needs { id work { approval { checked } } question { id } } }";
    let said = serde_json::to_value(here.host.api.ask(ME, query).await).unwrap();
    assert_eq!(
        said["data"]["needs"],
        serde_json::json!([{ "id": format!("work-{work}"), "question": null,
            "work": { "approval": { "checked": "Its tests pass, 1 thing was not checked" } } }])
    );
    store().release(&ME, work).unwrap();
    assert_eq!(store().all_needs(&ME).unwrap(), []);
    assert_eq!(store().approval(work).unwrap(), None);
}

#[test]
fn a_repository_out_of_reach_waits_for_the_person_once_it_failed_again() {
    let here = Here::new();
    let store = || here.host.api.store();
    let id = store()
        .bring_in(&ME, "https://github.com/ann/trains", "main", "PUSH")
        .unwrap();
    let after = |error| {
        std::thread::sleep(std::time::Duration::from_millis(3));
        store().looked_at(id, error).unwrap();
        store().all_needs(&ME).unwrap().len()
    };
    assert_eq!(after(Some("no line")), 0, "once may be the line");
    assert_eq!(after(Some("no line")), 1);
    assert_eq!(after(Some("no line")), 1);
    assert_eq!(after(None), 0);
    assert_eq!(after(Some("no line")), 0);
}
