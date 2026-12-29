//! The formal models Evoker knows of, and what it found when it last checked each.

use rusqlite::{OptionalExtension, params};

use super::{NOW, Store, person, record};
use crate::caller::Caller;
use crate::error::{Error, Result};
use crate::models::{Model, Outcome};

/// How much of what the tool said is kept.
const MAX_FOUND: usize = 12_000;
const EVOKERS: &str = "evoker";

/// A model that waits to be checked.
pub struct ToCheck {
    pub id: i64,
    pub place: String,
    pub name: String,
    pub repository: Option<i64>,
    pub hash: String,
}

impl Store {
    /// What was being checked when Evoker ended, and what could not be, waits again.
    pub fn check_again_later(&mut self) -> Result<()> {
        self.write(|tx| {
            tx.execute(
                "UPDATE formal_models SET state = 'WAITING'
                  WHERE state IN ('CHECKING', 'UNABLE') AND place NOT LIKE 'work:%'",
                [],
            )?;
            // Whoever had it checked was cut off, and does it again.
            tx.execute(
                "DELETE FROM formal_models WHERE state = 'CHECKING' AND place LIKE 'work:%'",
                [],
            )?;
            Ok(())
        })
    }

    /// Notes which models are in place somewhere: in a repository, or Evoker's own. One that did not
    /// change keeps its result, and so does one that was checked just so while it was made.
    pub fn models_in_place(
        &mut self,
        repository: Option<i64>,
        models: &[(Model, Option<&str>)],
    ) -> Result<()> {
        let place = repository.map_or(EVOKERS.into(), |id| format!("repository:{id}"));
        self.write(|tx| {
            let mut known = tx.prepare("SELECT id, name FROM formal_models WHERE place = ?")?;
            let gone: Vec<i64> = known
                .query_map([&place], |row| Ok((row.get(0)?, row.get::<_, String>(1)?)))?
                .filter_map(std::result::Result::ok)
                .filter(|(_, name)| !models.iter().any(|(model, _)| model.name == *name))
                .map(|(id, _)| id)
                .collect();
            for id in gone {
                tx.execute("DELETE FROM formal_models WHERE id = ?", [id])?;
                record(tx, &Caller::Agent(None), "model.checked", "FormalModel", id)?;
            }
            for (model, rule) in models {
                let hash = model.hash();
                let same: bool = tx.query_row(
                    "SELECT EXISTS (SELECT 1 FROM formal_models WHERE place = ? AND name = ? AND hash = ?)",
                    params![place, model.name, hash],
                    |row| row.get(0),
                )?;
                if same {
                    continue;
                }
                tx.execute(
                    "INSERT INTO formal_models (place, name, repository, rule, hash, state)
                     VALUES (?, ?, ?, ?, ?, 'WAITING')
                     ON CONFLICT (place, name) DO UPDATE SET hash = excluded.hash, state = 'WAITING',
                       states = NULL, seconds = NULL, found = NULL, checked_at = NULL",
                    params![place, model.name, repository, rule, hash],
                )?;
                // As its agent said it, and what came out then, when it is the same to the letter.
                tx.execute(
                    "UPDATE formal_models SET (rule, work) = (made.rule, made.work)
                       FROM (SELECT rule, work FROM formal_models
                              WHERE place LIKE 'work:%' AND repository = ?1 AND name = ?2 AND hash = ?3
                              ORDER BY checked_at DESC LIMIT 1) made
                      WHERE place = ?4 AND name = ?2",
                    params![repository, model.name, hash, place],
                )?;
                tx.execute(
                    "UPDATE formal_models SET (state, states, seconds, found, checked_at)
                          = (made.state, made.states, made.seconds, made.found, made.checked_at)
                       FROM (SELECT * FROM formal_models
                              WHERE place LIKE 'work:%' AND repository = ?1 AND name = ?2 AND hash = ?3
                                AND state IN ('HOLDS', 'FAILS')
                              ORDER BY checked_at DESC LIMIT 1) made
                      WHERE formal_models.place = ?4 AND formal_models.name = ?2",
                    params![repository, model.name, hash, place],
                )?;
                let id = tx.query_row(
                    "SELECT id FROM formal_models WHERE place = ? AND name = ?",
                    params![place, model.name],
                    |row| row.get(0),
                )?;
                record(tx, &Caller::Agent(None), "model.checked", "FormalModel", id)?;
            }
            Ok(())
        })
    }

    /// Work that ended by now, and had models that were still made.
    pub fn work_that_made_models(&self) -> Result<Vec<i64>> {
        let mut found = self.conn.prepare(
            "SELECT DISTINCT work FROM formal_models WHERE place LIKE 'work:%'
                AND repository IS NOT NULL
                AND work IN (SELECT id FROM work WHERE state IN ('DONE', 'FAILED', 'STOPPED'))",
        )?;
        let found = found.query_map([], |row| row.get(0))?;
        Ok(found.collect::<rusqlite::Result<_>>()?)
    }

    /// Forgets what a piece of work made. What went in is in place by now.
    pub fn forget_made(&mut self, work: i64) -> Result<()> {
        self.write(|tx| {
            tx.execute(
                "DELETE FROM formal_models WHERE place = ?",
                [format!("work:{work}")],
            )?;
            Ok(())
        })
    }

