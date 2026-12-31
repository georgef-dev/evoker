//! Work that is done, but not in yet: its proof is looked at, others review it, whoever set the rule
//! for it lets it go on, and then its changes go in. `crate::landing` moves it along.

use rusqlite::{OptionalExtension, Transaction, params};

use super::work::{ABOVE, NO_LIMIT, OPEN, add_question, person, stop, tell};
use super::{NOW, Store, check_text, record};
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};

/// After it was sent back so often, the person is asked.
const ROUNDS: i64 = 3;
const TAKE_IT: &str = "Take it as it is";
const AGAIN: &str = "Let it try again";
pub const SEND_AGAIN: &str = "Try again";

/// What must be so before the changes of some work go in.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Needs {
    /// The agents that review it, and all must let it pass.
    pub reviewers: Vec<i64>,
    /// The kinds of proof it needs.
    pub proof: Vec<String>,
    /// Whether whoever set the rule must let it go on.
    pub hold: bool,
}

#[derive(Debug)]
pub struct Held {
    pub id: i64,
    pub stage: String,
    pub title: String,
    pub answer: String,
    pub repository: i64,
    pub line: String,
    /// The version this is about.
    pub tip: Option<String>,
    /// What is decided counts only for the round it was looked at in: `core/tla/Landing.tla`.
    pub round: i64,
}

/// A change as it stands, for who wants to try it.
#[derive(Debug)]
pub struct Change {
    pub repository: i64,
    pub title: String,
    /// Where it is until it goes in.
    pub line: Option<String>,
    /// Whether it is still to go in, or its work goes on.
    pub open: bool,
    /// Whether it is done, and looked at.
    pub held: bool,
    /// Whether it waits for a word.
    pub waits: bool,
}

/// One review of the round that runs.
#[derive(Debug)]
pub struct Review {
    pub agent: String,
    pub open: bool,
    pub passes: Option<bool>,
    pub said: String,
}

