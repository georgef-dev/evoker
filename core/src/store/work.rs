//! What is to be done, who does it, and how it ended.
//!
//! Work goes `WAITING` → `WORKING` → `DONE`, turn by turn of its agent. A turn that leaves parts
//! open waits for them, and one that asked waits for the answer. Then the next turn continues it.

use rusqlite::{OptionalExtension, Row as SqlRow, Transaction, params};

use super::files::{Given, given};
use super::{NOW, Store, Waits, check_text, record, threads, title};
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};

/// What stands for no limit, in cents: more than anything will cost. What is left of it, which a part or a review gets,
/// is no limit either, so all from half of it on is told as none.
pub(super) const NO_LIMIT: i64 = 1_000_000_000_000;
/// The least a yes gives work that reached its limit, in cents.
const LEAST_MORE: i64 = 100;
/// After this many turns in a row that broke, work has failed.
const MAX_BROKE: i64 = 3;
/// What an agent has in mind is read again for a tenth or less while its service still holds it,
/// which is an hour. After that all of it is paid for anew, so only a little is worth it.
const HELD_MINUTES: i64 = 55;
const MOST_HELD: i64 = 300_000;
const MOST_ANEW: i64 = 100_000;
pub(super) const OPEN: &str = "('WAITING', 'WORKING', 'ASKING', 'HELD')";

#[derive(Debug, Clone)]
pub struct Agent {
    pub id: i64,
    pub name: String,
    pub connector: i64,
    pub model: String,
    pub effort: Option<String>,
}

/// A turn to take now.
#[derive(Debug)]
pub struct Due {
    pub agent: Agent,
    /// None answers in the chat.
    pub work: Option<i64>,
    /// Or in this thread.
    pub thread: Option<i64>,
}

#[derive(Debug)]
pub struct Turn {
    pub id: i64,
    pub agent: Agent,
    pub work: Option<i64>,
    /// The thread an answer is for. Without work or thread, it is for the chat.
    pub thread: Option<i64>,
    /// The first work of the line this carries on, whose folder it has.
    pub home: Option<i64>,
    /// The runtime's session to continue.
    pub session: Option<String>,
    pub prompt: String,
    /// What it may still cost.
    pub left_cents: i64,
    pub change: bool,
    pub repository: Option<i64>,
    /// The branch it is on. None is the newest version.
    pub line: Option<String>,
    /// What the person gave for it.
    pub files: Vec<Given>,
}

/// How a turn ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Said(String),
    Broke(String),
    /// Its account is at its limit, until then in seconds since 1970.
    Limited(Option<i64>),
    /// It reached its spending limit.
    Spent,
    /// It was stopped, or Evoker was.
    Stopped,
}

const AGENT: &str = "a.id, a.name, a.connector, a.model, a.effort";

fn agent(row: &SqlRow) -> rusqlite::Result<Agent> {
    Ok(Agent {
        id: row.get(0)?,
        name: row.get(1)?,
        connector: row.get(2)?,
        model: row.get(3)?,
        effort: row.get(4)?,
    })
}

impl Store {
    pub fn add_agent(
        &mut self,
        by: &Caller,
        name: &str,
        connector: i64,
        model: &str,
        effort: Option<&str>,
        at_once: i64,
    ) -> Result<i64> {
        person(by)?;
        let runtime = self.connector(connector)?.runtime.to_string();
        self.write(|tx| {
            check_name(tx, 0, name)?;
            if model.trim().is_empty() {
                return refused("say which model it is");
            }
            // The first one leads until a person chooses another.
            tx.execute(
                "INSERT INTO agents (name, runtime, connector, model, effort, at_once, leads)
                 VALUES (?, ?, ?, ?, ?, ?, NOT EXISTS (SELECT 1 FROM agents WHERE leads))",
                params![
                    name.trim(),
                    runtime,
                    connector,
                    model.trim(),
                    effort,
                    at_once
                ],
            )?;
            let id = tx.last_insert_rowid();
            record(tx, by, "agent.changed", "Agent", id)?;
            Ok(id)
        })
    }

