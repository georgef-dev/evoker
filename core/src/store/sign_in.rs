//! Who is signed in. A person signs in with a link that works once, and their browser keeps a
//! secret from then on. Only a hash of either is kept here.

use rusqlite::{OptionalExtension, params};

use serde_json::{Value, json};

use super::Store;
use crate::caller::Caller;
use crate::error::{Result, refused};

const LINK_SECONDS: i64 = 15 * 60;
const SIGNED_IN_SECONDS: i64 = 60 * 24 * 60 * 60;

pub(super) fn secret() -> Result<String> {
    let mut bytes = [0u8; 32];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom")?, &mut bytes)?;
    Ok(hex(&bytes))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub(super) fn hash(secret: &str) -> String {
    hex(ring::digest::digest(&ring::digest::SHA256, secret.as_bytes()).as_ref())
}

impl Store {
    /// Makes a code that signs a person in, once, soon. Whoever can run this has the host.
    pub fn invite(&mut self, name: &str) -> Result<String> {
        let code = secret()?;
        self.write(|tx| {
            tx.execute("INSERT OR IGNORE INTO people (name) VALUES (?)", [name])?;
            tx.execute(
                "INSERT INTO sign_ins (hash, person, once, until)
                 SELECT ?, id, 1, unixepoch() + ? FROM people WHERE name = ?",
                params![hash(&code), LINK_SECONDS, name],
            )?;
            Ok(())
        })?;
        Ok(code)
    }

    pub fn has_people(&self) -> Result<bool> {
        // Somebody whose link was never opened is not in yet.
        Ok(self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM sign_ins WHERE NOT once)",
            [],
            |row| row.get(0),
        )?)
    }

    /// Takes a code, and gives the secret the browser keeps.
    pub fn sign_in(&mut self, code: &str) -> Result<String> {
        let kept = secret()?;
        self.write(|tx| {
            let person: Option<i64> = tx
                .query_row(
                    "DELETE FROM sign_ins WHERE hash = ? AND once AND until > unixepoch()
                     RETURNING person",
                    [hash(code)],
                    |row| row.get(0),
                )
                .optional()?;
            let Some(person) = person else {
                return refused("this link was used, or is too old: make a new one");
            };
            tx.execute(
                "INSERT INTO sign_ins (hash, person, once, until) VALUES (?, ?, 0, unixepoch() + ?)",
                params![hash(&kept), person, SIGNED_IN_SECONDS],
            )?;
            Ok(())
        })?;
        Ok(kept)
    }

    /// Makes a code for another device of somebody who is signed in.
    pub fn invite_device(&mut self, by: &Caller) -> Result<String> {
        let name = match by {
            Caller::Person(id) => self.person_name(*id)?,
            _ => None,
        };
        match name {
            Some(name) => self.invite(&name),
            None => refused("sign in first"),
        }
    }

    /// Notes that a device is here.
    pub fn here(&self, secret: &str, device: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE sign_ins SET device = ?1, seen_at = unixepoch() WHERE hash = ?2
                AND (device IS NOT ?1 OR coalesce(seen_at, 0) < unixepoch() - 600)",
            params![device, hash(secret)],
        )?;
        Ok(())
    }

    /// The devices a person is signed in on, the one that asks first.
    pub fn devices(&self, by: &Caller, secret: &str) -> Result<Vec<Value>> {
        let Caller::Person(person) = by else {
            return Ok(Vec::new());
        };
        Ok(self
            .conn
            .prepare(
                "SELECT substr(hash, 1, 16), device, seen_at, hash = ?2, (SELECT kinds FROM pushes WHERE sign_in = hash)
                   FROM sign_ins
                  WHERE person = ?1 AND NOT once AND until > unixepoch()
                  ORDER BY hash = ?2 DESC, seen_at DESC",
            )?
            .query_map(params![person, hash(secret)], |row| {
                Ok(json!({ "id": row.get::<_, String>(0)?, "name": row.get::<_, Option<String>>(1)?,
                    "seenAt": row.get::<_, Option<i64>>(2)?, "here": row.get::<_, bool>(3)?,
                    "kinds": row.get::<_, Option<String>>(4)?
                        .and_then(|kinds| serde_json::from_str::<Value>(&kinds).ok()) }))
            })?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn sign_out_device(&mut self, by: &Caller, id: &str) -> Result<()> {
        let Caller::Person(person) = by else {
            return refused("sign in first");
        };
        self.conn.execute(
            "DELETE FROM sign_ins WHERE person = ? AND substr(hash, 1, 16) = ? AND NOT once",
            params![person, id],
        )?;
        Ok(())
    }

    /// Whose browser keeps this secret.
    pub fn signed_in(&self, secret: &str) -> Result<Option<i64>> {
        Ok(self
            .conn
            .query_row(
                "SELECT person FROM sign_ins WHERE hash = ? AND NOT once AND until > unixepoch()",
                [hash(secret)],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub fn person_name(&self, id: i64) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT name FROM people WHERE id = ?", [id], |row| {
                row.get(0)
            })
            .optional()?)
    }

    pub fn sign_out(&mut self, secret: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM sign_ins WHERE hash = ?", [hash(secret)])?;
        Ok(())
    }
}
