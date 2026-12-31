//! One limit for all work on one thing, such as an objective. Whatever its pieces are, they draw from it, and when
//! nothing is left the person is asked once. Their answer holds for all of them, also for those at work.

use rusqlite::{OptionalExtension, Transaction, params};

use super::work::{ABOVE, NO_LIMIT, OPEN, add_question, cents, dollars, left, stop};
use super::{Store, record};
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};

/// The least a yes gives work that reached its limit, in cents.
const LEAST_MORE: i64 = 100;

/// What all work on one thing may cost.
#[derive(Debug, Clone, PartialEq)]
pub struct Limit {
    pub of: String,
    pub thing: i64,
    /// None is no limit.
    pub limit_cents: Option<i64>,
    pub spent_cents: i64,
}

/// Where the person wants no limit on work, one they did not choose themselves does not hold.
const LIMIT: &str = "SELECT type, thing,
         iif(l.chosen OR NOT EXISTS (SELECT 1 FROM settings WHERE name = 'limit.work' AND value = '0'), limit_cents, NULL),
         before_cents + (SELECT coalesce(sum(w.spent_cents), 0) FROM work w
         WHERE w.paid_type = l.type AND w.paid = l.thing AND w.part_of IS NULL AND w.id > l.counted) FROM limits l";

fn read(row: &rusqlite::Row) -> rusqlite::Result<Limit> {
    Ok(Limit {
        of: row.get(0)?,
        thing: row.get(1)?,
        limit_cents: row.get(2)?,
        spent_cents: row.get(3)?,
    })
}

impl Limit {
    fn left(&self) -> i64 {
        self.limit_cents.unwrap_or(NO_LIMIT) - self.spent_cents
    }
}

fn of_thing(tx: &Transaction, of: &str, thing: i64) -> Result<Option<Limit>> {
    Ok(tx
        .query_row(
            &format!("{LIMIT} WHERE type = ? AND thing = ?"),
            params![of, thing],
            read,
        )
        .optional()?)
}

/// The limit of what pays for work, if something does.
fn paying(tx: &Transaction, work: i64) -> Result<Option<Limit>> {
    Ok(tx
        .query_row(
            &format!(
                "{LIMIT} WHERE (type, thing) = (SELECT paid_type, paid FROM work WHERE id = ?)"
            ),
            [work],
            read,
        )
        .optional()?)
}

/// What is left of what pays for work, if something does.
pub(super) fn left_to_pay(tx: &Transaction, work: i64) -> Result<Option<i64>> {
    Ok(paying(tx, work)?.map(|limit| limit.left()))
}

/// What new work may cost by itself, when something of the add-on pays for it: where the person chose that limit,
/// it is the only one.
pub(super) fn own_limit(
    tx: &Transaction,
    (of, thing): &(String, i64),
    asked: Option<i64>,
    most: i64,
) -> Result<i64> {
    let chosen: Option<bool> = tx
        .query_row(
            "SELECT chosen FROM limits WHERE type = ? AND thing = ?",
            params![of, thing],
            |row| row.get(0),
        )
        .optional()?;
    match chosen {
        None => refused(format!(
            "say with setLimit what {of} {thing} may cost first"
        )),
        Some(true) => Ok(asked.unwrap_or(NO_LIMIT)),
        Some(false) => Ok(asked.map_or(most, |asked| asked.min(most))),
    }
}

/// The person chose this limit. It holds from now on, also for what is at work, and what stood still goes on.
fn choose(tx: &Transaction, by: &Caller, of: &str, thing: i64, to: Option<i64>) -> Result<()> {
    tx.execute(
        "UPDATE limits SET limit_cents = ?3, chosen = 1 WHERE type = ?1 AND thing = ?2",
        params![of, thing, to],
    )?;
    tx.execute(
        &format!(
            "UPDATE work SET limit_cents = {NO_LIMIT}
              WHERE paid_type = ? AND paid = ? AND (part_of IS NULL OR reviews IS NOT NULL) AND state IN {OPEN}"
        ),
        params![of, thing],
    )?;
    go_on(tx, by, of, thing)?;
    record(tx, by, "limit.changed", of, thing)
}