    /// What should begin now: the chat first, then the oldest work an agent is free for.
    pub fn due(&self) -> Result<Option<Due>> {
        let free = "a.retired = 0 AND coalesce(a.paused_until, 0) <= unixepoch()";
        let chat = self
            .conn
            .query_row(
                &format!(
                    "SELECT {AGENT} FROM agents a WHERE {free}
                       AND EXISTS (SELECT 1 FROM messages WHERE thread IS NULL
                             AND (by LIKE 'person:%' OR by LIKE 'program:%')
                             AND id > (SELECT coalesce(max(message), 0) FROM turns WHERE work IS NULL AND thread IS NULL))
                       AND NOT EXISTS (SELECT 1 FROM turns WHERE work IS NULL AND thread IS NULL AND ended_at IS NULL)
                     ORDER BY a.leads DESC, a.id LIMIT 1"
                ),
                [],
                agent,
            )
            .optional()?;
        if let Some(agent) = chat {
            return Ok(Some(Due {
                agent,
                work: None,
                thread: None,
            }));
        }
        let thread = self
            .conn
            .query_row(
                &format!(
                    "SELECT {AGENT}, h.id FROM threads h JOIN agents a ON {free} WHERE NOT h.closed
                       AND EXISTS (SELECT 1 FROM messages WHERE thread = h.id
                             AND (by LIKE 'person:%' OR by LIKE 'program:%')
                             AND id > max(h.begun, (SELECT coalesce(max(message), 0) FROM turns WHERE thread = h.id)))
                       AND NOT EXISTS (SELECT 1 FROM turns WHERE thread = h.id AND ended_at IS NULL)
                       AND (SELECT count(*) FROM turns WHERE thread IS NOT NULL AND ended_at IS NULL) < {}
                     ORDER BY h.id, a.id IS h.agent DESC, a.leads DESC, a.id LIMIT 1",
                    threads::AT_ONCE
                ),
                [],
                |row| Ok((agent(row)?, row.get(5)?)),
            )
            .optional()?;
        if let Some((agent, thread)) = thread {
            return Ok(Some(Due {
                agent,
                work: None,
                thread: Some(thread),
            }));
        }
        // The person's limits keep new turns from starting, and an answer in the chat never.
        if self.waits()? == Some(Waits::Day) {
            return Ok(None);
        }
        let without = serde_json::to_string(&self.used_up()?)?;
        let spent_out = self.spent_out()?;
        Ok(self
            .conn
            .query_row(
                &format!(
                    "WITH RECURSIVE held(id) AS (
                         SELECT id FROM work WHERE by IN (SELECT value FROM json_each(?2))
                         UNION SELECT p.id FROM work p JOIN held h ON p.part_of = h.id)
                     SELECT {AGENT}, w.id FROM work w JOIN agents a
                         ON a.id = coalesce(w.agent, a.id)
                      WHERE w.state = 'WAITING' AND {free} AND a.connector NOT IN (SELECT value FROM json_each(?1))
                        AND w.id NOT IN (SELECT id FROM held)
                        AND (SELECT count(*) FROM turns t WHERE t.agent = a.id
                               AND t.work IS NOT NULL AND t.ended_at IS NULL) < a.at_once
                        AND NOT (w.on_parts AND EXISTS (SELECT 1 FROM work p
                               WHERE p.part_of = w.id AND p.state IN {OPEN}))
                        AND NOT EXISTS (SELECT 1 FROM work e WHERE coalesce(e.home, e.id) = w.home
                               AND e.id < w.id AND e.state IN {OPEN})
                        AND NOT EXISTS (SELECT 1 FROM turns t JOIN work e ON e.id = t.work
                              WHERE t.ended_at IS NULL AND coalesce(e.home, e.id) = coalesce(w.home, w.id))
                        AND NOT EXISTS (SELECT 1 FROM rules r
                              WHERE r.type = w.about_type AND r.thing = w.about
                                AND r.at_once <= (SELECT count(*) FROM turns t JOIN work o ON o.id = t.work
                                      WHERE t.ended_at IS NULL AND o.about_type = r.type AND o.about = r.thing))
                      ORDER BY w.id, a.leads, a.id LIMIT 1"
                ),
                [without, spent_out],
                |row| {
                    Ok(Due {
                        agent: agent(row)?,
                        work: Some(row.get(5)?),
                        thread: None,
                    })
                },
            )
            .optional()?)
    }

    /// Begins a turn, and says what its agent is told.
    pub fn begin(&mut self, due: Due) -> Result<Turn> {
        let limit = self.number("limit.chat")?.unwrap_or(200);
        let note = self
            .setting("note")?
            .map(|note| format!("\nWhat the person wants you to keep to, always:\n{note}\n"))
            .unwrap_or_default();
        self.write(|tx| {
            let Due {
                agent,
                work,
                thread,
            } = due;
            let turn = match work {
                None => {
                    let last: i64 =
                        tx.query_row("SELECT max(id) FROM messages WHERE thread IS ?", [thread], |row| {
                            row.get(0)
                        })?;
                    tx.execute(
                        &format!(
                            "INSERT INTO turns (agent, message, thread, started_at) VALUES (?, ?, ?, {NOW})"
                        ),
                        params![agent.id, last, thread],
                    )?;
                    Turn {
                        id: tx.last_insert_rowid(),
                        prompt: match thread {
                            None => chat_prompt(tx, &note)?,
                            Some(thread) => threads::prompt(tx, thread, &note)?,
                        },
                        agent,
                        work: None,
                        thread,
                        home: None,
                        session: None,
                        // An answer costs little. This only stops one that runs away.
                        left_cents: limit,
                        change: false,
                        repository: None,
                        line: None,
                        files: given(tx, None, thread)?,
                    }
                }
                Some(id) => {
                    let (ask, may, session, repository, on_parts, home): (String, String, _, _, bool, _) =
                        tx.query_row(
                            "SELECT ask, may, session, repository, on_parts, home FROM work WHERE id = ?",
                            [id],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
                        )?;
                    let session: Option<String> = session;
                    let goes_on = session.is_some();
                    let session = match session {
                        None => in_mind(tx, id, agent.id)?,
                        session => session,
                    };
                    let remembers = session.is_some();
                    let prompt = work_prompt(tx, id, &ask, &note, goes_on, remembers, on_parts)?;
                    tx.execute("UPDATE work SET back = NULL WHERE id = ?", [id])?;
                    tx.execute(
                        &format!(
                            "INSERT INTO turns (work, agent, session, started_at)
                             VALUES (?, ?, ?, {NOW})"
                        ),
                        params![id, agent.id, session],
                    )?;
                    let turn = tx.last_insert_rowid();
                    threads::hear(tx, id, turn)?;
                    tx.execute(
                        &format!(
                            "UPDATE work SET state = 'WORKING', agent = ?, on_parts = 0,
                                    started_at = coalesce(started_at, {NOW}) WHERE id = ?"
                        ),
                        [agent.id, id],
                    )?;
                    record(tx, &Caller::Agent(Some(id)), "work.started", "Work", id)?;
                    Turn {
                        id: turn,
                        agent,
                        work: Some(id),
                        thread: None,
                        home,
                        session,
                        prompt,
                        left_cents: left(tx, id)?,
                        change: may == "CHANGE",
                        repository,
                        line: super::held::line(tx, id)?,
                        files: given(tx, Some(id), None)?,
                    }
                }
            };
            Ok(turn)
        })
    }

    /// Keeps what a turn has cost by now. Says whether it may go on.
    pub fn spent(&mut self, turn: i64, work: Option<i64>, cents: i64) -> Result<bool> {
        self.write(|tx| {
            let before: i64 =
                tx.query_row("SELECT spent_cents FROM turns WHERE id = ?", [turn], |r| {
                    r.get(0)
                })?;
            tx.execute(
                "UPDATE turns SET spent_cents = ? WHERE id = ?",
                [cents, turn],
            )?;
            let Some(work) = work else { return Ok(true) };
            // What a part costs is spent of the work it belongs to.
            tx.execute(
                &format!("UPDATE work SET spent_cents = spent_cents + ? WHERE id IN ({ABOVE})"),
                [cents - before, work],
            )?;
            let state: String =
                tx.query_row("SELECT state FROM work WHERE id = ?", [work], |row| {
                    row.get(0)
                })?;
            Ok(left(tx, work)? > 0 && state != "STOPPED")
        })
    }

    /// Whether the work a turn is for was stopped.
    pub fn is_stopped(&self, work: Option<i64>) -> Result<bool> {
        let Some(work) = work else { return Ok(false) };
        Ok(self.conn.query_row(
            "SELECT state = 'STOPPED' FROM work WHERE id = ?",
            [work],
            |row| row.get(0),
        )?)
    }

    /// What the runtime said its session had cost in all, when an earlier turn of it ended.
    pub fn session_cents(&self, session: &str) -> Result<i64> {
        Ok(self.conn.query_row(
            "SELECT coalesce(max(session_cents), 0) FROM turns WHERE session = ?",
            [session],
            |row| row.get(0),
        )?)
    }

    /// Ends a turn, and settles what comes of its work.
    pub fn end(
        &mut self,
        turn: &Turn,
        session: Option<&str>,
        session_cents: Option<i64>,
        context: Option<i64>,
        outcome: &Outcome,
    ) -> Result<()> {
        self.write(|tx| {
            let ended = tx.execute(
                &format!(
                    "UPDATE turns SET ended_at = {NOW}, how = ?, session = coalesce(?, session),
                            session_cents = ?, context = ? WHERE id = ? AND ended_at IS NULL"
                ),
                params![
                    format!("{outcome:?}"),
                    session,
                    session_cents,
                    context,
                    turn.id
                ],
            )?;
            if ended == 0 {
                return Ok(());
            }
            if !matches!(outcome, Outcome::Said(_)) {
                // It may have been cut off before it took in what it was told.
                tx.execute("UPDATE told SET heard = NULL WHERE heard = ?", [turn.id])?;
            }
            if let Outcome::Limited(until) = outcome {
                tx.execute(
                    "UPDATE agents SET paused_until = coalesce(?, unixepoch() + 900)
                      WHERE connector = ?",
                    params![until, turn.agent.connector],
                )?;
                // An answer in the chat that waits because of it has nothing else to tell of it.
                record(
                    tx,
                    &Caller::Agent(turn.work),
                    "agent.changed",
                    "Agent",
                    turn.agent.id,
                )?;
            }
            match turn.work {
                None => answered(tx, turn, outcome),
                Some(work) => settle(tx, work, turn, session, outcome),
            }
        })
    }

    /// The account whose limit keeps every agent from going on, and until when, in seconds since 1970.
    pub fn paused(&self) -> Result<Option<(String, i64)>> {
        Ok(self
            .conn
            .query_row(
                "SELECT c.name, a.paused_until FROM agents a JOIN connectors c ON c.id = a.connector
                  WHERE a.retired = 0 AND a.paused_until > unixepoch()
                    AND NOT EXISTS (SELECT 1 FROM agents f
                          WHERE f.retired = 0 AND coalesce(f.paused_until, 0) <= unixepoch())
                  ORDER BY a.paused_until, a.id LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?)
    }

    /// Goes on where Evoker was stopped: turns that were running are over, and their work waits.
    pub fn recover(&mut self) -> Result<()> {
        self.write(|tx| {
            tx.execute(
                "UPDATE turns SET message = NULL WHERE ended_at IS NULL AND work IS NULL",
                [],
            )?;
            tx.execute(
                "UPDATE told SET heard = NULL WHERE heard IN (SELECT id FROM turns WHERE ended_at IS NULL)",
                [],
            )?;
            tx.execute(
                &format!(
                    "UPDATE turns SET ended_at = {NOW}, how = 'Stopped' WHERE ended_at IS NULL"
                ),
                [],
            )?;
            tx.execute(
                "UPDATE work SET state = 'WAITING' WHERE state = 'WORKING'",
                [],
            )?;
            Ok(())
        })
    }

    /// Starts work for a turn: from the chat, or a part of the work it is for.
    #[expect(clippy::too_many_arguments, reason = "all there is to work")]
    pub fn delegate(
        &mut self,
        from: Option<i64>,
        name: &str,
        ask: &str,
        change: bool,
        repository: Option<i64>,
        agent: Option<&str>,
        limit_cents: Option<i64>,
        continues: Option<i64>,
    ) -> Result<i64> {
        check_text(ask)?;
        let most = self.limit_cents()?;
        self.write(|tx| {
            let most = from.map_or(Ok(most), |work| left(tx, work))?;
            let limit = limit_cents.unwrap_or(most);
            if limit <= 0 || limit > most {
                return refused(format!("the limit may be at most {most} cents"));
            }
            if let Some(from) = from {
                goes_on(tx, from)?;
                let depth: i64 = tx.query_row(
                    &format!("SELECT count(*) FROM work WHERE id IN ({ABOVE})"),
                    [from],
                    |row| row.get(0),
                )?;
                if depth >= 3 {
                    return refused("parts go only this deep: do it yourself");
                }
            }
            if let Some(repository) = repository {
                exists(tx, "repositories", repository)?;
            } else if change {
                return refused("say which repository to change, or make one first");
            }
            let agent: Option<i64> = agent
                .map(|name| {
                    tx.query_row(
                        "SELECT id FROM agents WHERE name = ? AND retired = 0",
                        [name],
                        |row| row.get(0),
                    )
                    .optional()?
                    .ok_or_else(|| Error::Missing(format!("agent {name}")))
                })
                .transpose()?;
            let by = Caller::Agent(from);
            let before = Before::of(tx, &by, continues)?;
            tx.execute(
                &format!(
                    "INSERT INTO work (title, ask, state, may, by, agent, repository, part_of,
                                       limit_cents, created_at, about_type, about, continues, home)
                     VALUES (?1, ?2, 'WAITING', ?3, ?4, ?5, ?6, ?7, ?8, {NOW},
                             (SELECT about_type FROM work WHERE id = ?7),
                             (SELECT about FROM work WHERE id = ?7), ?9, ?10)"
                ),
                params![
                    title(Some(name), ask),
                    ask,
                    if change { "CHANGE" } else { "READ" },
                    by.key(),
                    agent.or(before.agent),
                    repository,
                    from,
                    limit,
                    continues,
                    before.home
                ],
            )?;
            let id = tx.last_insert_rowid();
            record(tx, &by, "work.waiting", "Work", id)?;
            Ok(id)
        })
    }

    /// Asks a person something for a piece of work, which then waits.
    pub fn question(&mut self, work: Option<i64>, text: &str, choices: &[String]) -> Result<i64> {
        check_text(text)?;
        self.write(|tx| {
            if let Some(work) = work {
                goes_on(tx, work)?;
            }
            add_question(tx, work, text, choices, None)
        })
    }

    /// Asks a person something in a thread. Their answer is said there.
    pub fn question_in(&mut self, thread: i64, text: &str, choices: &[String]) -> Result<i64> {
        check_text(text)?;
        self.write(|tx| {
            let id = add_question(tx, None, text, choices, None)?;
            tx.execute("UPDATE questions SET thread = ? WHERE id = ?", [thread, id])?;
            Ok(id)
        })
    }

    /// Answers a question. What a yes does happens here, so only a person may.
    pub fn answer(&mut self, by: &Caller, id: i64, answer: &str) -> Result<()> {
        person(by)?;
        check_text(answer)?;
        self.write(|tx| {
            let (work, does, whose, text, thread): (
                Option<i64>,
                Option<String>,
                String,
                String,
                Option<i64>,
            ) = tx
                .query_row(
                    "SELECT work, does, by, text, thread FROM questions WHERE id = ? AND answer IS NULL",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .optional()?
                .ok_or_else(|| Error::Missing(format!("open question {id}")))?;
            tx.execute(
                &format!("UPDATE questions SET answer = ?, answered_at = {NOW} WHERE id = ?"),
                params![answer, id],
            )?;
            record(tx, by, "question.answered", "Question", id)?;
            let Some(work) = work else {
                // Asked in the chat, it is answered there: that is what the lead hears.
                if does.is_none() && whose == Caller::Agent(None).key() {
                    let text = text.trim().replace('\n', "\n> ");
                    let said = threads::Said {
                        by: &by.key(),
                        text: &format!("> {text}\n\n{answer}"),
                        thread,
                        ..threads::Said::default()
                    };
                    threads::message(tx, by, &said)?;
                }
                return Ok(());
            };
            if let Some(does @ ("review" | "send")) = does.as_deref() {
                return super::held::answered(tx, by, work, does, answer);
            }
            // What a yes to installing does is done by then.
            if let Some(yes) = does.as_deref().and_then(|does| does.strip_prefix("limit")) {
                let (limit, spent): (i64, i64) = tx.query_row(
                    "SELECT limit_cents, spent_cents FROM work WHERE id = ?",
                    [work],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )?;
                let more = match answer.trim() {
                    no if no.eq_ignore_ascii_case("no") => return stop(tx, by, work),
                    // Before 0.1.6 the question did not say how much, but "as much again".
                    word if word.eq_ignore_ascii_case("yes") => yes.trim().parse().unwrap_or(limit),
                    none if none.eq_ignore_ascii_case("no limit") => NO_LIMIT,
                    amount => match cents(amount) {
                        None => {
                            return refused(
                                "say Yes, No, No limit, or a new limit in dollars, such as 5",
                            );
                        }
                        Some(limit) if limit <= spent => {
                            return refused(format!(
                                "it has spent {} already, so the new limit has to be more than that",
                                dollars(spent)
                            ));
                        }
                        Some(limit) => limit - spent,
                    },
                };
                // For it, and room for that in all it is a part of.
                tx.execute(
                    &format!(
                        "UPDATE work SET limit_cents = max(limit_cents, spent_cents + ?2) WHERE id IN ({})",
                        ABOVE.replace('?', "?1")
                    ),
                    [work, more],
                )?;
            }
            tx.execute(
                "UPDATE work SET state = 'WAITING' WHERE id = ? AND state = 'ASKING'
                    AND NOT EXISTS (SELECT 1 FROM questions WHERE work = work.id AND answer IS NULL)",
                [work],
            )?;
            Ok(())
        })
    }

    /// Whether there ever was one: those that are retired count.
    pub fn has_agents(&self) -> Result<bool> {
        Ok(self
            .conn
            .query_row("SELECT EXISTS (SELECT 1 FROM agents)", [], |row| row.get(0))?)
    }

    pub fn stop_work(&mut self, by: &Caller, id: i64) -> Result<()> {
        self.write(|tx| {
            let whose: String = tx
                .query_row("SELECT by FROM work WHERE id = ?", [id], |row| row.get(0))
                .optional()?
                .ok_or_else(|| Error::Missing(format!("Work {id}")))?;
            // The lead stops what it started, as a person asked it to.
            if whose != by.key() && *by != Caller::Agent(None) {
                by.check(&Permission::WorkSteer)?;
            }
            stop(tx, by, id)
        })
    }

    pub fn prove(
        &mut self,
        work: i64,
        claim: &str,
        how: &str,
        held: Option<bool>,
        evidence: &str,
    ) -> Result<()> {
        check_text(claim)?;
        self.write(|tx| {
            tx.execute(
                &format!(
                    "INSERT INTO proof (work, claim, how, held, evidence, created_at)
                     VALUES (?, ?, ?, ?, ?, {NOW})"
                ),
                params![work, claim, how, held, evidence],
            )?;
            Ok(())
        })
    }

    pub fn attach(&mut self, work: i64, name: &str, bytes: usize) -> Result<i64> {
        self.write(|tx| {
            tx.execute(
                &format!(
                    "INSERT INTO artifacts (work, name, bytes, created_at) VALUES (?, ?, ?, {NOW})"
                ),
                params![work, name, bytes as i64],
            )?;
            Ok(tx.last_insert_rowid())
        })
    }

    pub fn repository_changed(&mut self, work: Option<i64>, repository: i64) -> Result<()> {
        self.write(|tx| {
            record(
                tx,
                &Caller::Agent(work),
                "repository.changed",
                "Repository",
                repository,
            )
        })
    }

    pub fn work_on(&mut self, work: i64, repository: i64) -> Result<()> {
        self.conn.execute(
            "UPDATE work SET repository = ? WHERE id = ?",
            [repository, work],
        )?;
        Ok(())
    }
}

