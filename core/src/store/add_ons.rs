//! The add-ons that are installed, what a person allowed them, and what they are woken for.

use std::collections::BTreeSet;

use rusqlite::{OptionalExtension, params};

use super::{Event, NOW, Store, record};
use crate::add_on::Manifest;
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};
use crate::outside::Key;

/// After this many runs in a row that broke, a program is not told of the same things again.
const MAX_BROKE: i64 = 3;

#[derive(Debug, Clone)]
pub struct Installed {
    pub manifest: Manifest,
    pub repository: i64,
    pub version: String,
    pub secret: String,
    pub on: bool,
    pub seen: i64,
    pub why: Option<String>,
    /// The most the person lets it spend within 24 hours, in cents.
    pub day_cents: Option<i64>,
}

impl Installed {
    /// What it may, which is what the person read when they said yes.
    pub fn caller(&self, program: bool) -> Result<Caller> {
        Ok(Caller::AddOn {
            name: self.manifest.name.clone(),
            allowed: self.manifest.permissions()?,
            program,
        })
    }
}

/// What an add-on says must hold for all work about one of its things.
#[derive(Debug, Clone)]
pub struct Rule {
    pub of: String,
    pub thing: i64,
    pub limit_cents: Option<i64>,
    pub at_once: Option<i64>,
    /// What must be so before changes go in.
    pub before: super::Needs,
    /// What reviewers are told to look at too.
    pub look_at: Option<String>,
}

