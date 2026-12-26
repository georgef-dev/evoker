//! Files a person gives in the chat, and which work they go to.

use rusqlite::{OptionalExtension, Transaction, params};

use super::work::person;
use super::{NOW, Store};
use crate::caller::Caller;
use crate::error::{Error, Result, refused};

/// How many go with one message.
const MOST: usize = 10;

/// A file as an agent gets it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Given {
    pub id: i64,
    /// Its name in the agent's folder.
    pub name: String,
}

impl Given {
    fn new(id: i64, name: &str) -> Given {
        let plain = |c: char| c.is_ascii_alphanumeric() || ".-_".contains(c);
        let name: String = name
            .chars()
            .rev()
            .take(60)
            .map(|c| if plain(c) { c } else { '_' })
            .collect();
        let name: String = name.chars().rev().collect();
        Given {
            id,
            name: format!("{id}-{name}"),
        }
    }

    /// Something earlier work made, which has numbers of its own.
    fn made(id: i64, name: &str) -> Given {
        let Given { id, name } = Given::new(id, name);
        Given {
            id,
            name: format!("artifact-{name}"),
        }
    }

    pub fn path(&self) -> String {
        format!("{}/{}", crate::sandbox::FILES, self.name)
    }
}

impl Store {
    /// Keeps the name of a file that a person is about to send.
    pub fn add_file(&mut self, by: &Caller, name: &str, bytes: u64) -> Result<i64> {
        person(by)?;
        let name = name.rsplit(['/', '\\']).next().unwrap_or_default();
        let name: String = name.chars().filter(|c| !c.is_control()).take(200).collect();
        let name = if name.trim().is_empty() {
            "file"
        } else {
            &name
        };
        self.conn.execute(
            &format!("INSERT INTO files (name, bytes, by, created_at) VALUES (?, ?, ?, {NOW})"),
            params![name, i64::try_from(bytes).unwrap_or_default(), by.key()],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    /// Forgets what was never sent, and says which those were.
    pub fn forget_files(&mut self) -> Result<Vec<i64>> {
        Ok(self
            .conn
            .prepare(
                "DELETE FROM files WHERE message IS NULL
                    AND created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day') RETURNING id",
            )?
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?)
    }

    /// Whether these can go to a part of some work, or to new work from the chat.
    pub fn check_files(&self, from: Option<i64>, files: &[i64]) -> Result<()> {
        for file in files {
            let there: bool = self.conn.query_row(
                "SELECT EXISTS (SELECT 1 FROM files WHERE id = ?1 AND message IS NOT NULL
                    AND (?2 IS NULL OR id IN (SELECT file FROM work_files WHERE work = ?2)))",
                params![file, from],
                |row| row.get(0),
            )?;
            if !there {
                return Err(Error::Missing(format!("File {file}")));
            }
        }
        Ok(())
    }

    /// What some work attached, as an agent gets it.
    pub fn artifact(&self, id: i64) -> Result<Given> {
        self.conn
            .query_row("SELECT name FROM artifacts WHERE id = ?", [id], |row| {
                Ok(Given::made(id, &row.get::<_, String>(0)?))
            })
            .optional()?
            .ok_or_else(|| Error::Missing(format!("Artifact {id}")))
    }

    pub fn give_files(&mut self, work: i64, files: &[i64]) -> Result<()> {
        self.write(|tx| {
            for file in files {
                tx.execute(
                    "INSERT OR IGNORE INTO work_files VALUES (?, ?)",
                    [work, *file],
                )?;
            }
            Ok(())
        })
    }
}

/// Sends files with a message.
pub(super) fn attach(tx: &Transaction, by: &Caller, message: i64, files: &[i64]) -> Result<()> {
    if files.is_empty() {
        return Ok(());
    }
    person(by)?;
    if files.len() > MOST {
        return refused(format!("send at most {MOST} files at once"));
    }
    for file in files {
        let sent = tx.execute(
            "UPDATE files SET message = ? WHERE id = ? AND by = ? AND message IS NULL",
            params![message, file, by.key()],
        )?;
        if sent == 0 {
            return Err(Error::Missing(format!("File {file}")));
        }
    }
    Ok(())
}

/// What the agent of some work gets, or, without, whoever answers in the chat or a thread: all of the
/// messages it reads.
pub(super) fn given(
    tx: &Transaction,
    work: Option<i64>,
    thread: Option<i64>,
) -> Result<Vec<Given>> {
    let sql = match work {
        Some(_) => {
            "SELECT id, name FROM files JOIN work_files ON file = id WHERE work = ?1 AND ?2 IS NULL ORDER BY id"
        }
        None => {
            "SELECT id, name FROM files WHERE ?1 IS NULL AND message IN
                 (SELECT coalesce(copy_of, id) FROM messages WHERE thread IS ?2 ORDER BY id DESC LIMIT 40)
              ORDER BY id"
        }
    };
    Ok(tx
        .prepare(sql)?
        .query_map([work, thread], |row| {
            Ok(Given::new(row.get(0)?, &row.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<_>>()?)
}

/// The files of a chat, as whoever answers in it is told of them.
pub(super) fn listed(tx: &Transaction, thread: Option<i64>) -> Result<String> {
    let files = given(tx, None, thread)?;
    if files.is_empty() {
        return Ok(String::new());
    }
    let mut list =
        "\n\nThe files they gave are here. Look at those that matter for your answer:\n".to_owned();
    for file in files {
        list += &format!("- file {}: {}\n", file.id, file.path());
    }
    Ok(list)
}
