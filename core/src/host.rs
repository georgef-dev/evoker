//! Runs add-ons: offers and installs them, wakes their programs, and lets the lead use what they
//! can do. A program runs in a sandbox without a network, one run at a time, and ends when it has
//! done what it was woken for.

use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::add_on::Manifest;
use crate::api::Api;
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};
use crate::outside::Fetch;
use crate::sandbox::Sandbox;
use crate::store::Installed;

pub(crate) const MANIFEST: &str = "evoker.json";
const RUN_TIME: Duration = Duration::from_secs(120);
const MAX_SAID: u64 = 200_000;

pub struct Host {
    pub api: Arc<Api>,
    pub data: PathBuf,
    /// The folder of the one add-on that is only being tried, in the sandbox of whoever tries it.
    trying: Option<PathBuf>,
    /// Where one is tried, a command that plays the internet.
    pub pretend_web: Option<String>,
    /// The add-ons whose programs were woken and have not ended.
    awake: Mutex<HashSet<String>>,
    /// The formal models agents had checked, until they know what came out.
    pub sought: crate::checking::Sought,
    /// One run at a time for each add-on.
    turns: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    /// Nothing begins, and what runs ends, while a person goes back to a backup.
    resting: AtomicBool,
    /// How many turns of agents run.
    pub running: AtomicUsize,
    /// Held while something changes a repository from outside an agent's folder.
    /// Some share one.
    repositories: [Mutex<()>; 16],
    /// Why the last backup was not made.
    pub no_backup: Mutex<Option<String>>,
    /// The folders of agents that were cleared.
    pub cleared: crate::disk::Cleared,
    /// Held while a newer version is put in the place of this one.
    pub(crate) updating: Mutex<()>,
    /// Told when Evoker is to begin again, as that newer version.
    pub again: tokio::sync::Notify,
    /// Which devices have a page of Evoker in front of a person, and since when that is known.
    pub(crate) there: Mutex<HashMap<String, Instant>>,
    /// What Evoker built and runs, for somebody to look at.
    pub apps: crate::apps::Apps,
}

/// Something that must end before a person goes back to a backup.
pub struct Busy<'a>(&'a Host);

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.running.fetch_sub(1, Ordering::Relaxed);
    }
}

/// While it lives, nothing runs.
pub struct Rest<'a>(&'a Host);

impl Drop for Rest<'_> {
    fn drop(&mut self) {
        self.0.resting.store(false, Ordering::Relaxed);
    }
}

impl Host {
    pub fn new(api: Arc<Api>, data: &Path, trying: Option<PathBuf>) -> Result<Host> {
        let data = std::path::absolute(data)?;
        crate::sandbox::keep_program(&data.join("bin").join("evoker"))?;
        Ok(Host {
            api,
            data,
            trying,
            pretend_web: None,
            awake: Mutex::default(),
            sought: Mutex::default(),
            turns: Mutex::default(),
            resting: AtomicBool::new(false),
            running: AtomicUsize::new(0),
            repositories: Default::default(),
            no_backup: Mutex::default(),
            cleared: Mutex::default(),
            updating: Mutex::default(),
            again: tokio::sync::Notify::new(),
            there: Mutex::default(),
            apps: crate::apps::Apps::default(),
        })
    }

    /// Whether this is only to try one add-on.
    pub fn is_trying(&self) -> bool {
        self.trying.is_some()
    }

    pub fn is_resting(&self) -> bool {
        self.resting.load(Ordering::Relaxed)
    }