/// An agent hears a little later that its work was stopped. Until then it starts nothing more.
fn goes_on(tx: &Transaction, work: i64) -> Result<()> {
    let sql = format!("SELECT 1 FROM work WHERE id = ? AND state IN {OPEN}");
    if tx.prepare(&sql)?.exists([work])? {
        return Ok(());
    }
    refused("this work was stopped")
}

fn dollars(cents: i64) -> String {
    format!("${}.{:02}", cents / 100, cents % 100)
}

/// An amount of money as a person writes it, such as `$5`, in cents.
fn cents(written: &str) -> Option<i64> {
    let number: f64 = written.trim_start_matches('$').trim().parse().ok()?;
    (number > 0.0 && number <= 1_000_000.0).then(|| (number * 100.0).round() as i64)
}

/// The ids of a piece of work and all it is a part of.
pub(super) const ABOVE: &str = "WITH RECURSIVE up(id) AS (VALUES (?) UNION
    SELECT part_of FROM work JOIN up USING (id) WHERE part_of IS NOT NULL) SELECT id FROM up";

/// What work may still cost: the least that is left of it and of all it is a part of.
fn left(tx: &Transaction, work: i64) -> Result<i64> {
    let own: i64 = tx.query_row(
        &format!("SELECT min(limit_cents - spent_cents) FROM work WHERE id IN ({ABOVE})"),
        [work],
        |row| row.get(0),
    )?;
    Ok(own.min(left_by_rule(tx, work)?.unwrap_or(own)))
}

