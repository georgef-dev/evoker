//! What was built is started, kept apart, tried and ended. The apps here are real programs in the sandbox,
//! made of what every computer with Evoker has: `sh` and `node` where it is there.

use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use std::time::{Duration, Instant};

use evoker::api::Api;
use evoker::apps::{self, App, State, Which};
use evoker::caller::Caller;
use evoker::host::Host;
use evoker::store::{Outcome, Store};
use evoker::{git, landing};

const ME: Caller = Caller::Person(1);
/// Counts how often it was asked, in its folder, and says what it can see.
const SERVER: &str = r#"
const fs = require("fs");
require("http").createServer((asked, answer) => {
  if (asked.url === "/end") process.exit(3);
  if (!["localhost:", "127.0.0.1:"].some((name) => asked.headers.host === name + process.env.PORT)) { answer.statusCode = 403; return answer.end(); }
  const n = fs.existsSync("data") ? Number(fs.readFileSync("data", "utf8")) + 1 : 1;
  fs.writeFileSync("data", String(n));
  answer.setHeader("set-cookie", ["sid=" + n + "; HttpOnly", "theme=dark"]);
  answer.setHeader("x-frame-options", "DENY");
  answer.setHeader("content-type", "text/html");
  answer.end(JSON.stringify({ n, version: VERSION, cookie: asked.headers.cookie ?? null, secret: fs.existsSync(process.env.EVOKER_OUT ?? "/evoker.db") }));
}).listen(process.env.PORT, "127.0.0.1");
"#;

struct Here {
    host: Arc<Host>,
    data: tempfile::TempDir,
    server: tokio::runtime::Runtime,
    repository: i64,
}

/// A computer without node cannot run these apps.
fn has_node() -> bool {
    evoker::sandbox::found("node").is_some() && evoker::sandbox::check_available().is_ok()
}

impl Here {
    fn new(files: &[(&str, &str)]) -> Here {
        let data = tempfile::tempdir().unwrap();
        let mut store = Store::open(&data.path().join("evoker.db")).unwrap();
        store.invite("ann").unwrap();
        store.add_agent(&ME, "maker", 1, "opus", None, 4).unwrap();
        // Tests run at the same time, each with ports of its own.
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let first = i64::from(port).min(64_000);
        store
            .change_setting(&ME, "app.port", &first.to_string())
            .unwrap();
        let repository = store.new_repository(&ME, "shop", "A shop").unwrap();
        let api = Arc::new(Api::new(store, &[]).unwrap());
        api.reload().unwrap();
        let host = Arc::new(Host::new(api, data.path(), None).unwrap());
        let here = Here {
            host,
            data,
            server: tokio::runtime::Runtime::new().unwrap(),
            repository,
        };
        here.put(files);
        here
    }

    fn put(&self, files: &[(&str, &str)]) {
        let folder = tempfile::tempdir().unwrap();
        for (name, content) in files {
            std::fs::write(folder.path().join(name), content).unwrap();
        }
        git::ensure(self.data.path(), self.repository).unwrap();
        git::put(self.data.path(), self.repository, folder.path(), "It").unwrap();
    }

    fn open(&self, which: Which) -> Arc<App> {
        let _in_it = self.server.enter();
        let app = apps::open(&self.host, (self.repository, which))
            .unwrap()
            .expect("it says how");
        let until = Instant::now() + Duration::from_secs(60);
        while matches!(app.state(), State::Preparing(_)) {
            assert!(Instant::now() < until, "{:?}", app.state());
            std::thread::sleep(Duration::from_millis(20));
        }
        app
    }

    /// What a browser gets at its door.
    fn get(&self, app: &App, path: &str, cookie: &str) -> (u16, Vec<String>, String) {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .build()
            .into();
        let mut answer = agent
            .get(format!("http://127.0.0.1:{}{path}", app.door.unwrap()))
            .header("cookie", cookie)
            .header("accept", "text/html")
            .call()
            .unwrap();
        let headers = answer
            .headers()
            .iter()
            .map(|(name, value)| format!("{name}: {}", value.to_str().unwrap()))
            .collect();
        (
            answer.status().as_u16(),
            headers,
            answer.body_mut().read_to_string().unwrap(),
        )
    }

    fn sign_in(&self) -> String {
        let mut store = self.host.api.store();
        let code = store.invite("ann").unwrap();
        format!("evoker={}", store.sign_in(&code).unwrap())
    }