    /// The next one that waits, which is then being checked.
    pub fn next_model(&mut self) -> Result<Option<ToCheck>> {
        self.write(|tx| {
            let next = tx
                .query_row(
                    "UPDATE formal_models SET state = 'CHECKING'
                      WHERE id = (SELECT id FROM formal_models WHERE state = 'WAITING' ORDER BY id LIMIT 1)
                     RETURNING id, place, name, repository, hash",
                    [],
                    |row| {
                        Ok(ToCheck {
                            id: row.get(0)?,
                            place: row.get(1)?,
                            name: row.get(2)?,
                            repository: row.get(3)?,
                            hash: row.get(4)?,
                        })
                    },
                )
                .optional()?;
            if let Some(next) = &next {
                record(tx, &Caller::Agent(None), "model.checked", "FormalModel", next.id)?;
            }
            Ok(next)
        })
    }

    /// An agent has a model checked that it is making.
    pub fn check_made(&mut self, work: i64, model: &Model, rule: &str) -> Result<ToCheck> {
        let (place, hash) = (format!("work:{work}"), model.hash());
        self.write(|tx| {
            let (id, repository) = tx.query_row(
                "INSERT INTO formal_models (place, name, repository, work, rule, hash, state)
                 VALUES (?1, ?2, (SELECT repository FROM work WHERE id = ?3), ?3, ?4, ?5, 'CHECKING')
                 ON CONFLICT (place, name) DO UPDATE SET rule = excluded.rule, hash = excluded.hash,
                   state = 'CHECKING', states = NULL, seconds = NULL, found = NULL
                 RETURNING id, repository",
                params![place, model.name, work, rule, hash],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            record(tx, &Caller::Agent(Some(work)), "model.checked", "FormalModel", id)?;
            Ok(ToCheck {
                id,
                place,
                name: model.name.clone(),
                repository,
                hash,
            })
        })
    }

    /// Notes what came out, unless the model changed meanwhile.
    pub fn model_checked(
        &mut self,
        one: &ToCheck,
        came: &Result<Outcome>,
        seconds: u64,
    ) -> Result<()> {
        let (state, states, found) = match came {
            Ok(Outcome::Holds { states }) => ("HOLDS", i64::try_from(*states).ok(), None),
            Ok(Outcome::Fails(why)) => ("FAILS", None, Some(why.clone())),
            Err(error) => ("UNABLE", None, Some(error.to_string())),
        };
        let found = found.map(|found| {
            let from = found.len().saturating_sub(MAX_FOUND);
            found[found.ceil_char_boundary(from)..].to_owned()
        });
        self.write(|tx| {
            tx.execute(
                &format!(
                    "UPDATE formal_models SET state = ?, states = ?, seconds = ?, found = ?,
                            checked_at = {NOW}
                      WHERE id = ? AND hash = ?"
                ),
                params![state, states, seconds as i64, found, one.id, one.hash],
            )?;
            if state == "HOLDS" {
                tx.execute(
                    &format!(
                        "INSERT OR REPLACE INTO held_models (name, hash, states, seconds, checked_at)
                         VALUES (?, ?, ?, ?, {NOW})"
                    ),
                    params![one.name, one.hash, states, seconds as i64],
                )?;
            }
            record(
                tx,
                &Caller::Agent(None),
                "model.checked",
                "FormalModel",
                one.id,
            )
        })
    }

    /// Gives a model what came out when Evoker checked the very same files before, if it held: in how many
    /// states, and how many seconds that took.
    pub fn held_before(&mut self, one: &ToCheck) -> Result<Option<(u64, u64)>> {
        self.write(|tx| {
            let held = tx
                .query_row(
                    "UPDATE formal_models SET (state, states, seconds, found, checked_at)
                          = ('HOLDS', held.states, held.seconds, NULL, held.checked_at)
                       FROM (SELECT * FROM held_models WHERE name = ?2 AND hash = ?3) held
                      WHERE formal_models.id = ?1 AND formal_models.hash = ?3
                     RETURNING states, seconds",
                    params![one.id, one.name, one.hash],
                    |row| Ok((row.get::<_, i64>(0)? as u64, row.get::<_, i64>(1)? as u64)),
                )
                .optional()?;
            if held.is_some() {
                record(
                    tx,
                    &Caller::Agent(None),
                    "model.checked",
                    "FormalModel",
                    one.id,
                )?;
            }
            Ok(held)
        })
    }

    /// Has one that is in place checked anew, whatever came out before.
    pub fn check_model_again(&mut self, by: &Caller, id: i64) -> Result<()> {
        person(by)?;
        self.write(|tx| {
            let there = tx.execute(
                "UPDATE formal_models SET state = 'WAITING'
                  WHERE id = ? AND place NOT LIKE 'work:%' AND state != 'CHECKING'",
                [id],
            )?;
            if there == 0 {
                return Err(Error::Refused("it is being checked, or still made".into()));
            }
            tx.execute(
                "DELETE FROM held_models
                  WHERE (name, hash) = (SELECT name, hash FROM formal_models WHERE id = ?)",
                [id],
            )?;
            record(tx, by, "model.checked", "FormalModel", id)
        })
    }
}