impl Store {
    pub fn add_ons(&self) -> Result<Vec<Installed>> {
        let mut statement = self.conn.prepare_cached(
            "SELECT manifest, repository, version, secret, is_on, seen, why, day_cents FROM add_ons ORDER BY name",
        )?;
        let rows = statement
            .query_map([], |row| {
                let manifest: String = row.get(0)?;
                Ok((
                    manifest,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                    row.get(7)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.into_iter()
            .map(
                |(manifest, repository, version, secret, on, seen, why, day_cents)| {
                    let manifest = Manifest::read(&manifest)?;
                    Ok(Installed {
                        manifest,
                        repository,
                        version,
                        secret,
                        on,
                        seen,
                        why,
                        day_cents,
                    })
                },
            )
            .collect()
    }

    pub fn add_on(&self, name: &str) -> Result<Option<Installed>> {
        Ok(self
            .add_ons()?
            .into_iter()
            .find(|add_on| add_on.manifest.name == name))
    }

    /// Asks the person to install a version of an add-on.
    pub fn offer(
        &mut self,
        work: Option<i64>,
        text: &str,
        repository: i64,
        commit: &str,
    ) -> Result<()> {
        let does = format!("install {repository} {commit}");
        self.write(|tx| {
            // A newer offer takes the place of one that was not answered.
            tx.execute(
                &format!(
                    "UPDATE questions SET answer = 'No longer offered', answered_at = {NOW}
                           WHERE answer IS NULL AND does LIKE ?"
                ),
                [format!("install {repository} %")],
            )?;
            let by = Caller::Agent(work);
            tx.execute(
                &format!(
                    "INSERT INTO questions (by, text, choices, does, created_at)
                          VALUES (?, ?, '[\"Yes\", \"No\"]', ?, {NOW})"
                ),
                params![by.key(), text, does],
            )?;
            let id = tx.last_insert_rowid();
            record(tx, &by, "question.asked", "Question", id)
        })
    }

    /// The version a yes to this question installs, if it is about that.
    pub fn offered(&self, question: i64) -> Result<Option<(i64, String)>> {
        let does: Option<String> = self
            .conn
            .query_row(
                "SELECT does FROM questions WHERE id = ? AND answer IS NULL",
                [question],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        let parts: Vec<&str> = does.as_deref().unwrap_or_default().split(' ').collect();
        Ok(match parts[..] {
            ["install", repository, commit] => {
                repository.parse().ok().map(|id| (id, commit.into()))
            }
            _ => None,
        })
    }

    pub fn install(
        &mut self,
        by: &Caller,
        text: &str,
        repository: i64,
        version: &str,
    ) -> Result<Installed> {
        super::work::person(by)?;
        let manifest = Manifest::read(text)?;
        let secret = super::sign_in::secret()?;
        let name = manifest.name.clone();
        self.write(|tx| {
            tx.execute(
                "INSERT INTO add_ons (name, repository, version, manifest, secret, seen)
                 VALUES (?1, ?2, ?3, ?4, ?5, (SELECT coalesce(max(id), 0) FROM events))
                 ON CONFLICT DO UPDATE SET repository = ?2, version = ?3, manifest = ?4, secret = ?5,
                    is_on = 1, broke = 0, why = NULL",
                params![name, repository, version, text, secret],
            )?;
            // What is only here is kept with the add-ons from now on.
            tx.execute(
                "UPDATE OR IGNORE repositories SET owner = ? WHERE id = ? AND inside",
                params![super::ADD_ONS, repository],
            )?;
            // So that its program runs once now.
            tx.execute(
                &format!("INSERT INTO timers VALUES (?, 'installed', {NOW}) ON CONFLICT DO NOTHING"),
                [&name],
            )?;
            let title = if manifest.title.is_empty() { &name } else { &manifest.title };
            let title: String = title.chars().filter(|c| !"*_[]()<>`\n".contains(*c)).take(60).collect();
            let mut text = format!("**{title}** is installed.");
            let can = |replaces: &Option<String>| replaces.is_some();
            if manifest.cards.iter().any(|card| can(&card.replaces))
                || manifest.pages.iter().any(|page| can(&page.replaces))
            {
                text += " In Settings you can have it take the place of a screen of mine.";
            }
            if manifest.pages.iter().any(|page| page.path == "/") {
                text += " Its page is at the top.";
            }
            if manifest.cards.iter().any(|card| !can(&card.replaces)) {
                text += " The pencil at the top of your home puts its cards there.";
            }
            if manifest.work().is_some() {
                text += " You can limit what it spends in Settings.";
            }
            if !manifest.keys.is_empty() {
                text += " It needs a key from you, in Settings.";
            }
            super::work::message(tx, "evoker", &text)?;
            record(tx, by, "add-on.changed", "AddOn", 0)
        })?;
        self.add_on(&name)?.ok_or(Error::Missing(name))
    }

    pub fn switch(&mut self, by: &Caller, name: &str, on: bool) -> Result<()> {
        super::work::person(by)?;
        self.write(|tx| {
            // What happened while it was off is not told later.
            let changed = tx.execute(
                "UPDATE add_ons SET is_on = ?1, broke = 0, why = NULL,
                    seen = (SELECT coalesce(max(id), 0) FROM events) WHERE name = ?2",
                params![on, name],
            )?;
            if changed == 0 {
                return Err(Error::Missing(format!("add-on {name}")));
            }
            record(tx, by, "add-on.changed", "AddOn", 0)
        })
    }

    /// Sets the most an add-on may spend within 24 hours, or that there is no such limit.
    pub fn limit_add_on(&mut self, by: &Caller, name: &str, cents: Option<i64>) -> Result<()> {
        super::work::person(by)?;
        if cents.is_some_and(|cents| cents <= 0) {
            return refused("a limit is above 0");
        }
        self.write(|tx| {
            let changed = tx.execute(
                "UPDATE add_ons SET day_cents = ? WHERE name = ?",
                params![cents, name],
            )?;
            if changed == 0 {
                return Err(Error::Missing(format!("add-on {name}")));
            }
            record(tx, by, "add-on.changed", "AddOn", 0)
        })
    }

    /// What all work an add-on started, with its parts, cost within the last 24 hours.
    pub fn spent_by_add_on(&self, name: &str) -> Result<i64> {
        Ok(self
            .conn
            .prepare_cached(
                "WITH RECURSIVE under(id) AS (SELECT id FROM work WHERE by = ?
                     UNION SELECT w.id FROM work w JOIN under u ON w.part_of = u.id)
                 SELECT coalesce(sum(t.spent_cents), 0) FROM turns t JOIN under u ON u.id = t.work
                  WHERE t.started_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')",
            )?
            .query_row([format!("add-on:{name}")], |row| row.get(0))?)
    }

    /// Whoever's work waits, as what the person lets them spend in a day is spent. As JSON.
    pub(super) fn spent_out(&self) -> Result<String> {
        let mut out = Vec::new();
        for add_on in self.add_ons()? {
            if let Some(most) = add_on.day_cents
                && self.spent_by_add_on(&add_on.manifest.name)? >= most
            {
                out.push(format!("add-on:{}", add_on.manifest.name));
            }
        }
        Ok(serde_json::Value::from(out).to_string())
    }

    /// Keeps a key for a service outside, or with nothing in it forgets the one there was.
    pub fn set_key(&mut self, by: &Caller, add_on: &str, name: &str, value: &str) -> Result<()> {
        super::work::person(by)?;
        let found = self.add_on(add_on)?;
        let key = found
            .iter()
            .flat_map(|found| &found.manifest.keys)
            .find(|key| key.name == name)
            .ok_or_else(|| Error::Missing(format!("key {name} of {add_on}")))?;
        let value = value.trim();
        self.write(|tx| {
            tx.execute(
                "DELETE FROM keys WHERE add_on = ? AND name = ?",
                [add_on, name],
            )?;
            if !value.is_empty() {
                tx.execute(
                    "INSERT INTO keys VALUES (?, ?, ?, ?)",
                    [add_on, name, &key.site, value],
                )?;
                // Its program was waiting for this.
                tx.execute(
                    &format!("INSERT INTO timers VALUES (?, 'key', {NOW}) ON CONFLICT DO NOTHING"),
                    [add_on],
                )?;
            }
            record(tx, by, "add-on.changed", "AddOn", 0)
        })
    }

    pub fn keys(&self, add_on: &str) -> Result<Vec<Key>> {
        Ok(self
            .conn
            .prepare_cached("SELECT name, site, value FROM keys WHERE add_on = ?")?
            .query_map([add_on], |row| {
                Ok(Key {
                    name: row.get(0)?,
                    site: row.get(1)?,
                    value: row.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?)
    }

    /// Whether one by this name is here, or something that one stored.
    pub fn has_add_on_or_its_things(&self, name: &str) -> Result<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM add_ons WHERE name = ?1)
                 OR EXISTS (SELECT 1 FROM rows WHERE substr(type, 1, length(?1) + 1) = ?1 || '_')",
            [name],
            |row| row.get(0),
        )?)
    }

    /// Takes an add-on away. What it stored goes only when the person says so.
    pub fn uninstall(&mut self, by: &Caller, name: &str, with_things: bool) -> Result<()> {
        super::work::person(by)?;
        self.write(|tx| {
            for sql in [
                "DELETE FROM add_ons WHERE name = ?",
                "DELETE FROM timers WHERE add_on = ?",
                "DELETE FROM rules WHERE add_on = ?",
                "DELETE FROM keys WHERE add_on = ?",
                "DELETE FROM needs WHERE add_on = ?",
                "DELETE FROM going WHERE add_on = ?",
            ] {
                tx.execute(sql, [name])?;
            }
            if with_things {
                for table in ["rows", "limits"] {
                    tx.execute(
                        &format!(
                            "DELETE FROM {table} WHERE substr(type, 1, length(?1) + 1) = ?1 || '_'"
                        ),
                        [name],
                    )?;
                }
            }
            record(tx, by, "add-on.changed", "AddOn", 0)
        })
    }

    /// Wakes an add-on's program at a time. Without one, no more.
    pub fn wake_at(&mut self, by: &Caller, name: &str, at: Option<&str>) -> Result<()> {
        let Caller::AddOn { name: add_on, .. } = by else {
            return refused("only an add-on has a program to wake");
        };
        let at = at
            .map(|at| {
                at.parse::<jiff::Timestamp>()
                    .map(|at| format!("{at:.3}"))
                    .map_err(|_| {
                        Error::Refused(format!("{at:?} is not a time like 2027-01-31T08:00:00Z"))
                    })
            })
            .transpose()?;
        self.write(|tx| {
            tx.execute(
                "DELETE FROM timers WHERE add_on = ? AND name = ?",
                [add_on, name],
            )?;
            if let Some(at) = at {
                let many: i64 = tx.query_row(
                    "SELECT count(*) FROM timers WHERE add_on = ?",
                    [add_on],
                    |r| r.get(0),
                )?;
                if many >= 1000 {
                    return refused("an add-on may have at most 1000 timers");
                }
                tx.execute("INSERT INTO timers VALUES (?, ?, ?)", [add_on, name, &at])?;
            }
            Ok(())
        })
    }

    /// The timers of an add-on that are due.
    pub fn due_timers(&self, add_on: &str) -> Result<Vec<(String, String)>> {
        Ok(self
            .conn
            .prepare_cached(&format!(
                "SELECT name, at FROM timers WHERE add_on = ? AND at <= {NOW} ORDER BY at LIMIT 50"
            ))?
            .query_map([add_on], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn events_after(&self, after: i64) -> Result<Vec<Event>> {
        let mut events = Vec::new();
        let mut last = after;
        while let Some(event) = self.next_event(last)? {
            last = event.id;
            events.push(event);
            if events.len() == 200 {
                break;
            }
        }
        Ok(events)
    }

    /// Settles what a program was woken for. If it broke it is told again, but not for ever.
    pub fn told(
        &mut self,
        add_on: &str,
        seen: i64,
        timers: &[(String, String)],
        broke: Option<&str>,
    ) -> Result<()> {
        self.write(|tx| {
            if let Some(why) = broke {
                let times: i64 = tx
                    .query_row(
                        "UPDATE add_ons SET broke = broke + 1, why = ? WHERE name = ? RETURNING broke",
                        [why, add_on],
                        |row| row.get(0),
                    )
                    .optional()?
                    .unwrap_or(MAX_BROKE);
                if times < MAX_BROKE {
                    return Ok(());
                }
                tx.execute("UPDATE add_ons SET broke = 0 WHERE name = ?", [add_on])?;
            } else {
                tx.execute("UPDATE add_ons SET broke = 0, why = NULL WHERE name = ?", [add_on])?;
            }
            tx.execute("UPDATE add_ons SET seen = max(seen, ?) WHERE name = ?", params![seen, add_on])?;
            for (name, at) in timers {
                // Unless it set the same one anew.
                tx.execute("DELETE FROM timers WHERE add_on = ? AND name = ? AND at = ?", [add_on, name, at])?;
            }
            Ok(())
        })
    }

    pub fn skip_events(&mut self, add_on: &str, seen: i64) -> Result<()> {
        self.conn.execute(
            "UPDATE add_ons SET seen = ? WHERE name = ?",
            params![seen, add_on],
        )?;
        Ok(())
    }

    pub fn set_rule(&mut self, by: &Caller, rule: &Rule) -> Result<()> {
        by.check(&Permission::RulesSet)?;
        let Caller::AddOn { name, .. } = by else {
            return refused("only an add-on sets rules");
        };
        if !rule.of.starts_with(&format!("{name}_")) {
            return refused("a rule covers work about something of the add-on's own");
        }
        if rule.limit_cents.is_some_and(|limit| limit < 0)
            || rule.at_once.is_some_and(|many| many < 0)
        {
            return refused("a limit is not below 0");
        }
        if rule
            .before
            .proof
            .iter()
            .any(|kind| kind != "TESTS" && kind != "MODEL")
        {
            return refused("needs are TESTS or MODEL. Name reviewers for a review");
        }
        if rule.before.reviewers.len() > 5 {
            return refused("at most 5 agents review one change");
        }
        if let Some(text) = &rule.look_at {
            super::check_text(text)?;
        }
        self.write(|tx| {
            tx.execute(
                "INSERT INTO rules (add_on, type, thing, limit_cents, at_once, reviewers, needs, hold, look_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT DO UPDATE SET limit_cents = ?4, at_once = ?5, reviewers = ?6, needs = ?7,
                                           hold = ?8, look_at = ?9",
                params![
                    name,
                    rule.of,
                    rule.thing,
                    rule.limit_cents,
                    rule.at_once,
                    serde_json::to_string(&rule.before.reviewers)?,
                    serde_json::to_string(&rule.before.proof)?,
                    rule.before.hold,
                    rule.look_at
                ],
            )?;
            Ok(())
        })
    }

    /// The add-ons whose abilities an agent has: all in the chat, and at work those of whoever
    /// started it. In a thread, those of whoever opened it.
    pub fn abilities_for(&self, work: Option<i64>, thread: Option<i64>) -> Result<Vec<Installed>> {
        let mut add_ons = self.add_ons()?;
        add_ons.retain(|add_on| add_on.on);
        if let Some(thread) = thread {
            let (by, ..) = self.thread(thread)?;
            add_ons.retain(|add_on| by == format!("add-on:{}", add_on.manifest.name));
        }
        if let Some(work) = work {
            let by: BTreeSet<String> = self
                .conn
                .prepare(&format!(
                    "SELECT by FROM work WHERE id IN ({})",
                    super::work::ABOVE
                ))?
                .query_map([work], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            add_ons.retain(|add_on| by.contains(&format!("add-on:{}", add_on.manifest.name)));
        }
        Ok(add_ons)
    }
}
