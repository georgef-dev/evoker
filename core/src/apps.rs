//! Runs what Evoker built, for a look at it: each app in the sandbox, from the files of one version, as
//! long as somebody looks at it. A person reaches it only through its [`crate::door`].
//!
//! The version a person has keeps its folder, and with it whatever the app wrote there. A change that is
//! tried, and an agent that looks, get a copy of that folder, so nothing they do is in the person's.

use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::net::{IpAddr, Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::error::{Error, Result, refused};
use crate::host::Host;
use crate::runtime::Runtime;
use crate::sandbox::{Runs, Sandbox};

/// Says how an app starts, at the top of its repository.
pub const FILE: &str = "evoker.run.json";
/// How many can be open to a person at the same time, each at a port of its own.
pub const DOORS: u16 = 8;
const LOOK_EVERY: Duration = Duration::from_millis(200);
/// How long it may take to get what it needs, and to answer after that.
const PREPARE_TIME: Duration = Duration::from_secs(20 * 60);
const START_TIME: Duration = Duration::from_secs(90);
/// What it says is kept up to this.
const MAX_LOG: u64 = 10 * 1024 * 1024;
const LOG_SHOWN: i64 = 6000;
/// What an app may ask to use of the person's.
const CLAUDE: &str = "claude";

/// Which version of what is in a repository, and for whom.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Which {
    /// The newest version, with the person's own data.
    Mine,
    /// A change that is not in yet, by its work.
    Change(i64),
    /// What an agent looks at, by its work. No person sees it.
    Agent(i64),
}

pub type Key = (i64, Which);

fn name((repository, which): Key) -> String {
    match which {
        Which::Mine => repository.to_string(),
        Which::Change(work) => format!("{repository}w{work}"),
        Which::Agent(work) => format!("{repository}a{work}"),
    }
}

/// How an app starts.
#[derive(Debug, Default, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct How {
    /// Run first, after each change, such as `npm ci`.
    pub prepare: Option<String>,
    /// Starts it. It must answer at the port in PORT.
    pub start: Option<String>,
    /// Instead of `start`: the folder with its finished pages.
    pub folder: Option<String>,
    /// What it uses of the person's: `claude`, their sign-in to Claude Code.
    #[serde(default)]
    pub uses: Vec<String>,
}

impl How {
    pub fn read(text: &str) -> Result<How> {
        let how: How = serde_json::from_str(text)
            .map_err(|error| Error::Refused(format!("{FILE}: {error}")))?;
        if how.start.is_some() == how.folder.is_some() {
            return refused(format!("{FILE} needs either start or folder"));
        }
        if let Some(folder) = &how.folder
            && Path::new(folder).components().any(|part| {
                !matches!(
                    part,
                    std::path::Component::Normal(_) | std::path::Component::CurDir
                )
            })
        {
            return refused(format!("{FILE}: folder must be one in the repository"));
        }
        if let Some(what) = how.uses.iter().find(|what| *what != CLAUDE) {
            return refused(format!("{FILE}: there is no {what} to use, only {CLAUDE}"));
        }
        Ok(how)
    }

    /// What a version says about it, or what is plain from its files.
    /// What whoever submits this should hear about it, if it cannot be opened as it is.
    pub fn missing(data: &Path, repository: i64, commit: &str) -> String {
        match How::of(data, repository, commit) {
            Ok(Some(_)) => String::new(),
            Err(error) => format!(" But the person cannot open it: {error}."),
            // Add-ons are installed instead.
            Ok(None) if crate::git::read(data, repository, commit, "evoker.json").is_ok() => {
                String::new()
            }
            Ok(None) => format!(
                " Nothing in it says how it starts. If it is something the person opens, such as an app or \
                 a page, they cannot yet: write {FILE} as the guide with about: app says, and submit again. \
                 If it is not, leave it."
            ),
        }
    }