    /// While it lives, nobody else changes this repository.
    pub fn repository(&self, id: i64) -> std::sync::MutexGuard<'_, ()> {
        let place = usize::try_from(id).unwrap_or_default() % self.repositories.len();
        self.repositories[place]
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// None while a person goes back to a backup.
    pub fn busy(&self) -> Option<Busy<'_>> {
        self.running.fetch_add(1, Ordering::Relaxed);
        let busy = Busy(self);
        (!self.is_resting()).then_some(busy)
    }

    /// Lets everything that runs end, and nothing begin.
    pub fn rest(&self) -> Result<Rest<'_>> {
        if self.resting.swap(true, Ordering::Relaxed) {
            return refused("it is already going back to a backup");
        }
        let rest = Rest(self);
        let until = Instant::now() + Duration::from_secs(40);
        while self.running.load(Ordering::Relaxed) > 0 || !self.awake().is_empty() {
            if Instant::now() > until {
                return refused("something still runs: try again in a minute");
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        Ok(rest)
    }

    pub fn folder(&self, add_on: &Installed) -> PathBuf {
        if let Some(folder) = &self.trying {
            return folder.clone();
        }
        self.data
            .join("add-ons")
            .join(&add_on.manifest.name)
            .join(&add_on.version)
    }

    /// Checks the newest version of a repository as an add-on, and asks the person about it.
    pub fn offer(&self, work: Option<i64>, repository: i64, line: Option<&str>) -> Result<String> {
        self.ask(work, repository, line, None)
    }

    pub(crate) fn ask(
        &self,
        work: Option<i64>,
        repository: i64,
        line: Option<&str>,
        from: Option<&str>,
    ) -> Result<String> {
        let commit = line
            .and_then(|line| crate::git::tip(&self.data, repository, line))
            .map_or_else(|| crate::git::newest(&self.data, repository), Ok)?;
        let manifest = self.read(repository, &commit)?;
        let mut text = format!("Install the add-on **{}**?", title(&manifest));
        if let Some(from) = from {
            // Before anything others wrote, so that it is seen.
            text += &format!("\n\n{from}\n\n");
        }
        if manifest.wants.is_empty() {
            text += " It asks for nothing beyond its own things.";
        } else {
            text += " It wants to:\n";
            for want in &manifest.wants {
                text += &format!("\n- {} {}", in_words(want), quoted(&want.why));
            }
        }
        self.api.store().offer(work, &text, repository, &commit)?;
        Ok("Offered. The person decides, and Evoker installs it: your part is done.".into())
    }

    /// Offers what is in a folder on this computer: its own repository gets a new version of it.
    pub fn offer_folder(&self, folder: &Path) -> Result<String> {
        let (_, id) = self.take_folder(folder, None)?;
        self.offer(None, id, None)
    }

    /// Reads the add-on in a folder and keeps it as the newest version in its own repository.
    pub(crate) fn take_folder(
        &self,
        folder: &Path,
        from: Option<&crate::get::From>,
    ) -> Result<(Manifest, i64)> {
        let text = std::fs::read_to_string(folder.join(MANIFEST))
            .map_err(|_| Error::Missing(format!("{MANIFEST} in {}", folder.display())))?;
        let manifest = self.check(&text, |file| folder.join(file).is_file())?;
        if let Some(from) = from {
            self.may_take(&manifest.name, from)?;
        }
        let person = Caller::Person(0);
        let known = self
            .api
            .store()
            .repository_inside(crate::store::ADD_ONS, &manifest.name)?;
        let there = self.api.store().add_on(&manifest.name)?;
        let id = match (known, there) {
            (_, Some(there)) => there.repository,
            (Some(id), None) => {
                // One of the person's own may be called the same.
                let its = crate::git::read(&self.data, id, crate::git::MAIN, MANIFEST)
                    .and_then(|text| Manifest::read(&text));
                if its.is_ok_and(|its| its.name == manifest.name) {
                    id
                } else {
                    return refused(format!(
                        "there is a repository called {} already, which is something else",
                        manifest.name
                    ));
                }
            }
            (None, None) => {
                let about = format!("The add-on {}", title(&manifest));
                self.api.store().add_repository(
                    &person,
                    crate::store::ADD_ONS,
                    &manifest.name,
                    &about,
                )?
            }
        };
        let _alone = self.repository(id);
        crate::git::ensure(&self.data, id)?;
        crate::git::put(
            &self.data,
            id,
            folder,
            &format!("{} {}", title(&manifest), manifest.version),
        )?;
        Ok((manifest, id))
    }

    fn on(&self) -> Result<Vec<Manifest>> {
        let mut all = self.api.store().add_ons()?;
        all.retain(|add_on| add_on.on);
        Ok(all.into_iter().map(|add_on| add_on.manifest).collect())
    }

    pub fn switch(&self, by: &Caller, name: &str, on: bool) -> Result<()> {
        let mut all = self.on()?;
        all.retain(|one| one.name != name);
        if on && let Some(add_on) = self.api.store().add_on(name)? {
            all.push(add_on.manifest);
        }
        self.api.check(&all)?;
        if on {
            self.back_up_first()?;
        }
        self.api.store().switch(by, name, on)?;
        self.api.reload()
    }

    pub fn uninstall(&self, by: &Caller, name: &str, with_things: bool) -> Result<()> {
        let mut all = self.on()?;
        all.retain(|one| one.name != name);
        self.api.check(&all)?;
        self.api.store().uninstall(by, name, with_things)?;
        self.api.reload()
    }

    fn read(&self, repository: i64, commit: &str) -> Result<Manifest> {
        let text = crate::git::read(&self.data, repository, commit, MANIFEST)?;
        let manifest = self.check(&text, |file| {
            crate::git::read(&self.data, repository, commit, file).is_ok()
        })?;
        let old = self.api.store().add_on(&manifest.name)?;
        if let Some(old) = old {
            if old.repository != repository {
                return refused(format!("another add-on is called {}", manifest.name));
            }
            manifest.check_follows(&old.manifest)?;
        }
        Ok(manifest)
    }

    /// Reads what an add-on says of itself. Its files are there, and it fits with the others.
    pub fn check(&self, text: &str, there: impl Fn(&str) -> bool) -> Result<Manifest> {
        let manifest = Manifest::read(text)?;
        let cards = manifest.cards.iter().map(|card| &card.page);
        for file in cards.chain(manifest.pages.iter().map(|page| &page.page)) {
            if !there(file) {
                return Err(Error::Missing(format!(
                    "file {file}, which evoker.json names"
                )));
            }
        }
        let mut all = self.on()?;
        all.retain(|one| one.name != manifest.name);
        all.push(manifest.clone());
        self.api.check(&all)?;
        Ok(manifest)
    }

    /// Installs the version a person said yes to.
    pub fn install(&self, by: &Caller, repository: i64, commit: &str) -> Result<()> {
        let manifest = self.read(repository, commit)?;
        let text = crate::git::read(&self.data, repository, commit, MANIFEST)?;
        self.unpack(&manifest.name, repository, commit)?;
        self.back_up_first()?;
        self.api.store().install(by, &text, repository, commit)?;
        self.api.reload()
    }

    /// An add-on that is let in may change much, so how it was before is kept, if the person wants.
    fn back_up_first(&self) -> Result<()> {
        if self.api.store().number("backup.addOns")? != Some(0) {
            crate::backup::make(&self.data, crate::backup::Why::AddOn)?;
        }
        Ok(())
    }

    fn unpack(&self, name: &str, repository: i64, commit: &str) -> Result<()> {
        let to = self.data.join("add-ons").join(name).join(commit);
        if to.exists() {
            return Ok(());
        }
        crate::git::unpack(&self.data, repository, commit, &to)
    }

    /// Puts the files of all that is installed where they belong, if they are not there.
    pub fn unpack_add_ons(&self) -> Result<()> {
        let all = self.api.store().add_ons()?;
        for one in all {
            self.unpack(&one.manifest.name, one.repository, &one.version)?;
        }
        Ok(())
    }

    /// Wakes the programs that have something to hear. One that is awake is told when it has ended.
    pub fn look(self: &Arc<Self>) -> Result<()> {
        let add_ons = self.api.store().add_ons()?;
        for add_on in add_ons.into_iter().filter(|add_on| add_on.on) {
            let Some(program) = &add_on.manifest.program else {
                continue;
            };
            let name = add_on.manifest.name.clone();
            if self.awake().contains(&name) {
                continue;
            }
            let caller = add_on.caller(true)?;
            let (events, timers) = {
                let store = self.api.store();
                (store.events_after(add_on.seen)?, store.due_timers(&name)?)
            };
            let seen = events.last().map_or(add_on.seen, |event| event.id);
            let mut wake: Vec<Value> = events
                .iter()
                .filter(|event| program.wakes_on.contains(&event.what))
                // Its own changes are no news to it.
                .filter(|event| event.by != caller.mark() && self.api.may_see(&caller, event))
                .map(|event| json!({ "what": event.what, "type": event.of, "id": event.thing.to_string(), "at": event.at }))
                .collect();
            wake.extend(
                timers
                    .iter()
                    .map(|(name, at)| json!({ "what": "time", "name": name, "at": at })),
            );
            if wake.is_empty() {
                if seen > add_on.seen {
                    self.api.store().skip_events(&name, seen)?;
                }
                continue;
            }
            let host = self.clone();
            self.awake().insert(name.clone());
            std::thread::spawn(move || {
                let turn = host.turn(&name);
                let broke = {
                    let _one = turn.lock().unwrap_or_else(PoisonError::into_inner);
                    host.run(&add_on, &json!({ "wake": wake })).err()
                };
                if let Some(why) = &broke {
                    eprintln!("evoker: the add-on {name}: {why}");
                }
                let why = broke.map(|why| why.to_string());
                if let Err(error) = host.api.store().told(&name, seen, &timers, why.as_deref()) {
                    eprintln!("evoker: the add-on {name}: {error}");
                }
                host.awake().remove(&name);
            });
        }
        Ok(())
    }

    /// Uses an ability for an agent, and gives what the program answers.
    pub fn use_ability(
        &self,
        work: Option<i64>,
        thread: Option<i64>,
        tool: &str,
        input: &Value,
    ) -> Result<Used> {
        let add_ons = self.api.store().abilities_for(work, thread)?;
        let found = tool.split_once('_').and_then(|(add_on, ability)| {
            add_ons.into_iter().find(|one| {
                one.manifest.name == add_on
                    && one.manifest.abilities.iter().any(|one| one.name == ability)
            })
        });
        let Some(add_on) = found else {
            return refused(format!("there is no tool {tool}"));
        };
        let turn = self.turn(&add_on.manifest.name);
        let _one = turn.lock().unwrap_or_else(PoisonError::into_inner);
        let ability = tool.split_once('_').map_or(tool, |(_, ability)| ability);
        let work = work.map(|work| work.to_string());
        let thread = thread
            .map(|id| {
                self.api.store().thread(id).map(|(_, of, about)| {
                json!({ "id": id.to_string(), "about": { "type": of, "id": about.to_string() } })
            })
            })
            .transpose()?;
        let said = self.run(
            &add_on,
            &json!({ "ability": ability, "input": input, "work": work, "thread": thread }),
        )?;
        let mut used: Used = serde_json::from_str(&said).unwrap_or(Used {
            say: said,
            did: None,
            open: None,
        });
        // Never anywhere else than to its own pages.
        used.open = used
            .open
            .filter(|page| page.starts_with('/'))
            .map(|page| format!("/add-on/{}{page}", add_on.manifest.name));
        Ok(used)
    }

    /// The abilities an agent has, as MCP tools.
    pub fn tools(&self, work: Option<i64>, thread: Option<i64>) -> Result<Vec<Value>> {
        let mut tools = Vec::new();
        for add_on in self.api.store().abilities_for(work, thread)? {
            for ability in &add_on.manifest.abilities {
                tools.push(json!({
                    "name": format!("{}_{}", add_on.manifest.name, ability.name),
                    "description": format!("{} (from the add-on {})", ability.does, title(&add_on.manifest)),
                    "inputSchema": ability.schema()?,
                }));
            }
        }
        Ok(tools)
    }

    fn awake(&self) -> std::sync::MutexGuard<'_, HashSet<String>> {
        self.awake.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn turn(&self, name: &str) -> Arc<Mutex<()>> {
        let mut turns = self.turns.lock().unwrap_or_else(PoisonError::into_inner);
        turns.entry(name.into()).or_default().clone()
    }

    fn run(&self, add_on: &Installed, told: &Value) -> Result<String> {
        let Some(program) = &add_on.manifest.program else {
            return refused("it has no program");
        };
        let folder = std::path::absolute(self.folder(add_on))?;
        let own = self.data.join("add-ons").join(&add_on.manifest.name);
        let sandbox = Sandbox {
            runs: None,
            app: false,
            program: self.data.join("bin").join("evoker"),
            workspace: folder.clone(),
            mail: None,
            repository: None,
            state: own.join("state"),
            ours: self
                .data
                .join("run")
                .join(format!("add-on-{}", add_on.manifest.name)),
        };
        let (api, caller) = (self.api.clone(), add_on.caller(true)?);
        let (sites, pretend) = (add_on.manifest.sites(), self.pretend_web.clone());
        let _serving = sandbox.serve(move |stream| {
            answer(&api, &caller, &sites, pretend.as_deref(), stream);
        })?;
        let mut command = Command::new(&program.run[0]);
        command.args(&program.run[1..]);
        let mut command = if self.trying.is_none() {
            sandbox.wrap(&command)?
        } else {
            // With `evoker` on its path, as the sandbox has it.
            let mut path = self.data.join("bin").into_os_string();
            path.push(":");
            path.push(std::env::var_os("PATH").unwrap_or_default());
            command.env("PATH", path);
            command
                .current_dir(&folder)
                .env(crate::sandbox::SOCKET, sandbox.ours.join("sock"));
            command
        };
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| Error::Refused(format!("its program did not start: {error}")))?;
        let mut stdin = child.stdin.take().expect("its input is piped");
        let told = told.to_string();
        std::thread::spawn(move || stdin.write_all(told.as_bytes()));
        let read = |from: Box<dyn Read + Send>| {
            std::thread::spawn(move || {
                let mut said = Vec::new();
                let _ = from.take(MAX_SAID).read_to_end(&mut said);
                String::from_utf8_lossy(&said).trim().to_owned()
            })
        };
        let said = read(Box::new(child.stdout.take().expect("its output is piped")));
        let wrong = read(Box::new(child.stderr.take().expect("its errors are piped")));
        let until = Instant::now() + RUN_TIME;
        let status = loop {
            if let Some(status) = child.try_wait()? {
                break Some(status);
            }
            if Instant::now() > until {
                crate::sandbox::end(&mut child);
                break None;
            }
            std::thread::sleep(Duration::from_millis(15));
        };
        let said = said.join().unwrap_or_default();
        let wrong = wrong.join().unwrap_or_default();
        match status {
            Some(status) if status.success() => Ok(said),
            Some(_) => {
                let from = wrong.char_indices().rev().nth(1500).map_or(0, |(at, _)| at);
                refused(format!("its program failed: {}", &wrong[from..]))
            }
            None => refused("its program took too long"),
        }
    }
}