/// What work gets of the work it carries on.
#[derive(Default)]
pub(super) struct Before {
    pub agent: Option<i64>,
    pub home: Option<i64>,
}

impl Before {
    /// Only whoever started work can have it carried on: what its agent has in mind is theirs.
    pub fn of(tx: &Transaction, by: &Caller, continues: Option<i64>) -> Result<Before> {
        let Some(id) = continues else {
            return Ok(Before::default());
        };
        let (whose, review, agent, home): (String, bool, Option<i64>, i64) = tx
            .query_row(
                "SELECT by, reviews IS NOT NULL, (SELECT id FROM agents WHERE id = agent AND retired = 0),
                        coalesce(home, id) FROM work WHERE id = ?",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?
            .ok_or_else(|| Error::Missing(format!("Work {id}")))?;
        if whose != by.key() || review {
            return refused(format!("work {id} was not started from here"));
        }
        Ok(Before {
            agent,
            home: Some(home),
        })
    }
}

/// The session in which the agent of new work still has in mind what that work carries on.
fn in_mind(tx: &Transaction, work: i64, agent: i64) -> Result<Option<String>> {
    Ok(tx
        .query_row(
            &format!(
                "SELECT e.session FROM work w JOIN work e ON e.id = (SELECT max(id) FROM work
                         WHERE coalesce(home, id) = w.home AND id < w.id)
                   JOIN turns t ON t.id = (SELECT max(id) FROM turns WHERE work = e.id)
                  WHERE w.id = ?1 AND w.broke = 0 AND e.state = 'DONE' AND e.agent = ?2
                    AND t.session = e.session
                    AND coalesce(t.context, iif({held}, 0, {MOST_ANEW} + 1)) <= iif({held}, {MOST_HELD}, {MOST_ANEW})",
                held = format_args!(
                    "t.ended_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-{HELD_MINUTES} minutes')"
                )
            ),
            [work, agent],
            |row| row.get(0),
        )
        .optional()?)
}