impl Store {
    /// The work that can be moved along now.
    pub fn held(&self) -> Result<Vec<Held>> {
        Ok(self
            .conn
            .prepare_cached(
                "SELECT id, stage, title, coalesce(answer, ''), repository, line, tip, rounds FROM work
                  WHERE state = 'HELD' AND stage <> 'HOLD' ORDER BY id",
            )?
            .query_map([], |row| {
                Ok(Held {
                    id: row.get(0)?,
                    stage: row.get(1)?,
                    title: row.get(2)?,
                    answer: row.get(3)?,
                    repository: row.get(4)?,
                    line: row.get(5)?,
                    tip: row.get(6)?,
                    round: row.get(7)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn change(&self, work: i64) -> Result<Change> {
        self.conn
            .query_row(
                &format!(
                    "SELECT coalesce(repository, 0), title, line, state IN {OPEN}, state = 'HELD',
                            state = 'HELD' AND stage IS 'HOLD' FROM work WHERE id = ?"
                ),
                [work],
                |row| {
                    Ok(Change {
                        repository: row.get(0)?,
                        title: row.get(1)?,
                        line: row.get(2)?,
                        open: row.get(3)?,
                        held: row.get(4)?,
                        waits: row.get(5)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| Error::Missing(format!("Work {work}")))
    }

    /// The change an agent looks at: the one its work reviews, or its own. None is the newest version.
    pub fn looks_at(&self, work: i64) -> Result<Option<i64>> {
        Ok(self
            .conn
            .query_row(
                "SELECT coalesce(reviews, iif(line IS NULL, NULL, id)) FROM work WHERE id = ?",
                [work],
                |row| row.get(0),
            )
            .optional()?
            .flatten())
    }

    pub fn needs(&self, work: i64) -> Result<Needs> {
        needs(&self.conn, work)
    }

    /// Which kinds of proof some work and its parts still lack.
    pub fn lacks(&self, work: i64, kinds: &[String]) -> Result<Vec<String>> {
        let mut there = self.conn.prepare(
            "WITH RECURSIVE down(id) AS (VALUES (?1) UNION
                 SELECT work.id FROM work JOIN down ON part_of = down.id)
             SELECT 1 FROM proof WHERE work IN (SELECT id FROM down) AND how = ?2 AND held = 1",
        )?;
        let mut lacks = Vec::new();
        for kind in kinds {
            if !there.exists(params![work, kind])? {
                lacks.push(kind.clone());
            }
        }
        Ok(lacks)
    }

    /// Notes which version is looked at from here on.
    pub fn look_at(&mut self, work: i64, round: i64, tip: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE work SET tip = ? WHERE id = ? AND state = 'HELD' AND rounds = ?",
            params![tip, work, round],
        )?;
        Ok(())
    }

    fn step(&mut self, work: i64, round: i64, stage: &str, what: &str) -> Result<()> {
        self.write(|tx| {
            let there = tx.execute(
                "UPDATE work SET stage = ? WHERE id = ? AND state = 'HELD' AND rounds = ?",
                params![stage, work, round],
            )?;
            if there > 0 {
                record(tx, &Caller::Agent(Some(work)), what, "Work", work)?;
            }
            Ok(())
        })
    }

    /// Its proof and its reviews are good: it goes in, or waits for a word.
    pub fn passed(&mut self, work: i64, round: i64) -> Result<()> {
        if self.needs(work)?.hold {
            self.step(work, round, "HOLD", "work.held")
        } else {
            self.step(work, round, "LAND", "work.landing")
        }
    }

    /// Has other agents look at what some work changed.
    pub fn review(&mut self, work: i64, rounds: i64, by: &[i64]) -> Result<()> {
        self.write(|tx| {
            let found: Option<(String, String, String)> = tx
                .query_row(
                    "SELECT ask, coalesce(answer, ''), title FROM work
                      WHERE id = ? AND state = 'HELD' AND rounds = ?",
                    [work, rounds],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()?;
            let Some((ask, answer, title)) = found else {
                return Ok(());
            };
            let before: Option<String> = tx
                .query_row(
                    "SELECT group_concat(answer, char(10)) FROM work
                      WHERE reviews = ? AND passes = 0 AND rounds = ? - 1",
                    [work, rounds],
                    |row| row.get(0),
                )
                .optional()?
                .flatten();
            let before = before.map_or_else(String::new, |before| {
                format!("\nThe review before sent it back for this. See first whether it is right now:\n{before}\n\n\
                         If you did that review and remember it, look only at this and at what changed \
                         since. Do not go over the rest again.\n")
            });
            let look_at: Option<String> = tx
                .query_row(
                    "SELECT r.look_at FROM work w JOIN rules r ON r.type = w.about_type AND r.thing = w.about
                      WHERE w.id = ?",
                    [work],
                    |row| row.get(0),
                )
                .optional()?
                .flatten();
            let look_at = look_at.map_or_else(String::new, |text| {
                format!("What to look at as well:\n{text}\n\n")
            });
            let text = format!(
                "Review a change that another agent made, before it goes in. Look for what is really \
                 wrong: it does not do what was asked, it breaks something, or it is not safe. Leave \
                 out taste and small things: each round costs the person money.\n\n\
                 Your folder has the change. `git diff origin/main...HEAD` shows it. Run it, or its \
                 tests, where that tells you something. If it is something the person opens, such as an \
                 app or a page, start it with the tool `open_app` and use what changed as they would: it \
                 has the change, and a copy of their data. What does not start there, they cannot open: send that back. \
                 You change nothing. The change is work \
                 {work}: `query` finds what it attached, and `open_artifact` opens it.\n\n\
                 {look_at}\
                 End with the tool `judge`. Then say in one or two sentences what you found.\n\n\
                 What was asked:\n{ask}\n\nWhat its agent says it did:\n{answer}\n{before}"
            );
            for agent in by {
                // The same reviewer goes on with what it has in mind of the round before.
                let (last, home): (Option<i64>, Option<i64>) = tx
                    .query_row(
                        "SELECT id, coalesce(home, id) FROM work
                          WHERE reviews = ? AND agent = ? ORDER BY id DESC LIMIT 1",
                        [work, *agent],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .optional()?
                    .unwrap_or_default();
                // It draws from what the work may cost. A limit of its own would be what the work happened to leave.
                tx.execute(
                    &format!(
                        "INSERT INTO work (title, ask, state, may, by, agent, repository, part_of,
                                           limit_cents, created_at, about_type, about, line, reviews, rounds,
                                           continues, home, paid_type, paid)
                         SELECT ?2, ?3, 'WAITING', 'READ', by,
                                (SELECT id FROM agents WHERE id = ?4 AND retired = 0),
                                repository, id, {NO_LIMIT}, {NOW},
                                about_type, about, line, id, rounds, ?5, ?6, paid_type, paid
                           FROM work WHERE id = ?1"
                    ),
                    params![work, format!("Review: {title}"), text, agent, last, home],
                )?;
                let id = tx.last_insert_rowid();
                record(tx, &Caller::Agent(Some(work)), "work.waiting", "Work", id)?;
            }
            tx.execute("UPDATE work SET stage = 'REVIEW' WHERE id = ?", [work])?;
            record(tx, &Caller::Agent(Some(work)), "work.reviewing", "Work", work)
        })
    }

    /// The reviews of the round that runs.
    pub fn reviews(&self, work: i64) -> Result<Vec<Review>> {
        Ok(self
            .conn
            .prepare(&format!(
                "SELECT coalesce(a.name, 'An agent'), r.state IN {OPEN}, r.passes, coalesce(r.answer, '')
                   FROM work r JOIN work w ON w.id = r.reviews AND w.rounds = r.rounds
                   LEFT JOIN agents a ON a.id = r.agent WHERE w.id = ? ORDER BY r.id"
            ))?
            .query_map([work], |row| {
                Ok(Review {
                    agent: row.get(0)?,
                    open: row.get(1)?,
                    passes: row.get(2)?,
                    said: row.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?)
    }

    /// What a reviewer decides.
    pub fn judge(&mut self, work: i64, passes: bool, findings: &str) -> Result<()> {
        if !passes {
            check_text(findings)?;
        }
        let done = self.conn.execute(
            "UPDATE work SET passes = ?, answer = ? WHERE id = ? AND reviews IS NOT NULL",
            params![passes, findings, work],
        )?;
        if done == 0 {
            return refused("only a review judges");
        }
        Ok(())
    }

    /// Whether the person was asked this and has not answered.
    pub fn is_open(&self, question: i64) -> Result<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM questions WHERE id = ? AND answer IS NULL)",
            [question],
            |row| row.get(0),
        )?)
    }

    /// Whether this work is a review.
    pub fn is_review(&self, work: Option<i64>) -> Result<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM work WHERE id = ? AND reviews IS NOT NULL)",
            [work],
            |row| row.get(0),
        )?)
    }

    /// Has its agent go on. After some rounds the person is asked instead.
    pub fn send_back(&mut self, work: i64, round: i64, why: &str) -> Result<()> {
        self.write(|tx| {
            let rounds: Option<i64> = tx
                .query_row(
                    "UPDATE work SET back = ?, rounds = rounds + 1, state = 'WAITING', stage = NULL
                      WHERE id = ? AND state = 'HELD' AND rounds = ? RETURNING rounds",
                    params![why, work, round],
                    |row| row.get(0),
                )
                .optional()?;
            let Some(rounds) = rounds else { return Ok(()) };
            if rounds % ROUNDS != 0 {
                return record(tx, &Caller::Agent(Some(work)), "work.waiting", "Work", work);
            }
            ask(
                tx,
                work,
                &format!("This was sent back {rounds} times, and is still not right:\n\n{why}"),
                &[TAKE_IT, AGAIN, "Stop it"],
                "review",
            )
        })
    }

    /// Asks the person what is to become of held work.
    pub fn ask_held(
        &mut self,
        work: i64,
        round: i64,
        text: &str,
        choices: &[&str],
        does: &str,
    ) -> Result<()> {
        self.write(|tx| {
            let there = tx
                .prepare("SELECT 1 FROM work WHERE id = ? AND state = 'HELD' AND rounds = ?")?
                .exists([work, round])?;
            if !there {
                return Ok(());
            }
            ask(tx, work, text, choices, does)
        })
    }

    /// Its changes are in.
    pub fn landed(&mut self, work: i64, link: Option<&str>) -> Result<()> {
        self.write(|tx| {
            let answer: Option<String> = tx
                .query_row(
                    &format!(
                        "UPDATE work SET state = 'DONE', stage = NULL, ended_at = {NOW},
                                link = coalesce(?, link)
                          WHERE id = ? AND state = 'HELD' RETURNING coalesce(answer, '')"
                    ),
                    params![link, work],
                    |row| row.get(0),
                )
                .optional()?;
            let Some(mut answer) = answer else {
                return Ok(());
            };
            record(tx, &Caller::Agent(Some(work)), "work.done", "Work", work)?;
            if let Some(link) = link {
                answer += &format!("\n\n[See the pull request]({link})");
            }
            tell(tx, work, &answer)
        })
    }

    /// Lets held work go on.
    pub fn release(&mut self, by: &Caller, work: i64) -> Result<()> {
        self.write(|tx| {
            may_steer(tx, by, work)?;
            let there = tx.execute(
                "UPDATE work SET stage = 'LAND' WHERE id = ? AND state = 'HELD' AND stage = 'HOLD'",
                [work],
            )?;
            if there == 0 {
                return refused("it does not wait for a word");
            }
            record(tx, by, "work.landing", "Work", work)
        })
    }

    /// Has the agent of held work do more to it.
    pub fn send_back_by(&mut self, by: &Caller, work: i64, why: &str) -> Result<()> {
        check_text(why)?;
        self.write(|tx| {
            may_steer(tx, by, work)?;
            take_back(tx, by, work, Some(why))
        })
    }
}

/// Held work goes back to its agent.
pub(super) fn take_back(tx: &Transaction, by: &Caller, work: i64, why: Option<&str>) -> Result<()> {
    let there = tx.execute(
        "UPDATE work SET state = 'WAITING', stage = NULL, back = ? WHERE id = ? AND state = 'HELD'",
        params![why, work],
    )?;
    if there == 0 {
        return refused("only work that is held can be sent back");
    }
    let reviews: Vec<i64> = tx
        .prepare(&format!(
            "SELECT id FROM work WHERE reviews = ? AND state IN {OPEN}"
        ))?
        .query_map([work], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for review in reviews {
        stop(tx, by, review)?;
    }
    // What was reviewed is not what comes.
    tx.execute("UPDATE work SET rounds = rounds + 1 WHERE id = ?", [work])?;
    record(tx, by, "work.waiting", "Work", work)
}

pub(super) fn may_steer(tx: &Transaction, by: &Caller, work: i64) -> Result<()> {
    let whose: String = tx
        .query_row("SELECT by FROM work WHERE id = ?", [work], |row| row.get(0))
        .optional()?
        .ok_or_else(|| Error::Missing(format!("Work {work}")))?;
    if whose == by.key() || person(by).is_ok() {
        return Ok(());
    }
    by.check(&Permission::WorkSteer)
}

fn ask(tx: &Transaction, work: i64, text: &str, choices: &[&str], does: &str) -> Result<()> {
    let title: String = tx.query_row("SELECT title FROM work WHERE id = ?", [work], |row| {
        row.get(0)
    })?;
    let choices: Vec<String> = choices.iter().map(|choice| (*choice).to_owned()).collect();
    tx.execute("UPDATE work SET state = 'ASKING' WHERE id = ?", [work])?;
    add_question(
        tx,
        Some(work),
        &format!("**{title}**\n\n{text}"),
        &choices,
        Some(does),
    )?;
    record(tx, &Caller::Agent(Some(work)), "work.asking", "Work", work)
}

/// Does what the person answered to [`ask`].
pub(super) fn answered(
    tx: &Transaction,
    by: &Caller,
    work: i64,
    does: &str,
    said: &str,
) -> Result<()> {
    let hold = |stage: &str| -> Result<()> {
        tx.execute(
            "UPDATE work SET state = 'HELD', stage = ? WHERE id = ? AND state = 'ASKING'",
            params![stage, work],
        )?;
        record(tx, by, "work.landing", "Work", work)
    };
    match (does, said) {
        ("review", TAKE_IT) => hold("PASSED"),
        ("send", SEND_AGAIN) => hold("LAND"),
        ("send", _) => {
            tx.execute(
                &format!(
                    "UPDATE work SET state = 'DONE', stage = NULL, ended_at = {NOW} WHERE id = ?"
                ),
                [work],
            )?;
            record(tx, by, "work.done", "Work", work)
        }
        (_, "Stop it") => stop(tx, by, work),
        (_, said) => {
            if said != AGAIN {
                tx.execute(
                    "UPDATE work SET back = coalesce(back, '') || char(10) || 'The person says: ' || ?
                      WHERE id = ?",
                    params![said, work],
                )?;
            }
            tx.execute(
                "UPDATE work SET state = 'WAITING', stage = NULL WHERE id = ? AND state = 'ASKING'",
                [work],
            )?;
            record(tx, by, "work.waiting", "Work", work)
        }
    }
}

fn needs(conn: &rusqlite::Connection, work: i64) -> Result<Needs> {
    let rule: Option<(String, String, bool)> = conn
        .query_row(
            "SELECT r.reviewers, r.needs, r.hold FROM work w
               JOIN rules r ON r.type = w.about_type AND r.thing = w.about WHERE w.id = ?",
            [work],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    let mut needs = match rule {
        Some((reviewers, proof, hold)) => Needs {
            reviewers: serde_json::from_str(&reviewers)?,
            proof: serde_json::from_str(&proof)?,
            hold,
        },
        None => Needs::default(),
    };
    if needs.reviewers.is_empty() {
        // Who reviews everything, if the person wants that.
        let usual: Option<i64> = conn
            .query_row(
                "SELECT a.id FROM settings s JOIN agents a ON a.id = CAST(s.value AS INTEGER)
                  WHERE s.name = 'review.agent' AND a.retired = 0",
                [],
                |row| row.get(0),
            )
            .optional()?;
        needs.reviewers.extend(usual);
    }
    Ok(needs)
}

/// The branch some work is on: that of what it is a part of, or its own if its changes do not go
/// in right away.
pub(super) fn line(tx: &Transaction, work: i64) -> Result<Option<String>> {
    let above: Option<String> = tx
        .query_row(
            &format!(
                "SELECT line FROM work WHERE line IS NOT NULL AND id IN ({ABOVE})
                    AND repository = (SELECT repository FROM work WHERE id = ?1) ORDER BY id DESC LIMIT 1",
                ABOVE = ABOVE.replace('?', "?1")
            ),
            [work],
            |row| row.get(0),
        )
        .optional()?;
    if above.is_some() {
        return Ok(above);
    }
    let (change, sent): (bool, bool) = tx.query_row(
        "SELECT may = 'CHANGE' AND repository IS NOT NULL,
                EXISTS (SELECT 1 FROM remotes m WHERE m.repository = work.repository AND m.sends <> 'HERE')
           FROM work WHERE id = ?",
        [work],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if !change || !(sent || needs(tx, work)? != Needs::default()) {
        return Ok(None);
    }
    let line = own_line(work);
    tx.execute("UPDATE work SET line = ? WHERE id = ?", params![line, work])?;
    Ok(Some(line))
}

/// The name of the branch that is some work's own, and no part's.
pub fn own_line(work: i64) -> String {
    format!("evoker/work-{work}")
}
