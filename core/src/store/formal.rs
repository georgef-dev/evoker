//! The formal models Evoker knows of, and what it found when it last checked each.

use rusqlite::{OptionalExtension, params};

use super::{NOW, Store, person, record, work};
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};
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

/// A setup of a model that held.
pub struct HeldBefore {
    pub states: u64,
    pub seconds: u64,
    pub at: String,
}

impl Store {
    /// Whether the person has put the checks off.
    pub fn models_later(&self) -> Result<bool> {
        Ok(self.setting(crate::checking::LATER)?.is_some())
    }

    /// Puts the checks off, or back on, for everything. It is the person's to choose: an add-on may
    /// show them the switch on its pages, but its program cannot press it, and neither can an agent.
    pub fn put_models_off(&mut self, by: &Caller, later: bool) -> Result<()> {
        match by {
            Caller::Person(_) | Caller::AddOn { program: false, .. } => {
                by.check(&Permission::ChecksSet)?;
            }
            _ => return refused("only the person puts formal checks off, on a page or a card"),
        }
        if later == self.models_later()? {
            return Ok(());
        }
        self.write(|tx| {
            match later {
                true => tx.execute(
                    "INSERT INTO settings VALUES (?, 'yes')",
                    [crate::checking::LATER],
                )?,
                false => tx.execute(
                    "DELETE FROM settings WHERE name = ?",
                    [crate::checking::LATER],
                )?,
            };
            // It is about all of them, so it names none.
            record(tx, by, "checks.changed", "FormalModel", 0)
        })
    }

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

    /// Notes what came out, unless the model changed meanwhile. `at` is when, if that was before now.
    pub fn model_checked(
        &mut self,
        one: &ToCheck,
        came: &Result<Outcome>,
        seconds: u64,
        at: Option<&str>,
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
                            checked_at = coalesce(?, {NOW})
                      WHERE id = ? AND hash = ?"
                ),
                params![state, states, seconds as i64, found, at, one.id, one.hash],
            )?;
            // Work does not wait for a search, so this may come out after it went in.
            if let (Some(repository), "FAILS") = (one.repository, state)
                && !one.place.starts_with("work:")
            {
                let (rule, place): (Option<String>, String) = tx.query_row(
                    "SELECT f.rule, r.name FROM formal_models f JOIN repositories r ON r.id = ?2 WHERE f.id = ?1",
                    params![one.id, repository],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )?;
                let rule = rule.map_or_else(String::new, |rule| format!(": “{}”", rule.trim_end_matches('.')));
                work::message(
                    tx,
                    "evoker",
                    &format!(
                        "A formal check of **{place}** found an order of things in which a rule breaks{rule}. It is `{}`, \
                         under Settings, Formal checks. Say so here if I should have it looked at.",
                        one.name
                    ),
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

    /// What came out when Evoker checked one setup of a model before, if it held.
    pub fn held_before(&self, name: &str, hash: &str) -> Result<Option<HeldBefore>> {
        Ok(self
            .conn
            .query_row(
                "SELECT states, seconds, checked_at FROM held_models WHERE name = ? AND hash = ?",
                [name, hash],
                |row| {
                    Ok(HeldBefore {
                        states: row.get::<_, i64>(0)?.unsigned_abs(),
                        seconds: row.get::<_, i64>(1)?.unsigned_abs(),
                        at: row.get(2)?,
                    })
                },
            )
            .optional()?)
    }

    /// Notes that one setup of a model holds, so that it is not searched again.
    pub fn note_held(&mut self, name: &str, hash: &str, states: u64, seconds: u64) -> Result<()> {
        self.conn.execute(
            &format!(
                "INSERT OR REPLACE INTO held_models (name, hash, states, seconds, checked_at)
                 VALUES (?, ?, ?, ?, {NOW})"
            ),
            params![name, hash, states as i64, seconds as i64],
        )?;
        Ok(())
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
            // Of all its setups, whichever version they were noted for.
            tx.execute(
                "DELETE FROM held_models WHERE name = (SELECT name FROM formal_models WHERE id = ?)",
                [id],
            )?;
            record(tx, by, "model.checked", "FormalModel", id)
        })
    }
}