    pub fn of(data: &Path, repository: i64, commit: &str) -> Result<Option<How>> {
        let files = crate::git::list(data, repository, commit, "")?;
        let has = |name: &str| files.iter().any(|file| file == name);
        let read = |name: &str| crate::git::read(data, repository, commit, name);
        if has(FILE) {
            return How::read(&read(FILE)?).map(Some);
        }
        if has("package.json") {
            let package: Value = serde_json::from_str(&read("package.json")?).unwrap_or_default();
            let script = |name: &str| package["scripts"][name].is_string();
            if script("start") {
                let needs = ["dependencies", "devDependencies"]
                    .iter()
                    .any(|name| package[name].as_object().is_some_and(|all| !all.is_empty()));
                let mut first = Vec::new();
                if has("package-lock.json") {
                    first.push("npm ci");
                } else if needs {
                    first.push("npm install");
                }
                if script("build") {
                    first.push("npm run build");
                }
                return Ok(Some(How {
                    prepare: (!first.is_empty()).then(|| first.join(" && ")),
                    start: Some("npm start".into()),
                    ..How::default()
                }));
            }
        }
        Ok(has("index.html").then(|| How {
            folder: Some(".".into()),
            ..How::default()
        }))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    /// What it does right now.
    Preparing(&'static str),
    Up,
    Broke(String),
    /// Nobody looked any more.
    Over,
}

pub struct App {
    pub key: Key,
    pub commit: String,
    /// When that version was made, in seconds.
    made: i64,
    pub how: How,
    /// Where the app itself listens, on this computer only.
    pub port: u16,
    /// Where a person reaches it. None for one that an agent looks at.
    pub door: Option<u16>,
    /// Another app was at that door before, whose things a browser may still keep.
    pub cleared: AtomicBool,
    allowed: bool,
    folder: PathBuf,
    log: PathBuf,
    state: Mutex<State>,
    seen: Mutex<Instant>,
    /// How many answers of it are under way.
    pub busy: AtomicUsize,
    stop: AtomicBool,
    /// Its thread has ended, and nothing of it runs.
    ended: AtomicBool,
    serves: Mutex<Option<tokio::task::AbortHandle>>,
}

fn hold<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

impl App {
    pub fn state(&self) -> State {
        hold(&self.state).clone()
    }

    pub fn serve(&self, by: tokio::task::AbortHandle) {
        *hold(&self.serves) = Some(by);
    }

    fn is(&self, state: State) {
        *hold(&self.state) = state;
    }

    pub fn seen(&self) {
        *hold(&self.seen) = Instant::now();
    }

    /// Where its finished pages are, for one that is only pages.
    pub fn pages(&self) -> Option<PathBuf> {
        self.how
            .folder
            .as_ref()
            .map(|folder| self.folder.join(folder))
    }

    /// Its own cookies carry this in front, as a browser has one jar for all ports of a computer.
    pub fn mark(&self) -> String {
        format!("app{}.", name(self.key))
    }

    /// The end of what it said.
    pub fn said(&self) -> String {
        let read = || -> std::io::Result<String> {
            let mut file = std::fs::File::open(&self.log)?;
            let long = file.metadata()?.len();
            file.seek(SeekFrom::End(-LOG_SHOWN.min(long.cast_signed())))?;
            let mut end = Vec::new();
            file.read_to_end(&mut end)?;
            Ok(plain(&String::from_utf8_lossy(&end)))
        };
        read().unwrap_or_default()
    }

    fn is_open(&self) -> bool {
        !self.ended.load(Ordering::Relaxed)
            && matches!(self.state(), State::Preparing(_) | State::Up)
    }
}

/// Without the colours of a terminal.
fn plain(text: &str) -> String {
    let mut out = String::new();
    let mut all = text.chars().peekable();
    while let Some(one) = all.next() {
        if one != '\u{1b}' {
            out.extend((one == '\n' || one == '\t' || !one.is_control()).then_some(one));
            continue;
        }
        if all.next_if_eq(&'[').is_some() {
            for next in all.by_ref() {
                if next.is_ascii_alphabetic() {
                    break;
                }
            }
        }
    }
    out.trim().to_owned()
}

/// All that run.
#[derive(Default)]
pub struct Apps {
    all: Mutex<HashMap<Key, Arc<App>>>,
    /// Where Evoker itself listens, and so their doors too.
    pub at: OnceLock<IpAddr>,
}

impl Apps {
    pub fn get(&self, key: Key) -> Option<Arc<App>> {
        hold(&self.all).get(&key).cloned()
    }

    pub fn address(&self) -> IpAddr {
        self.at.get().copied().unwrap_or(Ipv4Addr::LOCALHOST.into())
    }

    fn end(&self, app: &App) {
        app.stop.store(true, Ordering::Relaxed);
        let until = Instant::now() + Duration::from_secs(10);
        while !app.ended.load(Ordering::Relaxed) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    pub fn close(&self, key: Key) {
        if let Some(app) = self.get(key) {
            self.end(&app);
        }
    }

    pub fn stop(&self) {
        let all: Vec<Arc<App>> = hold(&self.all).values().cloned().collect();
        for app in &all {
            app.stop.store(true, Ordering::Relaxed);
        }
        for app in &all {
            self.end(app);
        }
    }
}

fn place(data: &Path, (repository, which): Key) -> PathBuf {
    data.join("apps")
        .join(repository.to_string())
        .join(match which {
            Which::Mine => "mine".into(),
            Which::Change(work) => format!("change-{work}"),
            Which::Agent(work) => format!("agent-{work}"),
        })
}

/// The version this is about now.
pub fn version(host: &Host, (repository, which): Key) -> Result<String> {
    let work = match which {
        Which::Mine => None,
        Which::Change(work) => Some(work),
        Which::Agent(work) => host.api.store().looks_at(work)?,
    };
    if let Some(work) = work {
        let change = host.api.store().change(work)?;
        if change.repository != repository {
            return refused("that change is in another repository");
        }
        let line = change.line.filter(|_| change.open);
        let tip = line.and_then(|line| {
            crate::git::tip(&host.data, repository, &format!("refs/heads/{line}"))
        });
        return tip
            .ok_or_else(|| Error::Refused("that change is not there to try any more".into()));
    }
    crate::git::tip(&host.data, repository, crate::git::MAIN)
        .ok_or_else(|| Error::Refused("nothing was built there yet".into()))
}

fn allowed(repository: i64) -> String {
    format!("app.{repository}.{CLAUDE}")
}

/// Whether the person lets it use their sign-in. None: it did not ask, or they did not say.
pub fn may(host: &Host, repository: i64) -> Result<Option<bool>> {
    let kept = host.api.store().setting(&allowed(repository))?;
    Ok(kept.map(|kept| kept == "1"))
}

/// What they said for each repository whose app asked.
pub fn said(store: &crate::store::Store) -> Result<Value> {
    let mut all = serde_json::Map::new();
    for (name, value) in store.settings_like(&format!("app.%.{CLAUDE}"))? {
        let repository = name.split('.').nth(1).unwrap_or_default();
        all.insert(repository.into(), (value == "1").into());
    }
    Ok(all.into())
}

pub fn let_use(host: &Host, by: &crate::caller::Caller, repository: i64, may: bool) -> Result<()> {
    host.api
        .store()
        .set(by, &allowed(repository), if may { "1" } else { "0" })
}

/// Starts it, unless this version runs already. None when nobody knows how.
pub fn open(host: &Arc<Host>, key: Key) -> Result<Option<Arc<App>>> {
    let Some(_busy) = host.busy() else {
        return refused("Evoker is going back to a backup");
    };
    if key.1 == Which::Mine {
        crate::landing::ready(host, key.0)?;
    }
    let commit = version(host, key)?;
    let Some(how) = How::of(&host.data, key.0, &commit)? else {
        return Ok(None);
    };
    let allowed = how.uses.iter().any(|what| what == CLAUDE) && may(host, key.0)? == Some(true);
    let mut all = hold(&host.apps.all);
    if let Some(app) = all.get(&key) {
        if app.commit == commit && app.allowed == allowed && app.is_open() {
            app.seen();
            return Ok(Some(app.clone()));
        }
        host.apps.end(app);
        all.remove(&key);
    }
    let (door, cleared) = match key.1 {
        Which::Agent(_) => (None, true),
        _ => {
            let (door, same) = door(host, key, &all)?;
            (Some(door), same)
        }
    };
    let port = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?
        .local_addr()?
        .port();
    let at = place(&host.data, key);
    let app = Arc::new(App {
        key,
        made: crate::git::made(&host.data, key.0, &commit)?,
        commit,
        how,
        port,
        door,
        cleared: AtomicBool::new(cleared),
        allowed,
        folder: at.join("folder"),
        log: at.join("log"),
        state: Mutex::new(State::Preparing("Getting its files")),
        seen: Mutex::new(Instant::now()),
        busy: AtomicUsize::new(0),
        stop: AtomicBool::new(false),
        ended: AtomicBool::new(false),
        serves: Mutex::default(),
    });
    if let Some(door) = door {
        crate::door::open(host, &app, door)?;
    }
    all.insert(key, app.clone());
    drop(all);
    std::thread::spawn({
        let (host, app) = (host.clone(), app.clone());
        // What runs in the sandbox ends with this thread, so it stays as long as the app does.
        move || {
            let over = match run(&host, &app) {
                Ok(()) => State::Over,
                Err(_) if app.stop.load(Ordering::Relaxed) => State::Over,
                Err(error) => State::Broke(error.to_string()),
            };
            app.is(over);
            if let Some(serves) = hold(&app.serves).take() {
                serves.abort();
            }
            app.ended.store(true, Ordering::Relaxed);
        }
    });
    Ok(Some(app))
}

/// The port for a person. An app keeps the one it had, as a browser keeps what an app stores by it. Says
/// whether it is the one that was there last.
fn door(host: &Host, key: Key, all: &HashMap<Key, Arc<App>>) -> Result<(u16, bool)> {
    let mut store = host.api.store();
    let first = store.number("app.port")?.unwrap_or(7780);
    let first = u16::try_from(first).unwrap_or(7780);
    let mut free = Vec::new();
    for port in (first..).take(DOORS.into()) {
        if all
            .values()
            .any(|app| app.door == Some(port) && !app.ended.load(Ordering::Relaxed))
        {
            continue;
        }
        let had = store.setting(&format!("app.door.{port}"))?;
        if had.as_deref() == Some(&name(key)) {
            return Ok((port, true));
        }
        free.push((had.is_some(), port));
    }
    // One that nothing had yet comes first.
    free.sort_unstable();
    let at = host.apps.address();
    for (_, port) in free {
        if TcpListener::bind((at, port)).is_ok() {
            store.keep(&format!("app.door.{port}"), &name(key))?;
            return Ok((port, false));
        }
    }
    refused(format!(
        "{DOORS} are open already, or something else is at their ports: close one first"
    ))
}

struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        crate::sandbox::end(&mut self.0);
    }
}

fn run(host: &Arc<Host>, app: &App) -> Result<()> {
    let at = place(&host.data, app.key);
    crate::private::create_dir_all(&at)?;
    if app.key.1 != Which::Mine && !app.folder.exists() {
        let mine = place(&host.data, (app.key.0, Which::Mine));
        if mine.join("folder").exists() {
            app.is(State::Preparing("Copying your data for it"));
            let new = at.join("copy");
            let _ = std::fs::remove_dir_all(&new);
            copy(&mine.join("folder"), &new)?;
            for name in ["index", "prepared"] {
                let _ = std::fs::copy(mine.join(name), at.join(name));
            }
            std::fs::rename(new, &app.folder)?;
        }
    }
    app.is(State::Preparing("Getting its files"));
    crate::git::lay_out(
        &host.data,
        app.key.0,
        &app.commit,
        &app.folder,
        &at.join("index"),
    )?;
    crate::private::write(&app.log, "")?;
    let runs = match app.allowed {
        true => {
            let store = host.api.store();
            let connector = store.connector(store.connector_of(Runtime::Claude)?)?;
            Some(Runs {
                connector,
                files: Vec::new(),
            })
        }
        false => None,
    };
    let sandbox = Sandbox {
        runs,
        app: true,
        program: host.data.join("bin").join("evoker"),
        workspace: app.folder.clone(),
        mail: None,
        repository: None,
        state: at.join("state"),
        ours: host.data.join("run").join(format!("app-{}", name(app.key))),
    };
    // It has nothing to ask of Evoker. This only keeps its sign-in the same, where it has one.
    let _serving = sandbox.serve(drop)?;
    let begin = |what: &str| -> Result<Running> {
        let mut command = Command::new("/bin/sh");
        command
            .args(["-c", what])
            .env("PORT", app.port.to_string())
            .env("HOST", "127.0.0.1")
            .env("BROWSER", "none");
        let log = crate::private::append(&app.log)?;
        let child = sandbox
            .wrap(&command)?
            .stdin(Stdio::null())
            .stdout(log.try_clone()?)
            .stderr(log)
            .spawn()?;
        Ok(Running(child))
    };
    let over = || app.stop.load(Ordering::Relaxed) || host.is_resting();
    let prepared = at.join("prepared");
    if let Some(prepare) = &app.how.prepare
        && std::fs::read_to_string(&prepared).ok().as_ref() != Some(&app.commit)
    {
        app.is(State::Preparing(
            "Getting what it needs. The first time takes longest",
        ));
        let mut child = begin(prepare)?;
        let until = Instant::now() + PREPARE_TIME;
        let done = loop {
            if let Some(done) = child.0.try_wait()? {
                break done;
            }
            if over() {
                return Ok(());
            }
            if Instant::now() > until {
                return refused(format!("`{prepare}` did not end"));
            }
            std::thread::sleep(LOOK_EVERY);
        };
        if !done.success() {
            return refused(format!("`{prepare}` failed"));
        }
        crate::private::write(&prepared, &app.commit)?;
    }
    let mut child = None;
    if let Some(start) = &app.how.start {
        app.is(State::Preparing("Starting it"));
        let mut one = begin(start)?;
        let until = Instant::now() + START_TIME;
        while TcpStream::connect((Ipv4Addr::LOCALHOST, app.port)).is_err() {
            if one.0.try_wait()?.is_some() {
                return refused(format!("`{start}` ended by itself"));
            }
            if over() {
                return Ok(());
            }
            if Instant::now() > until {
                return refused(format!(
                    "`{start}` runs, but nothing answers at the port it was given in PORT"
                ));
            }
            std::thread::sleep(LOOK_EVERY);
        }
        child = Some((start, one));
    } else if app.pages().is_none_or(|pages| !pages.is_dir()) {
        return refused("its folder of pages is not there");
    }
    app.seen();
    app.is(State::Up);
    while !over() {
        if let Some((start, one)) = &mut child
            && one.0.try_wait()?.is_some()
        {
            return refused(format!("`{start}` ended by itself"));
        }
        let minutes = host.api.store().number("app.minutes")?.unwrap_or(10);
        let rests = Duration::from_secs(minutes.unsigned_abs() * 60);
        if app.busy.load(Ordering::Relaxed) == 0 && hold(&app.seen).elapsed() > rests {
            break;
        }
        if std::fs::metadata(&app.log).is_ok_and(|log| log.len() > MAX_LOG) {
            std::fs::OpenOptions::new()
                .write(true)
                .open(&app.log)?
                .set_len(0)?;
        }
        std::thread::sleep(LOOK_EVERY);
    }
    Ok(())
}

/// Copies what an app left, which may change meanwhile. It follows no link.
fn copy(from: &Path, to: &Path) -> Result<()> {
    crate::private::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let to = to.join(entry.file_name());
        let kind = entry.file_type()?;
        let done = if kind.is_dir() {
            copy(&entry.path(), &to)
        } else if kind.is_symlink() {
            std::fs::read_link(entry.path())
                .and_then(|leads| std::os::unix::fs::symlink(leads, &to))
                .map_err(Error::from)
        } else if kind.is_file() {
            std::fs::copy(entry.path(), &to)
                .map(drop)
                .map_err(Error::from)
        } else {
            Ok(())
        };
        // What went away since is not missed.
        if let Err(error) = done
            && entry.path().symlink_metadata().is_ok()
        {
            return Err(error);
        }
    }
    Ok(())
}