pub(crate) fn title(manifest: &Manifest) -> String {
    let title = if manifest.title.is_empty() {
        &manifest.name
    } else {
        &manifest.title
    };
    title
        .chars()
        .filter(|c| !"*_[]()<>`\n".contains(*c))
        .take(60)
        .collect()
}

/// What an add-on says of itself, set apart from what Evoker says.
fn quoted(text: &str) -> String {
    let text: String = text
        .chars()
        .filter(|c| !"*_[]()<>`\n\"".contains(*c))
        .take(200)
        .collect();
    format!("(\"{text}\")")
}

/// What came of using an ability.
#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Used {
    /// What the agent is told.
    pub say: String,
    /// What the person sees under the answer in the chat, in a few words.
    #[serde(default)]
    pub did: Option<String>,
    /// The page of the add-on where they see it.
    #[serde(default)]
    pub open: Option<String>,
}

/// A permission as a person reads it.
pub fn in_words(want: &crate::add_on::Want) -> String {
    match want.permission.as_str() {
        "chat.read" => "read your chat".into(),
        "chat.speak" => "say things in the chat for you".into(),
        "threads" => "have a chat beside its pages, where its lead answers you".into(),
        "work.read" => "see all work agents do".into(),
        "work.start" if want.may.as_deref() == Some("CHANGE") => "have agents build things".into(),
        "work.start" => "have agents look into things".into(),
        "work.steer" => "stop work it did not start".into(),
        "repositories.read" => "see everything you have made".into(),
        "repositories.make" => {
            "make new private repositories on your GitHub, under your account or an organisation"
                .into()
        }
        "agents.read" => "see your agents".into(),
        "notify" => {
            "show you what goes on and what waits for you, and send you notifications".into()
        }
        "replace" => {
            "take the place of Evoker's own screens, once you choose that in Settings".into()
        }
        "network" if want.sites.iter().any(|site| site == "*") => {
            "reach any site on the internet, and send it what it knows".into()
        }
        "network" => format!("reach {}, and send it what it knows", want.sites.join(", ")),
        "rules.set" => "set limits for the work it starts".into(),
        "checks.set" => "show you the switch that puts formal checks off, for everything".into(),
        other => format!(
            "read what the add-on {} stores",
            other.trim_end_matches(".read")
        ),
    }
}