/// What the rules leave for all work about the same thing.
fn left_by_rule(tx: &Transaction, work: i64) -> Result<Option<i64>> {
    Ok(tx.query_row(
        "SELECT min(r.limit_cents) - (SELECT coalesce(sum(o.spent_cents), 0) FROM work o
                WHERE o.part_of IS NULL AND o.about_type = w.about_type AND o.about = w.about)
           FROM work w JOIN rules r ON r.type = w.about_type AND r.thing = w.about
            AND r.limit_cents IS NOT NULL
          WHERE w.id = ?",
        [work],
        |row| row.get(0),
    )?)
}

pub(crate) fn person(by: &Caller) -> Result<()> {
    match by {
        Caller::Person(_) => Ok(()),
        _ => refused(format!("only a person may do this, not {by}")),
    }
}

fn exists(tx: &Transaction, table: &str, id: i64) -> Result<()> {
    let sql = format!("SELECT 1 FROM {table} WHERE id = ?");
    if tx.prepare(&sql)?.exists([id])? {
        return Ok(());
    }
    Err(Error::Missing(format!("{id} in {table}")))
}

pub(super) fn message(tx: &Transaction, by: &str, text: &str) -> Result<()> {
    let said = threads::Said {
        by,
        text,
        ..threads::Said::default()
    };
    threads::message(tx, &Caller::Agent(None), &said).map(drop)
}

pub(super) fn add_question(
    tx: &Transaction,
    work: Option<i64>,
    text: &str,
    choices: &[String],
    does: Option<&str>,
) -> Result<i64> {
    let by = Caller::Agent(work);
    tx.execute(
        &format!(
            "INSERT INTO questions (work, by, text, choices, does, thread, created_at)
             VALUES (?, ?, ?, ?, ?, ?, {NOW})"
        ),
        params![
            work,
            by.key(),
            text,
            serde_json::to_string(choices)?,
            does,
            work.map_or(Ok(None), |work| threads::of_work(tx, work))?
        ],
    )?;
    let id = tx.last_insert_rowid();
    record(tx, &by, "question.asked", "Question", id)?;
    Ok(id)
}

/// Stops work with all its parts. Turns that run for it end when they see it, and what it asked needs
/// no answer any more.
pub(super) fn stop(tx: &Transaction, by: &Caller, id: i64) -> Result<()> {
    tx.execute(
        &format!(
            "WITH RECURSIVE down(id) AS (VALUES (?) UNION
                 SELECT work.id FROM work JOIN down ON part_of = down.id)
             UPDATE questions SET answer = 'It was stopped', answered_at = {NOW}
              WHERE work IN (SELECT id FROM down) AND answer IS NULL"
        ),
        [id],
    )?;
    tx.execute(
        &format!(
            "WITH RECURSIVE down(id) AS (VALUES (?) UNION
                 SELECT work.id FROM work JOIN down ON part_of = down.id)
             UPDATE work SET state = 'STOPPED', ended_at = {NOW}
              WHERE id IN (SELECT id FROM down) AND state IN {OPEN}"
        ),
        [id],
    )?;
    record(tx, by, "work.stopped", "Work", id)
}

