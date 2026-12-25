//! What stays when a person goes back to a backup.

use rusqlite::params_from_iter;

use super::{Store, record, work};
use crate::caller::Caller;
use crate::error::Result;

/// Who is signed in stays so, and no id is given twice: whoever listens has seen those there were,
/// and folders are named by them.
pub struct Stays {
    people: Vec<Row>,
    sign_ins: Vec<Row>,
    pushes: Vec<Row>,
    passwords: Vec<Row>,
    passkeys: Vec<Row>,
    last: Vec<Row>,
}

type Row = Vec<rusqlite::types::Value>;

impl Store {
    pub fn what_stays(&self) -> Result<Stays> {
        let all = |sql: &str| -> Result<Vec<Row>> {
            let mut statement = self.conn.prepare(sql)?;
            let columns = statement.column_count();
            Ok(statement
                .query_map([], |row| (0..columns).map(|at| row.get(at)).collect())?
                .collect::<rusqlite::Result<_>>()?)
        };
        Ok(Stays {
            people: all("SELECT id, name FROM people")?,
            sign_ins: all("SELECT hash, person, once, until, device, seen_at FROM sign_ins")?,
            pushes: all("SELECT sign_in, endpoint, key, auth, kinds FROM pushes")?,
            passwords: all("SELECT person, salt, hash, rounds FROM passwords")?,
            passkeys: all("SELECT id, person, key, alg, origin, title, made_at FROM passkeys")?,
            last: all("SELECT name, seq FROM sqlite_sequence")?,
        })
    }

    /// Settles into a backup that was made at a time.
    pub fn went_back(&mut self, stays: &Stays, at: i64) -> Result<()> {
        self.recover()?;
        self.write(|tx| {
            for person in &stays.people {
                tx.execute(
                    "INSERT INTO people VALUES (?, ?) ON CONFLICT DO NOTHING",
                    params_from_iter(person),
                )?;
            }
            tx.execute("DELETE FROM sign_ins", [])?;
            for sign_in in &stays.sign_ins {
                tx.execute(
                    "INSERT INTO sign_ins (hash, person, once, until, device, seen_at)
                     SELECT ?1, id, ?3, ?4, ?5, ?6 FROM people WHERE id = ?2",
                    params_from_iter(sign_in),
                )?;
            }
            // A passkey that was removed since does not work again.
            tx.execute_batch("DELETE FROM passwords; DELETE FROM passkeys;")?;
            for password in &stays.passwords {
                tx.execute(
                    "INSERT INTO passwords SELECT ?1, ?2, ?3, ?4 FROM people WHERE id = ?1",
                    params_from_iter(password),
                )?;
            }
            for passkey in &stays.passkeys {
                tx.execute(
                    "INSERT INTO passkeys SELECT ?1, id, ?3, ?4, ?5, ?6, ?7 FROM people WHERE id = ?2",
                    params_from_iter(passkey),
                )?;
            }
            for push in &stays.pushes {
                tx.execute(
                    "INSERT INTO pushes SELECT ?1, ?2, ?3, ?4, ?5 FROM sign_ins WHERE hash = ?1",
                    params_from_iter(push),
                )?;
            }
            // What happened until then is no news.
            tx.execute("DELETE FROM settings WHERE name LIKE 'push.seen'", [])?;
            for last in &stays.last {
                let there = tx.execute(
                    "UPDATE sqlite_sequence SET seq = max(seq, ?2) WHERE name = ?1",
                    params_from_iter(last),
                )?;
                if there == 0 {
                    tx.execute("INSERT INTO sqlite_sequence VALUES (?, ?)", params_from_iter(last))?;
                }
            }
            // The folders work was done in are gone.
            tx.execute("UPDATE work SET session = NULL", [])?;
            let at = jiff::Timestamp::from_second(at).unwrap_or_default();
            let at = at.to_zoned(jiff::tz::TimeZone::system());
            work::message(
                tx,
                "evoker",
                &format!(
                    "Everything is as it was on {}. How it was before that is a backup too, in Settings.",
                    at.strftime("%B %-d, %H:%M")
                ),
            )?;
            record(tx, &Caller::Agent(None), "add-on.changed", "AddOn", 0)
        })
    }
}