/// Answers a request to the API from a program in its sandbox.
fn answer(
    api: &Api,
    caller: &Caller,
    sites: &[String],
    pretend: Option<&str>,
    mut stream: UnixStream,
) {
    let mut asked = Vec::new();
    if (&mut stream)
        .take(4 * 1024 * 1024)
        .read_to_end(&mut asked)
        .is_err()
    {
        return;
    }
    #[derive(serde::Deserialize)]
    struct Out {
        fetch: Fetch,
    }
    if let Ok(asked) = serde_json::from_slice::<Value>(&asked)
        && asked.get("fetch").is_some()
    {
        let answer = serde_json::from_value::<Out>(asked.clone())
            .map_err(Error::from)
            .and_then(|out| {
                caller.check(&Permission::Network)?;
                if let Some(command) = pretend {
                    let said = crate::attempt::play(command, &asked["fetch"])?;
                    return Ok(serde_json::from_str(&said)?);
                }
                let Caller::AddOn { name, .. } = caller else {
                    return refused("only an add-on");
                };
                let keys = api.store().keys(name)?;
                crate::outside::fetch(&out.fetch, sites, &keys)
            })
            .unwrap_or_else(|error| json!({ "error": error.to_string() }));
        let _ = stream.write_all(answer.to_string().as_bytes());
        return;
    }
    let answer = serde_json::from_slice::<async_graphql::Request>(&asked)
        .map_err(Error::from)
        .and_then(|request| {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_time()
                .build()?;
            Ok(serde_json::to_vec(
                &runtime.block_on(api.ask(caller.clone(), request)),
            )?)
        })
        .unwrap_or_else(|error| {
            json!({ "errors": [{ "message": error.to_string() }] })
                .to_string()
                .into_bytes()
        });
    let _ = stream.write_all(&answer);
}

/// Runs in a sandbox: passes one request to the API, and prints its answer.
pub fn pass_on(socket: &Path, query: Option<String>) -> Result<()> {
    let asked = match query {
        Some(query) => json!({ "query": query }).to_string(),
        None => std::io::read_to_string(std::io::stdin())?,
    };
    send(socket, &asked)
}

/// Runs in a sandbox: has Evoker reach a site, and prints what it answered.
pub fn fetch(socket: &Path, url: Option<String>) -> Result<()> {
    let asked: Value = match url {
        Some(url) => json!({ "url": url }),
        None => serde_json::from_str(&std::io::read_to_string(std::io::stdin())?)?,
    };
    send(socket, &json!({ "fetch": asked }).to_string())
}

fn send(socket: &Path, asked: &str) -> Result<()> {
    let mut stream = UnixStream::connect(socket)?;
    stream.write_all(asked.as_bytes())?;
    stream.shutdown(std::net::Shutdown::Write)?;
    let mut answer = String::new();
    stream.read_to_string(&mut answer)?;
    println!("{answer}");
    Ok(())
}
