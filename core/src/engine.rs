//! Lets agents take their turns: each a run of its runtime in a sandbox, until there is nothing to
//! do. Turns end with Evoker, and are taken again when it is back.

use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use crate::connector::Connector;
use crate::error::Result;
use crate::host::Host;
use crate::runtime::{Reader, Seen, command};
use crate::sandbox::{Runs, Sandbox};
use crate::store::{Outcome, Turn};
use crate::tools::{Desk, answer};

const LOOK_EVERY: Duration = Duration::from_millis(300);
/// How long an answer in the chat may take. For work, the person sets it.
const CHAT_TIME: Duration = Duration::from_secs(10 * 60);
/// How long a runtime may go on after it said it was done.
const END_TIME: Duration = Duration::from_secs(10);
/// How long it may stay for what it still has running in the background. It goes on by itself when that ends.
const BACKGROUND_TIME: Duration = Duration::from_secs(30 * 60);

/// Where a turn stands. Its runtime says that it is over, but may go on after that: when what it had in the background
/// has ended, or when it only heard that something from before was cut off.
struct Course {
    /// When it has to be over, whatever it does.
    last: Instant,
    until: Instant,
    /// It said that it is over, and why it failed if it did.
    finished: Option<Option<String>>,
    background: Vec<String>,
}

impl Course {
    fn new(last: Instant) -> Course {
        Course {
            last,
            until: last,
            finished: None,
            background: Vec::new(),
        }
    }

    fn begins(&mut self) {
        self.finished = None;
        self.until = self.last;
    }

    fn has_in_background(&mut self, now: Instant, what: Vec<String>) {
        self.background = what;
        if self.finished.is_some() && self.background.is_empty() {
            self.until = self.last.min(now + END_TIME);
        }
    }

    fn finishes(&mut self, now: Instant, failed: Option<String>) {
        let more = if failed.is_none() && !self.background.is_empty() {
            BACKGROUND_TIME
        } else {
            END_TIME
        };
        self.finished = Some(failed);
        self.until = self.last.min(now + more);
    }
}

pub struct Engine {
    host: Arc<Host>,
    stopping: AtomicBool,
}

impl Engine {
    pub fn start(host: Arc<Host>) -> Result<Arc<Engine>> {
        crate::sandbox::check_available()?;
        host.api.store().recover()?;
        let engine = Arc::new(Engine {
            host,
            stopping: AtomicBool::new(false),
        });
        std::thread::spawn({
            let engine = engine.clone();
            move || {
                while !engine.stopping.load(Ordering::Relaxed) {
                    if engine.host.is_resting() {
                        std::thread::sleep(LOOK_EVERY);
                        continue;
                    }
                    if let Err(error) = engine.look().and_then(|()| engine.host.look()) {
                        eprintln!("evoker: {error}");
                    }
                    std::thread::sleep(LOOK_EVERY);
                }
            }
        });
        Ok(engine)
    }

