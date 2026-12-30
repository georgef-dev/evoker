//! What an agent can do with Evoker: MCP tools. `evoker tools` runs beside the agent in its sandbox
//! and passes each call over the socket. Outside, [`call`] does it, as the agent the socket is for,
//! whatever the caller says.

use std::io::{BufRead, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::caller::Caller;
use crate::error::{Error, Result, refused};
use crate::host::Host;

/// The longest call: a whole repository may be in it.
const MAX_CALL: u64 = 256 * 1024 * 1024;
const MAX_FILE: u64 = 50 * 1024 * 1024;
const MAX_ANSWER: usize = 60_000;
/// How an add-on is made. An agent reads it before it makes one.
const GUIDE: &str = include_str!("../../docs/add-ons.md");
/// How a formal model is made, and when.
const MODELS: &str = include_str!("../../docs/models.md");
/// How the person opens what is built.
const APPS: &str = include_str!("../../docs/apps.md");
/// How a screen gets good.
const DESIGN: &str = include_str!("../../docs/design.md");
/// Asked by the relay, and no tool.
const LIST: &str = "tools/list";
/// Asked after each step of an agent, and no tool.
const HEARS: &str = "tools/hears";

#[derive(Serialize, Deserialize)]
struct Call {
    tool: String,
    #[serde(default)]
    with: Value,
    /// A file that goes along.
    file: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Answer {
    text: String,
    failed: bool,
}

/// Whose tools these are.
pub struct Desk {
    pub host: Arc<Host>,
    pub turn: i64,
    /// The thread it answers in. With neither thread nor work, it answers in the chat.
    pub thread: Option<i64>,
    pub work: Option<i64>,
    pub repository: Option<i64>,
    pub change: bool,
    /// The branch it is on. None is the newest version.
    pub line: Option<String>,
    /// The folder of files its sandbox can read.
    pub files: PathBuf,
}

fn list() -> Value {
    let tool = |name: &str, does: &str, with: Value, needs: &[&str]| {
        json!({ "name": name, "description": does,
            "inputSchema": { "type": "object", "properties": with, "required": needs } })
    };
    let text = |about: &str| json!({ "type": "string", "description": about });
    json!([
        tool(
            "query",
            "Reads anything you may, with a GraphQL query. Start with { __schema { queryType { fields { name } } } } if you do not know what there is.",
            json!({ "query": text("The query") }),
            &["query"]
        ),
        tool(
            "start_work",
            "Starts work by another agent, which sees only what you write in it. It goes on by itself; its answer comes when it ends.",
            json!({ "title": text("What it is in a few plain words, for the person's list"),
                "ask": text("Everything the agent needs to know, and how to tell it is done"),
                "change": { "type": "boolean", "description": "Whether it may change the repository" },
                "repository": { "type": "integer", "description": "The id of the repository it is on" },
                "agent": text("The name of who does it. Leave it out for whoever is free"),
                "limit_cents": { "type": "integer", "description": "The most it may cost. Leave it out for all there is" },
                "files": { "type": "array", "items": { "type": "integer" }, "description": "The numbers of files the person gave that it needs" },
                "continues": { "type": "integer", "description": "The number of earlier work that was started from here, when this carries it on: a change to what it made, or more of it. The same agent does it, and remembers. Still write all it needs" } }),
            &["title", "ask", "change"]
        ),
        tool(
            "new_repository",
            "Makes an empty repository for something new, and gives its id.",
            json!({ "name": text("Short, in small letters"), "about": text("What it is, in one line") }),
            &["name", "about"]
        ),
        tool(
            "stop_work",
            "Stops work and all its parts.",
            json!({ "id": { "type": "integer" } }),
            &["id"]
        ),
        tool(
            "pass_on",
            "Puts what the person just said here into a thread, in their own words, where its lead acts on it and answers.",
            json!({ "thread": { "type": "integer", "description": "The number of the thread" },
                "messages": { "type": "array", "items": { "type": "integer" }, "description": "Which messages of the person. Leave it out for what they said last" },
                "note": text("What the lead there needs besides, when their words do not make sense alone: what was spoken of here, or the numbers of files and artifacts") }),
            &["thread"]
        ),
        tool(
            "tell_work",
            "Tells the agent of work that is not done something more. It gets what the person said last here, in their own words, and goes on with what it has.",
            json!({ "id": { "type": "integer" },
                "note": text("What their words leave out, for an agent that does not see this chat") }),
            &["id"]
        ),
        tool(
            "ask",
            "Asks the person something that only they can choose. End your turn after it: the answer comes with your next one. The pictures you attached to this work stand under the question, each with its number, so attach what they are to choose from before you ask.",
            json!({ "question": text("One question that makes sense by itself"),
                "choices": { "type": "array", "items": { "type": "string" }, "description": "Your suggestion first" } }),
            &["question"]
        ),
        tool(
            "submit",
            "Hands in what you committed in your folder, as the newest version of the repository.",
            json!({}),
            &[]
        ),
        tool(
            "prove",
            "Says what you claim about your work and how you checked it. Say with NONE what you did not check.",
            json!({ "claim": text("In plain words"),
                "how": { "type": "string", "enum": ["TESTS", "NONE"] },
                "held": { "type": "boolean", "description": "Whether it turned out true. Leave it out when not checked" },
                "evidence": text("What you ran or read, and what came out") }),
            &["claim", "how"]
        ),
        tool(
            "check_model",
            "Has Evoker check a formal model in your folder `tla`, and notes the proof if it holds. A setup it has seen hold is not searched again, so it costs nothing to ask. Others wait while it searches, so do not use it for rows of throwaway models. See `guide` with about: model.",
            json!({ "name": text("Its name: tla/Name.tla, tla/Name.cfg and tla/Name.broken.cfg. Its other setups, tla/Name.<setup>.cfg, are checked with it"),
                "shows": text("The rule it shows, in one plain sentence") }),
            &["name", "shows"]
        ),
        tool(
            "judge",
            "Only for a review: says whether the change may go in, and what must be put right first.",
            json!({ "passes": { "type": "boolean" },
                "findings": text("What is wrong, where, and how it shows. Leave it out when nothing is") }),
            &["passes"]
        ),
        tool(
            "bring_in",
            "Asks the person to bring in a repository that is elsewhere, such as on GitHub, so that work can go on in it.",
            json!({ "url": text("Its address") }),
            &["url"]
        ),
        tool(
            "attach",
            "Keeps a file for the person: a report, a screenshot, something you built.",
            json!({ "path": text("The file in your folder") }),
            &["path"]
        ),
        tool(
            "open_artifact",
            "Puts a file that earlier work attached into your sandbox and says where, so that you can read it or look at it. `query` finds them: { artifacts(first: 20) { nodes { id name work { id title } } } }",
            json!({ "id": { "type": "integer" } }),
            &["id"]
        ),
        tool(
            "open_app",
            "Starts what is built in the repository you work in, as the person would open it, and gives its address on this computer. In a review it has the change; otherwise it is what you submitted, or the newest version. It has a copy of the person's data.",
            json!({}),
            &[]
        ),
        tool(
            "guide",
            "How to make an add-on, which gives Evoker itself something new: cards, pages, things it stores, abilities, schedules. With about: model, how to make a formal model of a rule, and when that is worth it. With about: app, how to write down how something starts, so that the person can open it with one press. With about: design, how to make a screen people like, for any app or page that is not an add-on. Read it before you plan or build one.",
            json!({ "about": { "type": "string", "enum": ["add-on", "model", "app", "design"] } }),
            &[]
        ),
        tool(
            "offer_add_on",
            "Checks the newest submitted version of an add-on's repository, and asks the person to install it. Also for a newer version of one they have.",
            json!({ "repository": { "type": "integer", "description": "Leave it out for the one you work in" } }),
            &[]
        ),
    ])
}

/// Runs in the sandbox: speaks MCP on its input and output, and passes calls on.
pub fn relay(socket: &Path) -> Result<()> {
    let mut out = std::io::stdout();
    for line in std::io::stdin().lock().lines() {
        let Ok(asked) = serde_json::from_str::<Value>(&line?) else {
            continue;
        };
        // What has no id wants no answer.
        let Some(id) = asked.get("id").cloned() else {
            continue;
        };
        let result = match asked["method"].as_str() {
            Some("initialize") => Ok(json!({
                "protocolVersion": asked["params"]["protocolVersion"],
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "evoker", "version": env!("CARGO_PKG_VERSION") }
            })),
            Some("tools/list") => {
                let all = send(socket, LIST.into(), Value::Null, None)
                    .ok()
                    .and_then(|answer| serde_json::from_str(&answer.text).ok())
                    .unwrap_or_else(list);
                Ok(json!({ "tools": all }))
            }
            Some("tools/call") => {
                let answer = relayed(socket, &asked["params"]).unwrap_or_else(|error| Answer {
                    text: error.to_string(),
                    failed: true,
                });
                Ok(
                    json!({ "content": [{ "type": "text", "text": answer.text }], "isError": answer.failed }),
                )
            }
            Some("ping") => Ok(json!({})),
            _ => Err(json!({ "code": -32601, "message": "there is no such method" })),
        };
        let answer = match result {
            Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            Err(error) => json!({ "jsonrpc": "2.0", "id": id, "error": error }),
        };
        writeln!(out, "{answer}")?;
        out.flush()?;
    }
    Ok(())
}

/// What the agent was told since its last step, as a hook of Claude Code gives it. It never keeps the
/// agent from going on.
pub fn hears(socket: &Path) {
    let told = send(socket, HEARS.into(), Value::Null, None);
    if let Ok(Answer {
        text,
        failed: false,
    }) = told
        && !text.is_empty()
    {
        let more = json!({ "hookEventName": "PostToolUse", "additionalContext": text });
        println!("{}", json!({ "hookSpecificOutput": more }));
    }
}

fn relayed(socket: &Path, params: &Value) -> Result<Answer> {
    let tool = params["name"].as_str().unwrap_or_default().to_owned();
    let with = params["arguments"].clone();
    let file = match tool.as_str() {
        "submit" => Some(bundle()?),
        "check_model" => {
            let name = with["name"].as_str().unwrap_or_default();
            let folder = Path::new(crate::models::FOLDER);
            let model = crate::models::read_one(folder, name)?;
            Some(serde_json::to_vec(&model)?)
        }
        "attach" => {
            let path = with["path"].as_str().unwrap_or_default();
            let mut content = Vec::new();
            std::fs::File::open(path)?
                .take(MAX_FILE + 1)
                .read_to_end(&mut content)?;
            if content.len() as u64 > MAX_FILE {
                return refused("that file is too large to keep");
            }
            Some(content)
        }
        _ => None,
    };
    send(socket, tool, with, file)
}

fn send(socket: &Path, tool: String, with: Value, file: Option<Vec<u8>>) -> Result<Answer> {
    let call = Call {
        tool,
        with,
        file: file.map(|file| STANDARD.encode(file)),
    };
    let mut stream = UnixStream::connect(socket)?;
    stream.write_all(&serde_json::to_vec(&call)?)?;
    stream.shutdown(std::net::Shutdown::Write)?;
    let mut answer = Vec::new();
    stream.read_to_end(&mut answer)?;
    Ok(serde_json::from_slice(&answer)?)
}

/// What is committed here and not in the repository yet.
fn bundle() -> Result<Vec<u8>> {
    let git = |args: &[&str]| -> Result<Vec<u8>> {
        let output = Command::new("git").args(args).output()?;
        if !output.status.success() {
            return refused(String::from_utf8_lossy(&output.stderr).trim().to_owned());
        }
        Ok(output.stdout)
    };
    if !git(&["status", "--porcelain"])?.is_empty() {
        return refused("there are changes you did not commit: commit them, or leave them out");
    }
    if git(&["rev-list", "--count", "origin/HEAD..HEAD"])?.starts_with(b"0") {
        return refused("there is nothing new to submit");
    }
    git(&["bundle", "create", "-q", "-", "HEAD", "^origin/HEAD"])
}

/// What an answer in a thread is given with, besides what its add-on can do.
const IN_THREAD: [&str; 6] = [
    "query",
    "stop_work",
    "tell_work",
    "ask",
    "open_artifact",
    LIST,
];

/// Answers one call from the sandbox.
pub fn answer(desk: &Desk, mut stream: UnixStream) {
    let answer = take(&mut stream)
        .and_then(|call| {
            // Between its steps is when an agent can take in something new.
            let hears = |desk: &Desk| match desk.work {
                Some(work) => desk.host.api.store().hears(work),
                None => Ok(None),
            };
            if call.tool == HEARS {
                return Ok(hears(desk)?.unwrap_or_default());
            }
            let said = desk.call(&call)?;
            Ok(match call.tool.as_str() {
                LIST => said,
                _ => match hears(desk)? {
                    Some(more) => format!("{said}\n\n{more}"),
                    None => said,
                },
            })
        })
        .map_or_else(
            |error| Answer {
                text: error.to_string(),
                failed: true,
            },
            |text| Answer {
                text,
                failed: false,
            },
        );
    if let Ok(answer) = serde_json::to_vec(&answer) {
        let _ = stream.write_all(&answer);
    }
}

fn take(stream: &mut UnixStream) -> Result<Call> {
    let mut call = Vec::new();
    stream.take(MAX_CALL).read_to_end(&mut call)?;
    Ok(serde_json::from_slice(&call)?)
}

impl Desk {
    fn mine(&self) -> Result<i64> {
        self.work.ok_or_else(|| {
            Error::Refused("an answer in the chat has nothing of its own: start work for it".into())
        })
    }

    fn call(&self, call: &Call) -> Result<String> {
        let text = |name: &str| {
            call.with[name]
                .as_str()
                .filter(|text| !text.trim().is_empty())
        };
        let needed =
            |name: &str| text(name).ok_or_else(|| Error::Refused(format!("{name} is missing")));
        let file = || -> Result<Vec<u8>> {
            let file = call.file.as_deref().unwrap_or_default();
            STANDARD
                .decode(file)
                .map_err(|_| Error::Refused("the file cannot be read".into()))
        };
        let owned = call.tool.contains('_')
            && !list()
                .as_array()
                .is_some_and(|all| all.iter().any(|tool| tool["name"] == call.tool.as_str()));
        if self.thread.is_some() && !owned && !IN_THREAD.contains(&call.tool.as_str()) {
            return refused("not from here");
        }
        match call.tool.as_str() {
            "query" => self.query(needed("query")?),
            "start_work" => {
                let change = call.with["change"] == true;
                let files: Vec<i64> = call.with["files"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(serde_json::Value::as_i64)
                    .collect();
                let mut store = self.host.api.store();
                store.check_files(self.work, &files)?;
                let id = store.delegate(
                    self.work,
                    needed("title")?,
                    needed("ask")?,
                    change,
                    call.with["repository"].as_i64(),
                    text("agent"),
                    call.with["limit_cents"].as_i64(),
                    call.with["continues"].as_i64(),
                )?;
                store.give_files(id, &files)?;
                if self.work.is_none() {
                    store.did(self.turn, &format!("Started “{}”", needed("title")?), None)?;
                }
                Ok(format!("Started as work {id}."))
            }
            "new_repository" => {
                let name = needed("name")?;
                let by = Caller::Agent(self.work);
                let id = self.host.api.store().add_repository(
                    &by,
                    crate::store::CORE,
                    name,
                    needed("about")?,
                )?;
                crate::git::create(&self.host.data, id)?;
                Ok(format!("Made repository {id}."))
            }
            "stop_work" => {
                let id = call.with["id"].as_i64().unwrap_or_default();
                if let Some(thread) = self.thread {
                    self.host
                        .api
                        .store()
                        .stop_in_thread(self.turn, thread, id)?;
                    return Ok("Stopped.".into());
                }
                self.host
                    .api
                    .store()
                    .stop_work(&Caller::Agent(self.work), id)?;
                Ok("Stopped.".into())
            }
            "pass_on" => {
                if self.work.is_some() {
                    return refused("only the lead in the chat passes on");
                }
                let messages: Vec<i64> = call.with["messages"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(serde_json::Value::as_i64)
                    .collect();
                let thread = call.with["thread"].as_i64().unwrap_or_default();
                let title =
                    self.host
                        .api
                        .store()
                        .pass_on(self.turn, thread, &messages, text("note"))?;
                Ok(format!(
                    "It is in the thread “{title}” now, and its lead answers there. The person sees a link to it under your answer."
                ))
            }
            "tell_work" => {
                if self.work.is_some() {
                    return refused("only a lead in a chat tells work");
                }
                let id = call.with["id"].as_i64().unwrap_or_default();
                self.host
                    .api
                    .store()
                    .tell_from_chat(self.turn, self.thread, id, text("note"))?;
                Ok("Told. It hears it as soon as it can, and goes on with what it has.".into())
            }
            "ask" => {
                let choices: Vec<String> = call.with["choices"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|choice| choice.as_str().map(Into::into))
                    .collect();
                let mut store = self.host.api.store();
                match self.thread {
                    Some(thread) => store.question_in(thread, needed("question")?, &choices)?,
                    None => store.question(self.work, needed("question")?, &choices)?,
                };
                Ok("Asked. End your turn now.".into())
            }
            "submit" => {
                let work = self.mine()?;
                let Some(repository) = self.repository.filter(|_| self.change) else {
                    return refused("this work may only read");
                };
                if self.host.api.store().is_stopped(Some(work))? {
                    return refused("this work was stopped");
                }
                let commit = {
                    let _lock = self.host.repository(repository);
                    crate::git::submit(&self.host.data, repository, self.line.as_deref(), &file()?)?
                };
                let missing = crate::apps::How::missing(&self.host.data, repository, &commit);
                if self.line.is_some() {
                    return Ok(format!(
                        "Submitted as {commit}. It goes in when your work is done and checked.{missing}"
                    ));
                }
                self.host
                    .api
                    .store()
                    .repository_changed(self.work, repository)?;
                Ok(format!("Submitted as {commit}.{missing}"))
            }
            "prove" => {
                let how = needed("how")?;
                if !["TESTS", "NONE"].contains(&how) {
                    return refused(
                        "how is TESTS or NONE. Reviews and models are noted by Evoker itself: a model with `check_model`",
                    );
                }
                let held = call.with["held"].as_bool().filter(|_| how != "NONE");
                self.host.api.store().prove(
                    self.mine()?,
                    needed("claim")?,
                    how,
                    held,
                    text("evidence").unwrap_or_default(),
                )?;
                Ok("Noted.".into())
            }
            "judge" => {
                let Some(passes) = call.with["passes"].as_bool() else {
                    return refused("say whether it passes");
                };
                self.host.api.store().judge(
                    self.mine()?,
                    passes,
                    text("findings").unwrap_or_default(),
                )?;
                Ok("Noted. Say in a sentence or two what you found, and end.".into())
            }
            "bring_in" => {
                let url = crate::landing::address(needed("url")?)?;
                self.host.api.store().ask_to_bring_in(self.work, &url)?;
                Ok("Asked. End your turn now.".into())
            }
            "attach" => {
                let content = file()?;
                let name = Path::new(needed("path")?)
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let id = self
                    .host
                    .api
                    .store()
                    .attach(self.mine()?, &name, content.len())?;
                let dir = self.host.data.join("artifacts");
                crate::private::create_dir_all(&dir)?;
                crate::private::write(&dir.join(id.to_string()), content)?;
                Ok(format!("Kept as artifact {id}."))
            }
            "open_artifact" => {
                let id = call.with["id"].as_i64().unwrap_or_default();
                let one = self.host.api.store().artifact(id)?;
                let to = self.files.join(&one.name);
                let kept = self.host.data.join("artifacts").join(id.to_string());
                if !to.exists() && std::fs::hard_link(kept, &to).is_err() {
                    return refused("that file is gone");
                }
                // Only the sandbox of Linux has a place of its own for them.
                let at = if cfg!(target_os = "macos") {
                    std::path::absolute(to)?.to_string_lossy().into_owned()
                } else {
                    one.path()
                };
                Ok(format!("It is at {at}"))
            }
            LIST => {
                let mut all = list();
                if let Value::Array(all) = &mut all {
                    let review = self.host.api.store().is_review(self.work)?;
                    all.retain(|tool| {
                        let name = tool["name"].as_str().unwrap_or_default();
                        match name {
                            "judge" => review,
                            "pass_on" => self.work.is_none() && self.thread.is_none(),
                            "tell_work" => self.work.is_none(),
                            _ => self.thread.is_none() || IN_THREAD.contains(&name),
                        }
                    });
                    all.extend(self.host.tools(self.work, self.thread)?);
                }
                Ok(all.to_string())
            }
            "check_model" => {
                let work = self.mine()?;
                let shows = needed("shows")?;
                let model: crate::models::Model = serde_json::from_slice(&file()?)?;
                // The person sees every check, also those that fail.
                let one = self.host.api.store().check_made(work, &model, shows)?;
                let came = crate::checking::check(&self.host, &one, &model)?;
                match came.outcome {
                    crate::models::Outcome::Holds { states } => {
                        let setups = match model.setups.len() {
                            0 => String::new(),
                            more => {
                                let names: Vec<_> =
                                    model.setups.iter().map(|(name, _)| name.as_str()).collect();
                                format!(
                                    " of its {} setups (its main one, {})",
                                    more + 1,
                                    names.join(", ")
                                )
                            }
                        };
                        let found = format!(
                            "The model {} holds in each of {states} states{setups}, and fails with its protection left out.",
                            model.name
                        );
                        self.host
                            .api
                            .store()
                            .prove(work, shows, "MODEL", Some(true), &found)?;
                        let mut said = format!("{found} Noted as proof.");
                        if came.before {
                            said += " Evoker had checked these very files before, so nothing was searched again.";
                        }
                        if came.seconds > crate::models::LONG {
                            said += &format!(
                                " The search took {} seconds, which is long. Unless the rule needs this size, make it \
                                 smaller, as `guide` with about: model says. If it does need it, say why in a comment.",
                                came.seconds
                            );
                        }
                        Ok(said)
                    }
                    crate::models::Outcome::Fails(why) => refused(why),
                }
            }
            "guide" if text("about") == Some("model") => Ok(MODELS.into()),
            "guide" if text("about") == Some("app") => Ok(APPS.into()),
            "guide" if text("about") == Some("design") => Ok(DESIGN.into()),
            "guide" => Ok(GUIDE.into()),
            "open_app" => {
                let work = self.mine()?;
                let repository = self
                    .repository
                    .ok_or_else(|| Error::Refused("you work in no repository".into()))?;
                crate::apps::for_agent(&self.host, repository, work)
            }
            "offer_add_on" => {
                let given = call.with["repository"].as_i64();
                // Work offers only what it may change.
                let repository = match self.work {
                    None => given,
                    Some(_) => self.repository.filter(|_| self.change),
                };
                let repository = repository
                    .ok_or_else(|| Error::Refused("say which repository it is in".into()))?;
                self.host.offer(self.work, repository, self.line.as_deref())
            }
            other => {
                let used = self
                    .host
                    .use_ability(self.work, self.thread, other, &call.with)?;
                if let Some(did) = used.did.filter(|_| self.work.is_none()) {
                    self.host
                        .api
                        .store()
                        .did(self.turn, &did, used.open.as_deref())?;
                }
                Ok(used.say)
            }
        }
    }

    fn query(&self, query: &str) -> Result<String> {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()?;
        let answer = runtime.block_on(self.host.api.ask(Caller::Agent(self.work), query));
        let text = serde_json::to_string(&answer)?;
        if text.len() > MAX_ANSWER {
            return refused("the answer is too long: ask for less at once");
        }
        Ok(text)
    }
}