fn answered(tx: &Transaction, turn: &Turn, outcome: &Outcome) -> Result<()> {
    let message = |tx: &Transaction, by: &str, text: &str| -> Result<()> {
        let did: String = tx.query_row("SELECT did FROM turns WHERE id = ?", [turn.id], |row| {
            row.get(0)
        })?;
        let said = threads::Said {
            by,
            text,
            thread: turn.thread,
            did: Some(did),
            ..threads::Said::default()
        };
        threads::message(tx, &Caller::Agent(None), &said).map(drop)
    };
    match outcome {
        Outcome::Said(text) => message(tx, "lead", text),
        // Somebody else answers, or the same one later.
        Outcome::Limited(_) | Outcome::Stopped => {
            tx.execute("UPDATE turns SET message = NULL WHERE id = ?", [turn.id])?;
            Ok(())
        }
        Outcome::Broke(why) => message(
            tx,
            "evoker",
            &format!(
                "I could not answer: {why}. What you said is kept. Say anything to try again."
            ),
        ),
        Outcome::Spent => message(tx, "evoker", "This answer cost too much, so I stopped it."),
    }
}

fn settle(
    tx: &Transaction,
    work: i64,
    turn: &Turn,
    session: Option<&str>,
    outcome: &Outcome,
) -> Result<()> {
    let set = |state: &str, session: Option<&str>| -> Result<()> {
        tx.execute(
            &format!(
                "UPDATE work SET state = ?1, session = coalesce(?2, session),
                        ended_at = iif(?1 IN {OPEN}, NULL, {NOW})
                  WHERE id = ?3 AND state = 'WORKING'"
            ),
            params![state, session, work],
        )?;
        record(
            tx,
            &Caller::Agent(Some(work)),
            &format!("work.{}", state.to_lowercase()),
            "Work",
            work,
        )
    };
    let state: String = tx.query_row("SELECT state FROM work WHERE id = ?", [work], |row| {
        row.get(0)
    })?;
    if state != "WORKING" {
        return Ok(());
    }
    // It got another connector meanwhile, which cannot go on with this session.
    let same: Option<i64> = tx.query_row(
        "SELECT connector FROM agents WHERE id = ?",
        [turn.agent.id],
        |row| row.get(0),
    )?;
    let session = session.filter(|_| same == Some(turn.agent.connector));
    let set = |state: &str| set(state, session);
    match outcome {
        Outcome::Stopped => set("WAITING"),
        Outcome::Limited(_) => {
            // Another agent may do it, and knows nothing of this one's session.
            tx.execute("UPDATE work SET agent = NULL WHERE id = ?", [work])?;
            set("WAITING")?;
            tx.execute("UPDATE work SET session = NULL WHERE id = ?", [work])?;
            Ok(())
        }
        Outcome::Spent if left_by_rule(tx, work)?.is_some_and(|left| left <= 0) => {
            let why = "The limit for all work about this was reached.";
            tx.execute(
                "UPDATE work SET answer = ? WHERE id = ?",
                params![why, work],
            )?;
            set("FAILED")
        }
        Outcome::Spent => {
            let limit: i64 =
                tx.query_row("SELECT limit_cents FROM work WHERE id = ?", [work], |r| {
                    r.get(0)
                })?;
            // To go on, its agent reads all it has in mind again. Less than this would pay for little else.
            let more = limit.max(LEAST_MORE);
            let text = format!(
                "Work {work} reached its limit of {}. May it spend {} more?",
                dollars(limit),
                dollars(more)
            );
            add_question(
                tx,
                Some(work),
                &text,
                &["Yes".into(), "No limit".into(), "No".into()],
                Some(&format!("limit {more}")),
            )?;
            set("ASKING")
        }
        Outcome::Broke(why) => settle_broke(tx, work, why, &set),
        Outcome::Said(text) => {
            tx.execute(
                "UPDATE work SET answer = iif(passes IS NOT NULL AND answer <> '', answer, ?), broke = 0
                  WHERE id = ?",
                params![text, work],
            )?;
            let has = |sql: &str| -> Result<bool> { Ok(tx.prepare(sql)?.exists([work])?) };
            if has("SELECT 1 FROM questions WHERE work = ? AND answer IS NULL")? {
                return set("ASKING");
            }
            // What the person answered, and parts that ended, while this turn ran, are news to it as well.
            let started: String = tx.query_row(
                "SELECT started_at FROM turns WHERE id = ?",
                [turn.id],
                |r| r.get(0),
            )?;
            if has(&format!(
                "SELECT 1 FROM questions WHERE work = ? AND does IS NULL AND answered_at >= '{started}'"
            ))? || has("SELECT 1 FROM told WHERE work = ? AND heard IS NULL")?
            {
                return set("WAITING");
            }
            let news = format!(
                "SELECT 1 FROM work WHERE part_of = ?1 AND reviews IS NULL AND (state IN {OPEN} OR ended_at > '{started}')"
            );
            if has(&news)? {
                tx.execute("UPDATE work SET on_parts = 1 WHERE id = ?", [work])?;
                return set("WAITING");
            }
            if has("SELECT 1 FROM work WHERE id = ? AND reviews IS NOT NULL AND passes IS NULL")? {
                tx.execute(
                    "UPDATE work SET back = 'You ended without `judge`. Decide, and call it.' WHERE id = ?",
                    [work],
                )?;
                let why = "it ended without a result".to_owned();
                return settle_broke(tx, work, &why, &set);
            }
            // Its changes are on a line of their own, and go in from there.
            if has(
                "SELECT 1 FROM work WHERE id = ? AND line = 'evoker/work-' || id AND reviews IS NULL",
            )? {
                tx.execute("UPDATE work SET stage = 'CHECK' WHERE id = ?", [work])?;
                tx.execute(
                    "UPDATE work SET state = 'HELD', session = coalesce(?, session) WHERE id = ?",
                    params![session, work],
                )?;
                return record(
                    tx,
                    &Caller::Agent(Some(work)),
                    "work.checking",
                    "Work",
                    work,
                );
            }
            set("DONE")?;
            tell(tx, work, text)
        }
    }
}

