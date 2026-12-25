//! Repositories that are elsewhere too.

use rusqlite::{OptionalExtension, params};

use super::work::person;
use super::{NOW, Store, record};
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};

pub const SENDS: [&str; 3] = ["PULL_REQUEST", "PUSH", "HERE"];

#[derive(Debug, Clone)]
pub struct Remote {
    pub repository: i64,
    pub url: String,
    pub branch: String,
    pub sends: String,
}

impl Store {
    pub fn remote(&self, repository: i64) -> Result<Option<Remote>> {
        Ok(self
            .conn
            .query_row(
                "SELECT repository, url, branch, sends FROM remotes WHERE repository = ?",
                [repository],
                remote,
            )
            .optional()?)
    }

    /// Those not looked at in this many minutes.
    pub fn remotes_older(&self, minutes: i64) -> Result<Vec<Remote>> {
        Ok(self
            .conn
            .prepare_cached(
                "SELECT repository, url, branch, sends FROM remotes
                  WHERE coalesce(fetched_at, '') < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)",
            )?
            .query_map([format!("-{minutes} minutes")], remote)?
            .collect::<rusqlite::Result<_>>()?)
    }

    /// Names a repository that is elsewhere, and gives its id.
    pub fn bring_in(&mut self, by: &Caller, url: &str, branch: &str, sends: &str) -> Result<i64> {
        person(by)?;
        check_sends(sends)?;
        let there: Option<i64> = self
            .conn
            .query_row(
                "SELECT repository FROM remotes WHERE url = ?",
                [url],
                |row| row.get(0),
            )
            .optional()?;
        if there.is_some() {
            return refused("you have this one already");
        }
        let place = url.trim_start_matches("https://").trim_end_matches(".git");
        let last = place.rsplit('/').next().unwrap_or_default().to_lowercase();
        let plain: String = last
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect();
        let plain = plain.trim_matches('-');
        let plain = if plain.is_empty() {
            "repository"
        } else {
            plain
        };
        let mut name = plain.to_owned();
        for next in 2.. {
            let taken: bool = self.conn.query_row(
                "SELECT EXISTS (SELECT 1 FROM repositories WHERE name = ?)",
                [&name],
                |row| row.get(0),
            )?;
            if !taken {
                break;
            }
            name = format!("{plain}-{next}");
        }
        let id = self.add_repository(by, &name, &format!("From {place}"))?;
        self.set_remote(by, id, url, branch, sends)?;
        Ok(id)
    }

    pub fn set_remote(
        &mut self,
        by: &Caller,
        repository: i64,
        url: &str,
        branch: &str,
        sends: &str,
    ) -> Result<()> {
        person(by)?;
        self.connected(by, repository, url, branch, sends)
    }

    /// Says where one is that was just made there.
    pub fn connect(&mut self, by: &Caller, repository: i64, url: &str, sends: &str) -> Result<()> {
        by.check(&Permission::RepositoriesMake)?;
        if self.remote(repository)?.is_some() {
            return refused("it is elsewhere already");
        }
        self.connected(by, repository, url, crate::git::MAIN, sends)
    }

    pub fn is_connected(&self, url: &str) -> Result<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM remotes WHERE url = ? COLLATE NOCASE)",
            [url],
            |row| row.get(0),
        )?)
    }

    fn connected(
        &mut self,
        by: &Caller,
        repository: i64,
        url: &str,
        branch: &str,
        sends: &str,
    ) -> Result<()> {
        check_sends(sends)?;
        self.write(|tx| {
            tx.execute(
                "INSERT INTO remotes (repository, url, branch, sends) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT DO UPDATE SET url = ?2, branch = ?3, sends = ?4",
                params![repository, url, branch, sends],
            )?;
            record(tx, by, "repository.changed", "Repository", repository)
        })
    }

    /// Notes that a repository was compared with the one elsewhere, and what went wrong.
    pub fn looked_at(&mut self, repository: i64, error: Option<&str>) -> Result<()> {
        self.write(|tx| {
            let before: Option<String> = tx.query_row(
                "SELECT error FROM remotes WHERE repository = ?",
                [repository],
                |row| row.get(0),
            )?;
            tx.execute(
                &format!("UPDATE remotes SET fetched_at = {NOW}, error = ? WHERE repository = ?"),
                params![error, repository],
            )?;
            if before.as_deref() != error {
                // So that it shows. Nothing in it changed.
                record(
                    tx,
                    &Caller::Agent(None),
                    "repository.seen",
                    "Repository",
                    repository,
                )?;
            }
            Ok(())
        })
    }

    /// Asks the person to bring a repository in.
    pub fn ask_to_bring_in(&mut self, work: Option<i64>, url: &str) -> Result<()> {
        self.write(|tx| {
            super::work::add_question(
                tx,
                work,
                &format!("Bring in the repository {url}? Agents then work on a copy of it here."),
                &["Yes".into(), "No".into()],
                Some(&format!("bring {url}")),
            )?;
            Ok(())
        })
    }

    /// Asks the person to put one that is only here on GitHub too, for the add-on they use.
    pub fn ask_to_put(
        &mut self,
        by: &Caller,
        repository: i64,
        owner: &str,
        name: &str,
    ) -> Result<()> {
        by.check(&Permission::RepositoriesRead)?;
        by.check(&Permission::RepositoriesMake)?;
        let (known, _) = self.repository_name(repository)?;
        if self.remote(repository)?.is_some() {
            return refused("it is elsewhere already");
        }
        self.write(|tx| {
            // Whoever asks again changed their mind about where.
            tx.execute(
                &format!(
                    "UPDATE questions SET answer = 'Asked anew', answered_at = {NOW}
                      WHERE answer IS NULL AND does LIKE ?"
                ),
                [format!("github {repository} %")],
            )?;
            super::work::add_question(
                tx,
                None,
                &format!(
                    "Put **{known}** on GitHub, as **{owner}/{name}**? It is private there, and what \
                     agents finish goes to it by itself."
                ),
                &["Yes".into(), "No".into()],
                Some(&format!("github {repository} {owner} {name}")),
            )?;
            Ok(())
        })
    }

    /// The repository a yes to this question puts on GitHub, under whom, and its name there.
    pub fn to_put(&self, question: i64) -> Result<Option<(i64, String, String)>> {
        let Some(does) = self.does(question)? else {
            return Ok(None);
        };
        let mut parts = does.split(' ');
        Ok(
            match (parts.next(), parts.next(), parts.next(), parts.next()) {
                (Some("github"), Some(id), Some(owner), Some(name)) => id
                    .parse()
                    .ok()
                    .map(|id| (id, owner.to_owned(), name.to_owned())),
                _ => None,
            },
        )
    }

    /// What a yes to an open question does.
    fn does(&self, question: i64) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT does FROM questions WHERE id = ? AND answer IS NULL",
                [question],
                |row| row.get(0),
            )
            .optional()?
            .flatten())
    }

    /// The address a yes to this question brings in, if it is about that.
    pub fn to_bring_in(&self, question: i64) -> Result<Option<String>> {
        Ok(self
            .does(question)?
            .and_then(|does| Some(does.strip_prefix("bring ")?.to_owned())))
    }

    pub fn repository_name(&self, id: i64) -> Result<(String, String)> {
        self.conn
            .query_row(
                "SELECT name, about FROM repositories WHERE id = ?",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| Error::Missing(format!("Repository {id}")))
    }
}

fn remote(row: &rusqlite::Row) -> rusqlite::Result<Remote> {
    Ok(Remote {
        repository: row.get(0)?,
        url: row.get(1)?,
        branch: row.get(2)?,
        sends: row.get(3)?,
    })
}

fn check_sends(sends: &str) -> Result<()> {
    if SENDS.contains(&sends) {
        return Ok(());
    }
    refused(format!("it sends as one of {}", SENDS.join(", ")))
}