    /// A change that adds or changes files, submitted and held for a word.
    fn change(&self, files: &[(&str, &str)]) -> i64 {
        let work = self
            .host
            .api
            .store()
            .delegate(
                None,
                "Change it",
                "Do it",
                true,
                Some(self.repository),
                None,
                None,
                None,
            )
            .unwrap();
        // Changes that wait for a word are on a branch of their own.
        let kept = rusqlite::Connection::open(self.data.path().join("evoker.db")).unwrap();
        let line = evoker::store::own_line(work);
        kept.execute(
            "UPDATE work SET line = ? WHERE id = ?",
            rusqlite::params![line, work],
        )
        .unwrap();
        let turn = {
            let mut store = self.host.api.store();
            let due = store.due().unwrap().unwrap();
            store.begin(due).unwrap()
        };
        let folder = self.data.path().join("made").join(work.to_string());
        git::clone(
            self.data.path(),
            self.repository,
            turn.line.as_deref(),
            &folder,
        )
        .unwrap();
        for (name, content) in files {
            std::fs::write(folder.join(name), content).unwrap();
        }
        let run = |args: &[&str]| {
            let done = Command::new("git")
                .arg("-C")
                .arg(&folder)
                .args(["-c", "user.name=a", "-c", "user.email=a@example.com"])
                .args(args)
                .output()
                .unwrap();
            assert!(done.status.success(), "{done:?}");
        };
        run(&["add", "."]);
        run(&["commit", "-qm", "x"]);
        run(&[
            "bundle",
            "create",
            "-q",
            "../bundle",
            "HEAD",
            "^origin/HEAD",
        ]);
        let bundle = std::fs::read(folder.join("../bundle")).unwrap();
        let tip = git::submit(
            self.data.path(),
            self.repository,
            turn.line.as_deref(),
            &bundle,
        )
        .unwrap();
        self.host
            .api
            .store()
            .end(&turn, None, None, None, &Outcome::Said("Done".into()))
            .unwrap();
        // As a rule for it would have it wait.
        kept.execute(
            "UPDATE work SET stage = 'HOLD', tip = ? WHERE id = ?",
            rusqlite::params![tip, work],
        )
        .unwrap();
        work
    }
}

impl Drop for Here {
    fn drop(&mut self) {
        self.host.apps.stop();
    }
}

const RUN: &str = r#"{ "start": "node server.js" }"#;

fn server(version: u8) -> String {
    SERVER.replace("VERSION", &version.to_string())
}

fn json(text: &str) -> serde_json::Value {
    let end = text
        .find("<script>")
        .expect("what lets the person point is added");
    serde_json::from_str(&text[..end]).unwrap()
}

#[test]
fn only_who_is_signed_in_comes_through_and_the_app_does_not_see_how() {
    if !has_node() {
        return;
    }
    let here = Here::new(&[("evoker.run.json", RUN), ("server.js", &server(1))]);
    let app = here.open(Which::Mine);
    assert_eq!(app.state(), State::Up);
    assert_eq!(here.get(&app, "/", "").0, 401);
    assert_eq!(here.get(&app, "/", "evoker=wrong").0, 401);
    let me = here.sign_in();
    let (status, headers, text) = here.get(
        &app,
        "/",
        &format!("{me}; app{}.sid=mine; app99.sid=other", here.repository),
    );
    assert_eq!(status, 200);
    assert_eq!(json(&text)["cookie"], "sid=mine");
    assert_eq!(json(&text)["secret"], false);
    assert!(
        headers
            .iter()
            .any(|one| one.starts_with(&format!("set-cookie: app{}.sid=", here.repository)))
    );
    assert!(headers.contains(&"set-cookie: theme=dark".to_owned()));
    assert!(!headers.iter().any(|one| one.starts_with("x-frame-options")));
    // The first app at a port has what another left there cleared, once.
    let clears = |headers: &[String]| headers.iter().any(|one| one.starts_with("clear-site-data"));
    assert!(clears(&here.get(&app, "/.evoker/enter", &me).1));
    assert!(!clears(&here.get(&app, "/.evoker/enter", &me).1));
}