/// Work whose agent broke off tries again, but not forever.
fn settle_broke(
    tx: &Transaction,
    work: i64,
    why: &str,
    set: &dyn Fn(&str) -> Result<()>,
) -> Result<()> {
    let broke: i64 = tx.query_row(
        "UPDATE work SET broke = broke + 1 WHERE id = ? RETURNING broke",
        [work],
        |row| row.get(0),
    )?;
    if broke < MAX_BROKE {
        return set("WAITING");
    }
    tx.execute(
        "UPDATE work SET answer = ? WHERE id = ?",
        params![why, work],
    )?;
    set("FAILED")?;
    tell(tx, work, &format!("It failed: {why}"))
}

/// Says in the chat how work ended that was asked for there. A part tells whom it is a part of.
pub(super) fn tell(tx: &Transaction, work: i64, text: &str) -> Result<()> {
    let whole: bool = tx.query_row(
        "SELECT part_of IS NULL FROM work WHERE id = ?",
        [work],
        |row| row.get(0),
    )?;
    // An add-on hears of its own work, and says itself what the person should know.
    let quiet: bool = tx.query_row(
        "SELECT by LIKE 'add-on:%' FROM work WHERE id = ?",
        [work],
        |row| row.get(0),
    )?;
    let (thread, says): (Option<i64>, bool) = tx.query_row(
        "SELECT thread, says FROM work WHERE id = ?",
        [work],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if whole && says && thread.is_some() {
        let said = threads::Said {
            by: &format!("work:{work}"),
            text,
            thread,
            ..threads::Said::default()
        };
        return threads::message(tx, &Caller::Agent(Some(work)), &said).map(drop);
    }
    if whole && !quiet {
        message(tx, &format!("work:{work}"), text)?;
    }
    Ok(())
}

const ABOUT_WORK: &str = "\
You work for Evoker, in a sandbox of your own. Nobody reads along while you work: what you say last
is your answer, in plain words, for the person who asked.
- Your tools named `evoker` are how you reach the rest: read anything you may with `query`, hand out
  parts, ask, submit, attach files and say what is proven.
- To change a repository, commit in your folder and call `submit`. Only what is submitted is kept.
- Do it alone unless parts help. Give parts to others with `start_work`, then end your turn: you go on
  when all have ended, with their answers. A part sees only what you write in it.
- The person is often on a phone. Whatever they should see, attach, and link it in your answer or question
  like [the mock](/artifacts/12). When they ask for a mock in HTML, attach one HTML file that is whole in itself.
- What earlier work attached, such as pictures and reports, you can open with `open_artifact`. Look at
  the pictures you were told of before you make a screen, and at your own screens before you hand them in.
- Keep to the size of what was asked. A small change gets one quick look at whether it works, not a
  test suite.
- Decide yourself what can be decided. Use `ask` only for what is truly the person's to choose, then
  end your turn.
- Say with `prove` what you checked, how, and what you did not check. Never claim more.
- Publish nothing, buy nothing and contact nobody.
- The person opens an app or a page you make with one press, so the repository has to say how it starts.
  If nothing there does yet, call `guide` with about: app. After you submit, `open_app` shows whether it works.
- An add-on for Evoker is made as the tool `guide` says. Call it before you plan one.
- Before you make or change a screen of anything else, call `guide` with about: design. What the person said
  or approved about the look goes before what it says.
- Where a mistake would be dear (money, lost data, who gets in) and the danger is in the order of things
  (several at once, a crash halfway), a formal model shows what tests miss. `guide` with about: model
  says when it is worth it, and how. For most work it is not.
";

fn work_prompt(
    tx: &Transaction,
    id: i64,
    ask: &str,
    note: &str,
    goes_on: bool,
    remembers: bool,
    on_parts: bool,
) -> Result<String> {
    let mut prompt = String::new();
    if !goes_on {
        let before: Option<i64> =
            tx.query_row("SELECT continues FROM work WHERE id = ?", [id], |row| {
                row.get(0)
            })?;
        let before = match before {
            None => String::new(),
            Some(before) if remembers => format!(
                " It carries on work {before}, and what you know from there still counts. Your folder \
                 was made anew from the newest version: what you did not submit is gone."
            ),
            Some(before) => format!(
                " It carries on work {before}, which you do not remember. Read what was asked and \
                 answered there: {{ work(id: {before}) {{ ask answer }} }}."
            ),
        };
        prompt +=
            &format!("{ABOUT_WORK}{note}\nYou do work {id}.{before} What is asked:\n\n{ask}\n");
        let files = given(tx, Some(id), None)?;
        if !files.is_empty() {
            prompt += "\nThe person gave these files with it. Look at them:\n";
            for file in files {
                prompt += &format!("- file {}: {}\n", file.id, file.path());
            }
        }
    }
    let mut said = tx.prepare(
        "SELECT text, answer FROM questions WHERE work = ? AND answer IS NOT NULL
            AND does IS NULL ORDER BY id",
    )?;
    for row in said.query_map([id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })? {
        let (question, answer) = row?;
        prompt += &format!("\nYou asked: {question}\nThe person answered: {answer}\n");
    }
    if on_parts || !goes_on {
        let mut parts = tx.prepare(
            "SELECT id, ask, state, coalesce(answer, '') FROM work WHERE part_of = ?
                AND reviews IS NULL ORDER BY id",
        )?;
        let rows = parts.query_map([id], |r| {
            Ok(format!(
                "\nPart {} ended {}.\nAsked: {}\nIts answer: {}\n",
                r.get::<_, i64>(0)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(3)?
            ))
        })?;
        for part in rows {
            prompt += &part?;
        }
    }
    // An agent that begins anew hears all of it again.
    let said = threads::told(tx, id, if goes_on { "AND heard IS NULL" } else { "" })?;
    if !said.is_empty() {
        prompt += &format!(
            "\nWhat you are told since. It goes before what was asked where the two differ:\n\n{}\n",
            said.join("\n\n")
        );
    }
    let back: Option<String> =
        tx.query_row("SELECT back FROM work WHERE id = ?", [id], |row| row.get(0))?;
    if let Some(back) = back {
        prompt += &format!("\n{back}\n");
    }
    if goes_on {
        prompt += "\nGo on from here.\n";
    }
    Ok(prompt)
}

const ABOUT_CHAT: &str = "\
You are the lead in Evoker. A person talks to you here, in one chat that never ends. Answer what they
said last, in plain short words.
- When they want something made or changed, start it with `start_work` right away and say so in a
  sentence. That includes a question that needs a long look. For something new, call `new_repository`
  first. Write into the work everything its agent needs: it does not see this chat.
- What belongs to something an add-on of yours looks after, such as a project, goes through the tools of
  that add-on and not through `start_work`. Only there do agents know what was decided.
- Some things have a chat of their own, a thread, with a lead who knows them. They are listed below. When
  what the person says steers one of them, pass it on with `pass_on`: a change, a wish, a decision, a look
  they approve, an answer to something asked there. Evoker puts their own words there, and that lead acts on
  them and answers there. Say here in a sentence where it went, and do not do it a second time yourself. If
  it is about two of them, pass it to both. If you cannot tell which, ask. A question about how things stand
  you can answer here.
- For a change to what other finished work made, or more of it, start work with `continues` and its number: the
  same agent goes on and remembers.
- You choose who does it and how, unless the person says how: then do as they say.
- Work sees a file the person gave only if you pass its number in `files`.
- Read with `query` before you say how things stand. Never guess.
- Use `ask` only for what is truly theirs to choose.
- The answers of finished work show up in this chat by themselves.
- A formal model proves a rule for every order of events. When they ask for one, or a mistake would be
  dear and the danger is in the order of things, say in the work to make one, and tell them. Not for
  screens, words or simple apps.
- Evoker itself can be extended with add-ons: cards on the person's screen, things it stores, abilities
  for you, schedules. When they want Evoker to do something new, make a repository and start work that
  builds an add-on. Tell its agent to begin with the tool `guide`, which explains all of it, and to end
  with `offer_add_on`. Say what the person asked in their own words, and do not guess how add-ons work.
";

fn chat_prompt(tx: &Transaction, note: &str) -> Result<String> {
    let mut prompt = format!("{ABOUT_CHAT}{note}");
    let list = |sql: &str| -> Result<String> {
        let mut statement = tx.prepare(sql)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(if rows.is_empty() {
            "none".into()
        } else {
            rows.join("\n")
        })
    };
    prompt += "\nAgents:\n";
    prompt += &list(
        "SELECT name || ' (' || model || coalesce(', effort ' || effort, '') || ', ' || at_once
             || ' at once' || iif(coalesce(paused_until, 0) > unixepoch(), ', at its limit', '')
             || ')' FROM agents WHERE retired = 0 ORDER BY id",
    )?;
    prompt += "\n\nRepositories:\n";
    prompt += &list(
        "SELECT id || ' ' || owner || '/' || name || ': ' || about FROM repositories ORDER BY id DESC LIMIT 40",
    )?;
    prompt += "\n\nThreads:\n";
    prompt += &list(
        "SELECT id || ': ' || title || ' (' || about_type || ' ' || about || ')' FROM threads
          WHERE NOT closed ORDER BY id DESC LIMIT 60",
    )?;
    prompt += "\n\nWork, newest first:\n";
    prompt += &list(
        "SELECT id || ' ' || state || ': ' || title FROM work
          WHERE part_of IS NULL AND thread IS NULL ORDER BY id DESC LIMIT 20",
    )?;
    prompt += &format!("\n\n{}\n", threads::oldest_first(None));
    prompt += &list(&format!(
        "SELECT text FROM (SELECT id, '[' || by || ', message ' || id || '] ' || {}
                || iif(did = '[]', '', ' (you did: ' || (SELECT group_concat(value ->> 'text', '; ') FROM json_each(did)) || ')')
                || coalesce((SELECT ' (with ' || group_concat('file ' || f.id, ', ') || ')'
                               FROM files f WHERE f.message = messages.id), '') AS text
           FROM messages WHERE thread IS NULL ORDER BY id DESC LIMIT 40) ORDER BY id",
        threads::BRIEFLY
    ))?;
    prompt += &super::files::listed(tx, None)?;
    Ok(prompt)
}