/// Takes away the copies of changes that are in, or were given up.
pub fn tidy(host: &Host) -> Result<()> {
    let Ok(all) = std::fs::read_dir(host.data.join("apps")) else {
        return Ok(());
    };
    for repository in all.flatten() {
        let Some(id) = repository
            .file_name()
            .to_str()
            .and_then(|id| id.parse().ok())
        else {
            continue;
        };
        for one in std::fs::read_dir(repository.path())?.flatten() {
            let called = one.file_name().to_string_lossy().into_owned();
            let which = match called.split_once('-') {
                Some(("change", work)) => work.parse().ok().map(Which::Change),
                Some(("agent", work)) => work.parse().ok().map(Which::Agent),
                _ => None,
            };
            let Some(which @ (Which::Change(work) | Which::Agent(work))) = which else {
                continue;
            };
            let open = host.api.store().change(work).is_ok_and(|work| work.open);
            if !open {
                host.apps.close((id, which));
                hold(&host.apps.all).remove(&(id, which));
                std::fs::remove_dir_all(one.path())?;
            }
        }
    }
    Ok(())
}

/// How it stands, for the page that shows it.
pub fn about(host: &Host, key: Key) -> Result<Value> {
    let commit = version(host, key);
    let app = host.apps.get(key);
    if let Some(app) = &app {
        app.seen();
    }
    let known = match &commit {
        Ok(commit) => How::of(&host.data, key.0, commit),
        Err(_) => Ok(None),
    };
    let (state, words) = match (app.as_ref().map(|app| app.state()), &commit, &known) {
        (Some(State::Preparing(what)), ..) => ("preparing", Some(what.to_owned())),
        (Some(State::Up), ..) => ("up", None),
        (_, Err(error), _) | (_, _, Err(error)) => ("gone", Some(error.to_string())),
        (_, _, Ok(None)) => ("unknown", None),
        (Some(State::Broke(why)), ..) => ("broke", Some(why)),
        (Some(State::Over) | None, ..) => ("closed", None),
    };
    let work = match key.1 {
        Which::Mine => None,
        Which::Change(work) | Which::Agent(work) => {
            let change = host.api.store().change(work)?;
            Some(
                json!({ "title": change.title, "open": change.open, "held": change.held, "waits": change.waits }),
            )
        }
    };
    Ok(json!({
        "state": state,
        "words": words,
        "said": app.as_ref().filter(|_| state == "broke").map(|app| app.said()),
        "door": app.as_ref().filter(|_| state == "up").and_then(|app| app.door),
        "commit": app.as_ref().map(|app| &app.commit),
        "made": app.as_ref().map(|app| app.made),
        "newer": app.as_ref().is_some_and(|app| commit.as_ref().is_ok_and(|now| *now != app.commit)),
        "name": host.api.store().repository_name(key.0)?.0,
        "work": work,
        "wants": known.ok().flatten().is_some_and(|how| how.uses.iter().any(|what| what == CLAUDE)),
        "may": may(host, key.0)?,
    }))
}

