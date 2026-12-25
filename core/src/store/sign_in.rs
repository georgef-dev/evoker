//! Who is signed in. A person signs in with a link that works once, and their browser keeps a
//! secret from then on. Only a hash of either is kept here.

use rusqlite::{OptionalExtension, params};

use super::Store;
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

fn hash(secret: &str) -> String {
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