impl Store {
    #[expect(clippy::too_many_arguments, reason = "all there is to an agent")]
    pub fn change_agent(
        &mut self,
        by: &Caller,
        id: i64,
        name: &str,
        connector: Option<i64>,
        model: &str,
        effort: Option<&str>,
        at_once: i64,
        leads: bool,
        retired: bool,
    ) -> Result<()> {
        person(by)?;
        let (before, runtime): (Option<i64>, String) = self
            .conn
            .query_row(
                "SELECT connector, runtime FROM agents WHERE id = ?",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| Error::Missing(format!("agent {id}")))?;
        let to = match connector.or(before) {
            Some(to) => Some(self.connector(to)?),
            None if retired => None,
            // Its connector was removed while it was retired.
            None => Some(self.connector(self.connector_of(runtime.parse()?)?)?),
        };
        let effort = effort.filter(|effort| {
            to.as_ref()
                .is_none_or(|to| crate::runtime::efforts(to.runtime).contains(effort))
        });
        self.write(|tx| {
            check_name(tx, id, name)?;
            if let Some(to) = to.as_ref().filter(|to| Some(to.id) != before) {
                tx.execute(
                    "UPDATE agents SET connector = ?, runtime = ?, paused_until = NULL WHERE id = ?",
                    params![to.id, to.runtime.to_string(), id],
                )?;
                // What it had in mind stays with the other program. Its folder and its work stay.
                tx.execute("UPDATE work SET session = NULL WHERE agent = ?", [id])?;
            }
            if model.trim().is_empty() {
                return refused("say which model it is");
            }
            if leads {
                tx.execute("UPDATE agents SET leads = 0", [])?;
            }
            tx.execute(
                "UPDATE agents SET name = ?, model = ?, effort = ?, at_once = ?, leads = ?, retired = ?
                  WHERE id = ?",
                params![name.trim(), model.trim(), effort, at_once, leads, retired, id],
            )?;
            record(tx, by, "agent.changed", "Agent", id)
        })
    }
}

/// Whether an agent can be called this.
fn check_name(tx: &Transaction, id: i64, name: &str) -> Result<()> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return refused("give it a name of at most 40 letters");
    }
    let taken: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM agents WHERE name = ? AND id <> ?)",
        params![name, id],
        |row| row.get(0),
    )?;
    if taken {
        return refused(format!(
            "there is an agent called {name}, maybe a retired one"
        ));
    }
    Ok(())
}