#[test]
fn a_change_is_tried_on_a_copy_and_what_the_person_has_stays() {
    if !has_node() {
        return;
    }
    let here = Here::new(&[
        ("evoker.run.json", RUN),
        ("server.js", &server(1)),
        (".gitignore", "data\n"),
    ]);
    let me = here.sign_in();
    let ask = |app: &App| json(&here.get(app, "/", &me).2);
    let mine = here.open(Which::Mine);
    ask(&mine);
    assert_eq!(ask(&mine)["n"], 2);

    let work = here.change(&[("server.js", &server(2))]);
    let tried = here.open(Which::Change(work));
    assert_ne!(tried.door, mine.door);
    let said = ask(&tried);
    assert_eq!(
        (&said["n"], &said["version"]),
        (&3.into(), &2.into()),
        "it begins with a copy"
    );
    ask(&tried);
    let said = ask(&mine);
    assert_eq!(
        (&said["n"], &said["version"]),
        (&3.into(), &1.into()),
        "the person's went on by itself"
    );

    // What an agent looks at is another copy, which nobody else reaches.
    let looked = here.open(Which::Agent(work));
    assert_eq!(looked.door, None);
    let said = ureq::get(format!("http://127.0.0.1:{}/", looked.port))
        .call()
        .unwrap()
        .body_mut()
        .read_to_string()
        .unwrap();
    assert!(
        said.contains(r#""n":4"#) && said.contains(r#""version":2"#),
        "{said}"
    );
    assert_eq!(ask(&mine)["n"], 4);

    // Once it is in, the person's has the new version and its own data, and the copies go.
    here.host.api.store().release(&ME, work).unwrap();
    for _ in 0..3 {
        landing::move_along(&here.host).unwrap();
    }
    let mine = here.open(Which::Mine);
    let said = ask(&mine);
    assert_eq!((&said["n"], &said["version"]), (&5.into(), &2.into()));
    apps::tidy(&here.host).unwrap();
    let left: Vec<_> = std::fs::read_dir(
        here.data
            .path()
            .join("apps")
            .join(here.repository.to_string()),
    )
    .unwrap()
    .map(|one| one.unwrap().file_name())
    .collect();
    assert_eq!(left, ["mine"]);
    let gone = apps::open(&here.host, (here.repository, Which::Change(work)));
    assert!(gone.is_err());
}

#[test]
fn what_goes_wrong_is_said() {
    if !has_node() {
        return;
    }
    let here = Here::new(&[(
        "evoker.run.json",
        r#"{ "prepare": "echo no such thing >&2; exit 1", "start": "true" }"#,
    )]);
    let app = here.open(Which::Mine);
    assert!(matches!(app.state(), State::Broke(why) if why.contains("failed")));
    assert_eq!(app.said(), "no such thing");

    here.put(&[("evoker.run.json", RUN), ("server.js", &server(1))]);
    let app = here.open(Which::Mine);
    assert_eq!(app.state(), State::Up, "a new version is tried anew");
    let me = here.sign_in();
    let _ = here.get(&app, "/end", &me);
    let until = Instant::now() + Duration::from_secs(5);
    while app.state() == State::Up && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(matches!(app.state(), State::Broke(why) if why.contains("ended by itself")));

    here.put(&[("readme", "Only words")]);
    let found = apps::open(&here.host, (here.repository, Which::Mine)).unwrap();
    assert!(found.is_none(), "nobody knows how");
}

#[test]
fn pages_alone_are_shown_and_nothing_beside_them() {
    if evoker::sandbox::check_available().is_err() {
        return;
    }
    let here = Here::new(&[
        ("index.html", "<h1>Hello</h1>"),
        ("more.html", "<p>More</p>"),
        (".secret", "x"),
    ]);
    let app = here.open(Which::Mine);
    assert_eq!(app.state(), State::Up);
    let me = here.sign_in();
    let get = |path: &str| here.get(&app, path, &me);
    assert!(get("/").2.starts_with("<h1>Hello</h1><script>"));
    assert!(get("/more").2.starts_with("<p>More</p>"));
    assert!(
        get("/any/where").2.starts_with("<h1>Hello</h1>"),
        "a page may read the address itself"
    );
    for path in ["/.secret", "/%2e%2e/log", "/missing.js", "/../log"] {
        assert_eq!(get(path).0, 404, "{path}");
    }
    let folder = here
        .data
        .path()
        .join("apps")
        .join(here.repository.to_string())
        .join("mine/folder");
    std::os::unix::fs::symlink(Path::new("/etc/hostname"), folder.join("link.html")).unwrap();
    assert_eq!(get("/link.html").0, 404);
}

#[test]
fn who_submits_hears_when_the_person_cannot_open_it() {
    let missing = |files: &[(&str, &str)]| {
        let here = Here::new(files);
        let commit = git::tip(here.data.path(), here.repository, git::MAIN).unwrap();
        apps::How::missing(here.data.path(), here.repository, &commit)
    };
    assert!(missing(&[("server.js", "")]).contains("evoker.run.json"));
    assert!(missing(&[("evoker.run.json", "{")]).contains("cannot open it"));
    assert_eq!(missing(&[("evoker.run.json", RUN)]), "");
    assert_eq!(missing(&[("index.html", "")]), "");
    assert_eq!(
        missing(&[("evoker.json", "{}")]),
        "",
        "an add-on is installed instead"
    );
}
