//! What a person can set about Evoker itself, and what follows from it.

use rusqlite::OptionalExtension;
use serde_json::{Value, json};

use super::{Store, work};
use crate::caller::{Caller, Permission};
use crate::error::{Result, refused};

/// The numbers: a name, the least and most, and what holds when nothing is set.
const NUMBERS: [(&str, i64, i64, Option<i64>); 15] = [
    // The most one piece of work may cost before it asks, in cents. With 0 there is no such limit.
    ("limit.work", 0, 10_000_000, Some(2500)),
    // The most one answer in the chat may cost. With 0 there is no such limit.
    ("limit.chat", 0, 10_000_000, Some(200)),
    // The most everything may cost within 24 hours.
    ("limit.day", 1, 10_000_000, None),
    // How much of the week's allowance no new work touches, in percent.
    ("allowance.keep", 1, 95, None),
    // How long an agent may go on at a stretch, in minutes.
    ("time.work", 5, 24 * 60, Some(180)),
    // A backup every so many hours. 0 makes none.
    ("backup.hours", 0, 30 * 24, Some(24)),
    // Whether to make one before an add-on is installed or switched on.
    ("backup.addOns", 0, 1, Some(1)),
    // How many of those Evoker made stay, and for how many weeks one of each week.
    ("backup.newest", 1, 1000, Some(10)),
    ("backup.weeks", 0, 520, Some(5)),
    // Whether the newest in a chat is at the top, with the place to write above it.
    ("chat.newestFirst", 0, 1, Some(0)),
    // The first of the ports where what was built is opened, and how many minutes it runs on when nobody looks.
    ("app.port", 1024, 65_000, Some(7780)),
    ("app.minutes", 1, 24 * 60, Some(10)),
    // Whether what building left is cleared when work is over.
    ("disk.clear", 0, 1, Some(1)),
    // Whether to look for a newer version of Evoker each hour.
    ("update.look", 0, 1, Some(1)),
    // The agent that reviews every change nobody else has reviewed.
    ("review.agent", 1, i64::MAX, None),
];
/// What every agent is told.
const NOTE: &str = "note";
const MAX_NOTE: usize = 8000;

/// What a number is when nobody has set it.
pub(crate) fn at_first(name: &str) -> i64 {
    let found = NUMBERS.iter().find(|(known, ..)| *known == name);
    found.and_then(|(.., first)| *first).unwrap_or(0)
}