    /// Ends what runs, and waits for it.
    pub fn stop(&self) {
        self.stopping.store(true, Ordering::Relaxed);
        let until = Instant::now() + Duration::from_secs(20);
        while self.host.running.load(Ordering::Relaxed) > 0 && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    fn look(self: &Arc<Self>) -> Result<()> {
        loop {
            let turn = {
                let mut store = self.host.api.store();
                if self.host.is_resting() {
                    return Ok(());
                }
                let Some(due) = store.due()? else {
                    return Ok(());
                };
                // Counted while nobody else can look.
                let turn = store.begin(due)?;
                self.host.running.fetch_add(1, Ordering::Relaxed);
                turn
            };
            let engine = self.clone();
            std::thread::spawn(move || {
                let mut end = End::default();
                let outcome = engine
                    .take(&turn, &mut end)
                    .unwrap_or_else(|error| Outcome::Broke(error.to_string()));
                let ended = engine.host.api.store().end(
                    &turn,
                    end.session.as_deref(),
                    end.session_cents,
                    end.context,
                    &outcome,
                );
                if let Err(error) = ended {
                    eprintln!("evoker: turn {}: {error}", turn.id);
                }
                engine.host.running.fetch_sub(1, Ordering::Relaxed);
            });
        }
    }

    fn take(&self, turn: &Turn, end: &mut End) -> Result<Outcome> {
        // Others may have spent what was left while it waited. Even one step would be too much then.
        if turn.work.is_some() && turn.left_cents <= 0 {
            return Ok(Outcome::Spent);
        }
        let connector = self.host.api.store().connector(turn.agent.connector)?;
        if let Some(why) = connector.problem() {
            return Ok(Outcome::Broke(why));
        }
        let home = self.host.data.join("agents").join(match turn.work {
            None => turn
                .thread
                .map_or_else(|| "chat".into(), |id| format!("thread-{id}")),
            Some(work) => format!("work-{}", turn.home.unwrap_or(work)),
        });
        let workspace = home.join("folder");
        crate::private::create_dir_all(&home)?;
        if let (Some(work), Some(first)) = (turn.work, turn.home) {
            make_way(&home, first, work)?;
        }
        let repository = turn
            .repository
            .map(|id| crate::git::path(&self.host.data, id));
        if !workspace.exists() {
            match turn.repository {
                Some(id) => {
                    crate::landing::ready(&self.host, id)?;
                    crate::git::clone(&self.host.data, id, turn.line.as_deref(), &workspace)?;
                }
                None => crate::private::create_dir_all(&workspace)?,
            }
        }
        let sandbox = Sandbox {
            runs: Some(Runs {
                files: connector.files(
                    &turn.agent.model,
                    turn.agent.effort.is_some(),
                    &crate::sandbox::evoker(),
                ),
                connector: connector.clone(),
            }),
            app: false,
            program: self.host.data.join("bin").join("evoker"),
            workspace,
            mail: crate::landing::mail(&self.host.api.store())?,
            repository,
            state: home.join("state"),
            // A socket's path may not be long.
            ours: self.host.data.join("run").join(turn.id.to_string()),
        };
        let files = sandbox.ours.join("files");
        crate::private::create_dir_all(&files)?;
        for file in &turn.files {
            let kept = self.host.data.join("files").join(file.id.to_string());
            let to = files.join(&file.name);
            let _ = std::fs::remove_file(&to);
            // Its sandbox has them read-only. A file that is gone is one it does not see.
            let _ = std::fs::hard_link(kept, to);
        }
        let desk = Desk {
            host: self.host.clone(),
            turn: turn.id,
            work: turn.work,
            thread: turn.thread,
            repository: turn.repository,
            change: turn.change,
            line: turn.line.clone(),
            files,
        };
        let reached = Arc::new(AtomicBool::new(false));
        let _serving = sandbox.serve({
            let reached = reached.clone();
            move |stream| {
                reached.store(true, Ordering::Relaxed);
                answer(&desk, stream);
            }
        })?;
        let run = command(
            &connector,
            &turn.agent,
            &turn.prompt,
            turn.session.as_deref(),
            &crate::sandbox::evoker(),
        );
        let kept = self.host.data.join("turns");
        crate::private::create_dir_all(&kept)?;
        let child = sandbox
            .wrap(&run)?
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(crate::private::create(
                &kept.join(format!("{}.err", turn.id)),
            )?)
            .spawn()?;
        let kept = kept.join(format!("{}.jsonl", turn.id));
        let outcome = self.follow(turn, &connector, Running(child), &kept, end)?;
        // Pi goes on without them, and says nothing.
        if matches!(outcome, Outcome::Said(_) | Outcome::Unfinished { .. })
            && !reached.load(Ordering::Relaxed)
        {
            return Ok(Outcome::Broke("its tools did not start".into()));
        }
        Ok(match outcome {
            Outcome::Broke(why) if connector.key.is_some() && is_refused(&why) => {
                Outcome::Broke(format!(
                    "the token of the connector {} was refused. You can change it under Agents",
                    connector.name
                ))
            }
            outcome => outcome,
        })
    }

    fn follow(
        &self,
        turn: &Turn,
        connector: &Connector,
        mut child: Running,
        kept: &Path,
        end: &mut End,
    ) -> Result<Outcome> {
        let output = child.0.stdout.take().expect("its output is piped");
        let mut kept = crate::private::create(kept)?;
        let (send, lines) = channel();
        std::thread::spawn(move || {
            for line in BufReader::new(output).lines() {
                if line.is_err() || send.send(line.unwrap_or_default()).is_err() {
                    return;
                }
            }
        });
        let earlier = match &turn.session {
            Some(session) => self.host.api.store().session_cents(session)?,
            None => 0,
        };
        let mut reader = Reader::new(connector.runtime, &turn.agent.model);
        let last = Instant::now()
            + if turn.work.is_some() {
                let minutes = self.host.api.store().number("time.work")?.unwrap_or(180);
                Duration::from_secs(minutes.unsigned_abs() * 60)
            } else {
                CHAT_TIME
            };
        let mut said = None;
        let mut limited = None;
        let mut course = Course::new(last);
        loop {
            match lines.recv_timeout(LOOK_EVERY) {
                Ok(line) => {
                    // The pieces of a message come again whole.
                    if !line.contains("\"content_block_delta\"") {
                        writeln!(kept, "{line}")?;
                    }
                    let seen = reader.read(&line);
                    end.context = reader.context;
                    for seen in seen {
                        let cost = match seen {
                            Seen::Session(id) => {
                                end.session = Some(id);
                                course.begins();
                                continue;
                            }
                            Seen::Said(text) => {
                                said = Some(text);
                                continue;
                            }
                            Seen::NoTools => {
                                return Ok(Outcome::Broke("its tools did not start".into()));
                            }
                            Seen::Allowance(seen) => {
                                self.host.api.store().saw_allowance(connector.id, &seen)?;
                                continue;
                            }
                            Seen::Limited(at) => {
                                limited = limited.or(Some(at));
                                continue;
                            }
                            Seen::Background(now) => {
                                course.has_in_background(Instant::now(), now);
                                continue;
                            }
                            Seen::Finished { failed } => {
                                course.finishes(Instant::now(), failed);
                                continue;
                            }
                            Seen::Cost(cents) => cents.ceil() as i64,
                            Seen::SessionCost(cents) => {
                                end.session_cents = Some(cents.ceil() as i64);
                                (cents.ceil() as i64 - earlier).max(0)
                            }
                        };
                        let may = self.host.api.store().spent(turn.id, turn.work, cost)?;
                        let over = turn.work.is_none() && cost > turn.left_cents;
                        if (over || !may) && course.finished.is_none() {
                            let stopped = self.host.api.store().is_stopped(turn.work)?;
                            return Ok(if stopped {
                                Outcome::Stopped
                            } else {
                                Outcome::Spent
                            });
                        }
                    }
                }
                Err(RecvTimeoutError::Disconnected) => break,
                Err(RecvTimeoutError::Timeout) => {}
            }
            if self.stopping.load(Ordering::Relaxed)
                || self.host.is_resting()
                || self.host.api.store().is_stopped(turn.work)?
            {
                return Ok(Outcome::Stopped);
            }
            if Instant::now() > course.until {
                break;
            }
        }
        Ok(match (course.finished, limited, said) {
            (Some(None), _, Some(said)) if !course.background.is_empty() => Outcome::Unfinished {
                said,
                ran: course.background.join("\n"),
            },
            (Some(None), _, Some(said)) => Outcome::Said(said),
            (_, Some(at), _) => Outcome::Limited(at),
            (Some(Some(why)), ..) => Outcome::Broke(why),
            (Some(None), _, None) => Outcome::Broke("it said nothing".into()),
            (None, ..) => Outcome::Broke("its agent ended without an answer".into()),
        })
    }
}

/// Whether a service did not take the token. Each says it in its own way.
fn is_refused(why: &str) -> bool {
    let why = why.to_lowercase();
    [
        "401",
        "invalid api key",
        "invalid_api_key",
        "incorrect api key",
    ]
    .iter()
    .any(|said| why.contains(said))
}

/// Work that carries on other work has its folder, at the same place, since what its agent has in
/// mind is about that place. What is in it is made anew.
fn make_way(home: &Path, first: i64, work: i64) -> Result<()> {
    let mark = home.join("holds");
    let holds = std::fs::read_to_string(&mark)
        .ok()
        .and_then(|id| id.parse().ok())
        .unwrap_or(first);
    if holds == work {
        return Ok(());
    }
    let (folder, gone) = (home.join("folder"), home.join(format!("gone-{holds}")));
    if folder.symlink_metadata().is_ok() {
        std::fs::rename(&folder, &gone)?;
    }
    crate::private::write(&mark, work.to_string())?;
    // An agent can leave what is not easily removed. It is not in the way there.
    let _ = std::fs::remove_dir_all(&gone);
    Ok(())
}

#[derive(Default)]
struct End {
    session: Option<String>,
    session_cents: Option<i64>,
    context: Option<i64>,
}

/// A runtime that ends with this. Everything in its sandbox ends with it.
struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        crate::sandbox::end(&mut self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_turn_is_not_over_while_it_waits_for_what_it_runs() {
        let now = Instant::now();
        let hour = Duration::from_secs(3600);
        let mut course = Course::new(now + hour);
        course.has_in_background(now, vec!["sh test.sh".into()]);
        course.finishes(now, None);
        assert_eq!(course.until, now + BACKGROUND_TIME);
        // The tests ended, and it begins again to look at them.
        course.has_in_background(now, vec![]);
        assert_eq!(course.until, now + END_TIME);
        course.begins();
        assert!(course.finished.is_none());
        assert_eq!(course.until, now + hour);
        course.finishes(now, None);
        assert_eq!(course.until, now + END_TIME);
        // Whatever it waits for, its time is over at some point.
        let mut course = Course::new(now + END_TIME / 2);
        course.has_in_background(now, vec!["sh serve.sh".into()]);
        course.finishes(now, None);
        assert_eq!(course.until, now + END_TIME / 2);
    }

    #[test]
    fn work_that_carries_on_finds_the_folder_empty_but_once() {
        let home = tempfile::tempdir().unwrap();
        let (home, folder) = (home.path(), home.path().join("folder"));
        let fill = || {
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join("a"), "x").unwrap();
        };
        fill();
        make_way(home, 3, 3).unwrap();
        assert!(folder.join("a").exists(), "the first keeps its own");
        make_way(home, 3, 5).unwrap();
        assert!(!folder.exists());
        fill();
        make_way(home, 3, 5).unwrap();
        assert!(folder.join("a").exists(), "its next turn keeps it");
        make_way(home, 3, 8).unwrap();
        assert!(!folder.exists());
        // It was cut off before the new folder was made.
        make_way(home, 3, 8).unwrap();
    }
}