/// What stood still for want of money goes on, if there is some, and what was asked about it needs no answer.
fn go_on(tx: &Transaction, by: &Caller, of: &str, thing: i64) -> Result<()> {
    let Some(limit) = of_thing(tx, of, thing)?.filter(|limit| limit.left() > 0) else {
        return Ok(());
    };
    let now = limit.limit_cents.map_or_else(
        || "No limit".into(),
        |cents| format!("The limit is {} now", dollars(cents)),
    );
    let asked: Vec<i64> = tx
        .prepare(
            "SELECT q.id FROM questions q JOIN work w ON w.id = q.work
              WHERE q.answer IS NULL AND q.does LIKE 'limit%' AND w.paid_type = ? AND w.paid = ?",
        )?
        .query_map(params![of, thing], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for id in asked {
        answer(tx, by, id, &now)?;
    }
    wake(tx, "w.paid_type = ?1 AND w.paid = ?2", params![of, thing])
}

/// The person wants no limit on work, in Settings. That holds at once: all that stands still for want of money goes on,
/// but for what has a limit they chose for it.
pub(super) fn none_any_more(tx: &Transaction, by: &Caller) -> Result<()> {
    tx.execute(
        &format!("UPDATE work SET limit_cents = {NO_LIMIT} WHERE state IN {OPEN}"),
        [],
    )?;
    let given: Vec<(String, i64)> = tx
        .prepare("SELECT type, thing FROM limits WHERE NOT chosen AND limit_cents IS NOT NULL")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    for (of, thing) in given {
        go_on(tx, by, &of, thing)?;
        record(tx, by, "limit.changed", &of, thing)?;
    }
    let asked: Vec<(i64, i64)> = tx
        .prepare(&format!(
            "SELECT q.id, q.work FROM questions q JOIN work w ON w.id = q.work
              WHERE q.answer IS NULL AND q.does LIKE 'limit%' AND coalesce(q.pays, q.work) IN
                    (SELECT id FROM work WHERE limit_cents >= {NO_LIMIT})"
        ))?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    for (id, work) in asked {
        answer(tx, by, id, "No limit")?;
        wake(tx, "w.id = ?", [work])?;
    }
    Ok(())
}

fn answer(tx: &Transaction, by: &Caller, question: i64, said: &str) -> Result<()> {
    tx.execute(
        &format!(
            "UPDATE questions SET answer = ?, answered_at = {} WHERE id = ?",
            super::NOW
        ),
        params![said, question],
    )?;
    record(tx, by, "question.answered", "Question", question)
}

/// Work that asks, with nothing asked any more, goes on.
fn wake(tx: &Transaction, which: &str, of: impl rusqlite::Params) -> Result<()> {
    tx.execute(
        &format!(
            "UPDATE work AS w SET state = 'WAITING' WHERE w.state = 'ASKING' AND {which}
                AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.work = w.id AND q.answer IS NULL)"
        ),
        of,
    )?;
    Ok(())
}

