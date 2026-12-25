//! What offers models, as the person set it up.

use rusqlite::{OptionalExtension, Row as SqlRow, params};

use super::{Store, work};
use crate::caller::Caller;
use crate::connector::Connector;
use crate::error::{Error, Result, refused};
use crate::runtime::Runtime;

pub(super) const CONNECTOR: &str = "id, name, runtime, service, url, key";

fn read(row: &SqlRow) -> rusqlite::Result<(i64, String, String, [Option<String>; 3])> {
    Ok((
        row.get(0)?,
        row.get(1)?,
        row.get(2)?,
        [row.get(3)?, row.get(4)?, row.get(5)?],
    ))
}

fn connector(
    (id, name, runtime, [service, url, key]): (i64, String, String, [Option<String>; 3]),
) -> Result<Connector> {
    Ok(Connector {
        id,
        name,
        runtime: runtime.parse()?,
        service,
        url,
        key,
    })
}

impl Store {
    pub fn connectors(&self) -> Result<Vec<Connector>> {
        self.conn
            .prepare(&format!("SELECT {CONNECTOR} FROM connectors ORDER BY id"))?
            .query_map([], read)?
            .map(|found| connector(found?))
            .collect()
    }

    pub fn connector(&self, id: i64) -> Result<Connector> {
        self.conn
            .query_row(
                &format!("SELECT {CONNECTOR} FROM connectors WHERE id = ?"),
                [id],
                read,
            )
            .optional()?
            .map_or_else(|| Err(Error::Missing(format!("connector {id}"))), connector)
    }

    /// The connector somebody means who names only a program.
    pub fn connector_of(&self, runtime: Runtime) -> Result<i64> {
        self.conn
            .query_row(
                "SELECT id FROM connectors WHERE runtime = ? ORDER BY key IS NOT NULL, url IS NOT NULL, id",
                [runtime.to_string()],
                |row| row.get(0),
            )
            .optional()?
            .map_or_else(
                || refused(format!("there is no connector for {}", runtime.title())),
                Ok,
            )
    }

    pub fn add_connector(&mut self, by: &Caller, new: &Connector) -> Result<i64> {
        work::person(by)?;
        new.check()?;
        self.check_connector_name(0, &new.name)?;
        self.conn.execute(
            "INSERT INTO connectors (name, runtime, service, url, key) VALUES (?, ?, ?, ?, ?)",
            params![
                new.name.trim(),
                new.runtime.to_string(),
                new.service,
                new.url,
                new.key
            ],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    /// Gives it another name, and another token if there is one. Its agents go on with that.
    pub fn change_connector(
        &mut self,
        by: &Caller,
        id: i64,
        name: &str,
        key: Option<&str>,
    ) -> Result<()> {
        work::person(by)?;
        let mut now = self.connector(id)?;
        self.check_connector_name(id, name)?;
        if let Some(key) = key {
            if now.is_computers() {
                return refused("this one has no token. Add another connector for it");
            }
            now.key = Some(key.trim().into());
            now.check()?;
        }
        self.write(|tx| {
            tx.execute(
                "UPDATE connectors SET name = ?, key = ? WHERE id = ?",
                params![name.trim(), now.key, id],
            )?;
            if key.is_some() {
                // The limit was the other account's.
                tx.execute(
                    "UPDATE agents SET paused_until = NULL WHERE connector = ?",
                    [id],
                )?;
                tx.execute(
                    "DELETE FROM settings WHERE name = ?",
                    [format!("allowance.seen.{id}")],
                )?;
            }
            Ok(())
        })
    }

    pub fn remove_connector(&mut self, by: &Caller, id: i64) -> Result<()> {
        work::person(by)?;
        let used: Option<String> = self.conn.query_row(
            "SELECT group_concat(name, ', ') FROM agents WHERE connector = ? AND retired = 0",
            [id],
            |row| row.get(0),
        )?;
        if let Some(used) = used {
            return refused(format!("still used by {used}. Give them another one first"));
        }
        self.write(|tx| {
            tx.execute(
                "UPDATE agents SET connector = NULL WHERE connector = ?",
                [id],
            )?;
            tx.execute("DELETE FROM connectors WHERE id = ?", [id])?;
            tx.execute(
                "DELETE FROM settings WHERE name = ?",
                [format!("allowance.seen.{id}")],
            )?;
            Ok(())
        })
    }

    fn check_connector_name(&self, id: i64, name: &str) -> Result<()> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 40 {
            return refused("give it a name of at most 40 letters");
        }
        let taken = self
            .conn
            .prepare("SELECT 1 FROM connectors WHERE name = ? AND id <> ?")?
            .exists(params![name, id])?;
        if taken {
            return refused(format!("there is a connector called {name}"));
        }
        Ok(())
    }
}