impl Store {
    pub fn setting(&self, name: &str) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT value FROM settings WHERE name = ?", [name], |row| {
                row.get(0)
            })
            .optional()?)
    }

    pub fn set(&mut self, by: &Caller, name: &str, value: &str) -> Result<()> {
        work::person(by)?;
        self.keep(name, value)
    }

    pub fn forget(&mut self, by: &Caller, name: &str) -> Result<()> {
        work::person(by)?;
        self.conn
            .execute("DELETE FROM settings WHERE name = ?", [name])?;
        Ok(())
    }

    pub(crate) fn keep(&mut self, name: &str, value: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO settings VALUES (?1, ?2) ON CONFLICT DO UPDATE SET value = ?2",
            [name, value],
        )?;
        Ok(())
    }

    /// Forgets how it signs in to GitHub, and keeps this instead.
    pub fn change_login(&mut self, kept: &[(&str, &str)]) -> Result<()> {
        self.conn
            .execute("DELETE FROM settings WHERE name LIKE 'github.%'", [])?;
        for (name, value) in kept {
            self.keep(name, value)?;
        }
        Ok(())
    }

    /// Changes one of the settings. With nothing in it, it is as it was at first.
    pub fn change_setting(&mut self, by: &Caller, name: &str, value: &str) -> Result<()> {
        work::person(by)?;
        let value = value.trim();
        if value.is_empty() {
            self.conn
                .execute("DELETE FROM settings WHERE name = ?", [name])?;
            return Ok(());
        }
        if name == NOTE {
            if value.len() > MAX_NOTE {
                return refused(format!("keep it under {MAX_NOTE} characters"));
            }
            return self.keep(name, value);
        }
        let Some((_, least, most, _)) = NUMBERS.iter().find(|(known, ..)| *known == name) else {
            return refused(format!("there is no setting {name}"));
        };
        match value.parse::<i64>() {
            Ok(number) if (*least..=*most).contains(&number) => {
                self.keep(name, value)?;
                if name == "limit.work" && number == 0 {
                    self.write(|tx| super::limits::none_any_more(tx, by))?;
                }
                Ok(())
            }
            Ok(_) => refused("that number is too small or too large"),
            Err(_) => refused("write a number, or leave it empty"),
        }
    }

    pub fn number(&self, name: &str) -> Result<Option<i64>> {
        let first = NUMBERS.iter().find(|(known, ..)| *known == name);
        Ok(self
            .setting(name)?
            .and_then(|value| value.parse().ok())
            .or(first.and_then(|(.., first)| *first)))
    }

    /// The most work may cost before a person is asked, in cents.
    pub fn limit_cents(&self) -> Result<i64> {
        Ok(match self.number("limit.work")?.unwrap_or(2500) {
            0 => work::NO_LIMIT,
            limit => limit,
        })
    }

    /// The same for an add-on that sets limits: what the person thinks work may cost, with nothing for no limit.
    pub fn usual_limit(&self, by: &Caller) -> Result<Option<i64>> {
        by.check(&Permission::RulesSet)?;
        Ok(Some(self.limit_cents()?).filter(|limit| *limit < work::NO_LIMIT))
    }

    pub fn settings(&self) -> Result<Value> {
        let mut all = serde_json::Map::new();
        for (name, ..) in NUMBERS {
            all.insert(name.into(), self.number(name)?.into());
        }
        all.insert(NOTE.into(), self.setting(NOTE)?.into());
        Ok(all.into())
    }

    /// The names and values of settings with names like this one.
    pub fn settings_like(&self, name: &str) -> Result<Vec<(String, String)>> {
        Ok(self
            .conn
            .prepare_cached("SELECT name, value FROM settings WHERE name LIKE ?")?
            .query_map([name], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?)
    }

    /// What everything cost within the last 24 hours, and the last 7 days.
    pub fn spent_lately(&self) -> Result<(i64, i64)> {
        let since = |days: &str| -> Result<i64> {
            Ok(self.conn.query_row(
                "SELECT coalesce(sum(spent_cents), 0) FROM turns
                  WHERE started_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)",
                [days],
                |row| row.get(0),
            )?)
        };
        Ok((since("-1 day")?, since("-7 days")?))
    }

    /// Keeps what a runtime said of its account: how much of each window is used, and until when.
    pub fn saw_allowance(&mut self, connector: i64, allowance: &Value) -> Result<()> {
        self.keep(
            &format!("allowance.seen.{connector}"),
            &allowance.to_string(),
        )
    }

    /// The windows of an account that are still going.
    pub fn allowance(&self, connector: i64) -> Result<Option<Value>> {
        let seen = self.setting(&format!("allowance.seen.{connector}"))?;
        let Some(mut seen) = seen.and_then(|seen| serde_json::from_str::<Value>(&seen).ok()) else {
            return Ok(None);
        };
        let now = jiff::Timestamp::now().as_second();
        for window in ["hours", "week"] {
            if seen[window]["until"]
                .as_i64()
                .is_none_or(|until| until <= now)
            {
                seen[window] = Value::Null;
            }
        }
        Ok(Some(seen))
    }

    /// Whether a full disk or the person's limits keep new work from starting: for all agents, or for those
    /// of some connectors.
    pub fn waits(&self) -> Result<Option<Waits>> {
        if self.low_disk()?.is_some_and(|(_, is_full)| is_full) {
            return Ok(Some(Waits::Disk));
        }
        if let Some(most) = self.number("limit.day")?
            && self.spent_lately()?.0 >= most
        {
            return Ok(Some(Waits::Day));
        }
        Ok((!self.used_up()?.is_empty()).then_some(Waits::Allowance))
    }

    /// The connectors of which only what the person keeps for themselves is left.
    pub fn used_up(&self) -> Result<Vec<i64>> {
        let Some(keep) = self.number("allowance.keep")? else {
            return Ok(Vec::new());
        };
        let mut all = Vec::new();
        for connector in self.connectors()? {
            let used = self
                .allowance(connector.id)?
                .and_then(|seen| seen["week"]["used"].as_f64());
            if used.is_some_and(|used| used >= 100.0 - keep as f64) {
                all.push(connector.id);
            }
        }
        Ok(all)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Waits {
    Disk,
    Day,
    Allowance,
}

impl Waits {
    pub fn name(self) -> Value {
        json!(match self {
            Waits::Disk => "disk",
            Waits::Day => "day",
            Waits::Allowance => "allowance",
        })
    }
}