/// Starts it for an agent, waits, and says where it is.
pub fn for_agent(host: &Arc<Host>, repository: i64, work: i64) -> Result<String> {
    let key = (repository, Which::Agent(work));
    let Some(app) = open(host, key)? else {
        return refused(format!(
            "nothing in the repository says how it starts. The guide with about: app says how to write {FILE}"
        ));
    };
    loop {
        match app.state() {
            State::Preparing(_) => {
                app.seen();
                std::thread::sleep(LOOK_EVERY);
            }
            State::Up => break,
            State::Over => return refused("it was stopped"),
            State::Broke(why) => {
                return refused(format!(
                    "it did not start: {why}\n\nIt said last:\n{}",
                    app.said()
                ));
            }
        }
    }
    if app.pages().is_some() {
        return Ok(format!(
            "It is only pages: open them in {}",
            app.how.folder.as_deref().unwrap_or(".")
        ));
    }
    Ok(format!(
        "It runs at http://127.0.0.1:{}, with a copy of the person's data. What you do there stays with you. It ends by itself.",
        app.port
    ))
}

/// What an agent is asked that finds out how something starts.
pub fn find_out() -> String {
    format!(
        "The person wants to open what is in this repository with one press. Find out how it starts, and write \
         that into the file {FILE} at its top: read the tool guide with about: app first. Then try it with the \
         commands you wrote, with PORT set to a free port, and see that it answers there. If the app cannot be \
         given a port, change it as little as that takes. Change nothing else, commit, and submit. If this is \
         nothing that can be opened, such as a library, change nothing and say so."
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_says_how_it_starts_is_checked() {
        let how = How::read(r#"{ "start": "npm start", "uses": ["claude"] }"#).unwrap();
        assert_eq!(how.start.as_deref(), Some("npm start"));
        for wrong in [
            "{}",
            r#"{ "start": "a", "folder": "b" }"#,
            r#"{ "folder": "../elsewhere" }"#,
            r#"{ "folder": "/etc" }"#,
            r#"{ "start": "a", "uses": ["ssh"] }"#,
            r#"{ "start": "a", "port": 3000 }"#,
        ] {
            assert!(How::read(wrong).is_err(), "{wrong}");
        }
    }

    #[test]
    fn what_a_program_said_is_plain() {
        assert_eq!(plain("\u{1b}[31mred\u{1b}[0m\r\nnext\u{7}"), "red\nnext");
    }

    #[test]
    fn a_copy_follows_no_link() {
        let folder = tempfile::tempdir().unwrap();
        let (from, to) = (folder.path().join("a"), folder.path().join("b"));
        std::fs::create_dir_all(from.join("in")).unwrap();
        std::fs::write(from.join("in/file"), "x").unwrap();
        std::os::unix::fs::symlink("/etc", from.join("link")).unwrap();
        copy(&from, &to).unwrap();
        assert_eq!(std::fs::read_to_string(to.join("in/file")).unwrap(), "x");
        assert!(to.join("link").symlink_metadata().unwrap().is_symlink());
    }
}