/// Work reached a limit. The person is asked about the one that was reached: that of what pays for it, of itself, or of
/// what it is a part of. If they are asked about that one already, it waits for the same answer.
pub(super) fn reached(tx: &Transaction, work: i64, set: &dyn Fn(&str) -> Result<()>) -> Result<()> {
    if left(tx, work)? > 0 {
        // They gave it more meanwhile.
        return set("WAITING");
    }
    let (pays, what, limit) = match paying(tx, work)?.filter(|limit| limit.left() <= 0) {
        Some(limit) => {
            let title: Option<String> = tx
                .query_row(
                    "SELECT title FROM threads WHERE about_type = ? AND about = ? ORDER BY id DESC LIMIT 1",
                    params![limit.of, limit.thing],
                    |row| row.get(0),
                )
                .optional()?;
            let what = title.map_or_else(
                || "All work on this together".into(),
                |title| format!("All work on “{title}” together"),
            );
            (0, what, limit.limit_cents.unwrap_or(NO_LIMIT))
        }
        None => {
            let (whose, limit): (i64, i64) = tx.query_row(
                &format!(
                    "SELECT id, limit_cents FROM work WHERE id IN ({ABOVE})
                      ORDER BY limit_cents - spent_cents, id DESC LIMIT 1"
                ),
                [work],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            let what = if whose == work {
                format!("Work {work}")
            } else {
                format!("Work {whose}, with what belongs to it,")
            };
            (whose, what, limit)
        }
    };
    let asked = tx
        .prepare(
            "SELECT 1 FROM questions q JOIN work w ON w.id = q.work, work o
              WHERE o.id = ?1 AND q.answer IS NULL AND q.does LIKE 'limit%' AND q.pays = ?2
                AND (?2 > 0 OR (w.paid_type = o.paid_type AND w.paid = o.paid))",
        )?
        .exists([work, pays])?;
    if !asked {
        // To go on, its agent reads all it has in mind again. Less than this would pay for little else.
        let more = limit.max(LEAST_MORE);
        let text = format!(
            "{what} reached its limit of {}. May it spend {} more?",
            dollars(limit),
            dollars(more)
        );
        let id = add_question(
            tx,
            Some(work),
            &text,
            &["Yes".into(), "No limit".into(), "No".into()],
            Some(&format!("limit {more}")),
        )?;
        tx.execute("UPDATE questions SET pays = ? WHERE id = ?", [pays, id])?;
    }
    set("ASKING")
}

/// The person said how much more there is, or that there is no more. `yes` is what a yes gives.
pub(super) fn answered(
    tx: &Transaction,
    by: &Caller,
    question: i64,
    work: i64,
    yes: &str,
    answer: &str,
) -> Result<()> {
    let pays: i64 = tx.query_row(
        "SELECT coalesce(pays, work) FROM questions WHERE id = ?",
        [question],
        |row| row.get(0),
    )?;
    let paying = if pays == 0 { paying(tx, work)? } else { None };
    let (limit, spent) = match &paying {
        Some(all) => (all.limit_cents.unwrap_or(NO_LIMIT), all.spent_cents),
        None => tx.query_row(
            "SELECT limit_cents, spent_cents FROM work WHERE id = ?",
            [if pays == 0 { work } else { pays }],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?,
    };
    let to = match answer.trim() {
        no if no.eq_ignore_ascii_case("no") => {
            let Some(all) = paying else {
                return stop(tx, by, if pays == 0 { work } else { pays });
            };
            let open: Vec<i64> = tx
                .prepare(&format!(
                    "SELECT id FROM work WHERE paid_type = ? AND paid = ? AND part_of IS NULL AND state IN {OPEN}"
                ))?
                .query_map(params![all.of, all.thing], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            return open.into_iter().try_for_each(|id| stop(tx, by, id));
        }
        // Before 0.1.6 the question did not say how much, but "as much again".
        word if word.eq_ignore_ascii_case("yes") => {
            Some(spent + yes.trim().parse().unwrap_or(limit))
        }
        none if none.eq_ignore_ascii_case("no limit") => None,
        amount => match cents(amount) {
            None => {
                return refused("say Yes, No, No limit, or a new limit in dollars, such as 5");
            }
            Some(to) if to <= spent => {
                return refused(format!(
                    "it has spent {} already, so the new limit has to be more than that",
                    dollars(spent)
                ));
            }
            to => to,
        },
    };
    if let Some(all) = paying {
        return choose(tx, by, &all.of, all.thing, to);
    }
    // For it, and room for that in all it is a part of.
    let more = to.map_or(NO_LIMIT, |to| to - spent);
    tx.execute(
        &format!(
            "UPDATE work SET limit_cents = max(limit_cents, spent_cents + ?2) WHERE id IN ({})",
            ABOVE.replace('?', "?1")
        ),
        [work, more],
    )?;
    // Where something pays for it, no limit is meant for all of that, and not only for this piece.
    if to.is_none()
        && let Some(all) = self::paying(tx, work)?
    {
        choose(tx, by, &all.of, all.thing, None)?;
    }
    wake(
        tx,
        "w.id IN (WITH RECURSIVE down(id) AS (VALUES (?1) UNION
             SELECT work.id FROM work JOIN down ON part_of = down.id) SELECT id FROM down)",
        [pays],
    )
}

impl Store {
    /// The limits of an add-on's things, with what is spent of each.
    pub fn limits(&self, by: &Caller) -> Result<Vec<Limit>> {
        by.check(&Permission::RulesSet)?;
        let Caller::AddOn { name, .. } = by else {
            return refused("only an add-on has limits on its things");
        };
        Ok(self
            .conn
            .prepare_cached(&format!(
                "{LIMIT} WHERE substr(type, 1, length(?1)) = ?1 ORDER BY type, thing"
            ))?
            .query_map([format!("{name}_")], read)?
            .collect::<rusqlite::Result<_>>()?)
    }

    /// Says what all work on a thing of an add-on may cost. From a page or a card it is the person who says so. Its
    /// program says what holds until they do, and can begin to count anew, but does not change what they chose.
    pub fn set_limit(
        &mut self,
        by: &Caller,
        of: &str,
        thing: i64,
        to: Option<i64>,
        before: Option<i64>,
        anew: bool,
    ) -> Result<()> {
        by.check(&Permission::RulesSet)?;
        let Caller::AddOn { name, program, .. } = by else {
            return refused("only an add-on limits work on its things");
        };
        if !of.starts_with(&format!("{name}_")) {
            return refused("a limit is for something of the add-on's own");
        }
        if to.is_some_and(|to| to <= 0) || before.is_some_and(|before| before < 0) {
            return refused("a limit is above 0. Leave it out for none");
        }
        self.write(|tx| {
            let there = tx
                .prepare("SELECT 1 FROM rows WHERE type = ? AND id = ?")?
                .exists(params![of, thing])?;
            if !there {
                return Err(Error::Missing(format!("{of} {thing}")));
            }
            let made = tx.execute(
                "INSERT INTO limits (type, thing, limit_cents, before_cents) VALUES (?, ?, ?, ?)
                 ON CONFLICT DO NOTHING",
                params![of, thing, to, before.unwrap_or(0)],
            )?;
            if anew {
                tx.execute(
                    "UPDATE limits SET counted = (SELECT coalesce(max(id), 0) FROM work), before_cents = ?3
                      WHERE type = ?1 AND thing = ?2",
                    params![of, thing, before.unwrap_or(0)],
                )?;
            }
            if !*program {
                return choose(tx, by, of, thing, to);
            }
            if made == 0 {
                tx.execute(
                    "UPDATE limits SET limit_cents = ?3 WHERE type = ?1 AND thing = ?2 AND NOT chosen",
                    params![of, thing, to],
                )?;
            }
            go_on(tx, by, of, thing)
        })
    }
}
