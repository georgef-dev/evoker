//! Everything that waits for the person, in one list: what they were asked, changes that go in on
//! their word, repositories that lost touch with where they came from, a disk that is almost full, and what add-ons put there.

use rusqlite::{OptionalExtension, params};

use super::{NOW, Store, record};
use crate::caller::{Caller, Permission};
use crate::error::{Result, refused};

/// How many things of one add-on can wait at the same time.
const MOST: usize = 50;

/// Something an add-on says waits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Put {
    pub key: String,
    pub title: String,
    pub text: String,
    /// The page of the add-on where it is settled.
    pub page: String,
    /// What the button says that leads there.
    pub does: String,
    /// Whether devices are told when it is new.
    pub tell: bool,
}

/// One thing that waits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Need {
    pub id: String,
    pub title: String,
    pub text: String,
    pub since: String,
    pub question: Option<i64>,
    pub work: Option<i64>,
    pub repository: Option<i64>,
    pub add_on: Option<String>,
    /// Where it is settled, as in the address after `#`.
    pub page: Option<String>,
    pub does: Option<String>,
}

/// What the person sees beside the button that lets a change go in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Approval {
    pub changes: String,
    pub checked: String,
    /// Whether no check passed, or one failed.
    pub unchecked: bool,
    pub goes: String,
}

/// Question 1, work 2, repository 3, what add-ons put 4, and the disk 5.
const ALL: &str = "
    SELECT 1, q.id, coalesce(h.title, w.title, ''), q.text, q.created_at, NULL,
           '/add-on/' || substr(h.by, 8) || h.page, NULL
      FROM questions q LEFT JOIN work w ON w.id = q.work LEFT JOIN threads h ON h.id = q.thread
     WHERE q.answer IS NULL
    UNION ALL
    SELECT 2, w.id, w.title, coalesce(w.answer, ''),
           coalesce((SELECT max(at) FROM events WHERE what = 'work.held' AND thing = w.id), w.created_at),
           NULL, '/add-on/' || substr(h.by, 8) || h.page, NULL
      FROM work w LEFT JOIN threads h ON h.id = w.thread WHERE w.state = 'HELD' AND w.stage = 'HOLD'
    UNION ALL
    SELECT 3, r.id, r.owner || '/' || r.name, m.error, m.failing, NULL, NULL, NULL
      FROM remotes m JOIN repositories r ON r.id = m.repository
     WHERE m.error IS NOT NULL AND m.fetched_at > m.failing
    UNION ALL
    SELECT 4, n.id, n.title, n.text, n.since, n.add_on, n.open, n.does
      FROM needs n JOIN add_ons a ON a.name = n.add_on AND a.is_on
    UNION ALL
    SELECT 5, id, 'The disk is almost full', text, since, NULL, '/settings/evoker', 'See the space' FROM disk
    ORDER BY 5 DESC, 1, 2 DESC LIMIT 200";

impl Store {
    /// All that waits, the newest first.
    pub fn all_needs(&self, by: &Caller) -> Result<Vec<Need>> {
        by.check(&Permission::WorkRead)?;
        Ok(self
            .conn
            .prepare_cached(ALL)?
            .query_map([], |row| {
                let (kind, id): (i64, i64) = (row.get(0)?, row.get(1)?);
                let is = |one| (kind == one).then_some(id);
                let called =
                    ["question", "work", "repository", "need", "disk"][(kind - 1) as usize];
                Ok(Need {
                    id: format!("{called}-{id}"),
                    title: row.get(2)?,
                    text: row.get(3)?,
                    since: row.get(4)?,
                    question: is(1),
                    work: is(2),
                    repository: is(3),
                    add_on: row.get(5)?,
                    page: row.get(6)?,
                    does: row.get(7)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?)
    }

    /// All that waits for the person in an add-on, in place of what it said before. Whether that
    /// changed anything.
    pub fn set_needs(&mut self, by: &Caller, all: &[Put]) -> Result<bool> {
        by.check(&Permission::Notify)?;
        let Caller::AddOn { name, .. } = by else {
            return refused("only an add-on says what waits in it");
        };
        if all.len() > MOST {
            return refused(format!("at most {MOST} things of an add-on can wait"));
        }
        for (index, one) in all.iter().enumerate() {
            let fits = |text: &str, most| !text.trim().is_empty() && text.chars().count() <= most;
            if !fits(&one.key, 100) || !fits(&one.title, 80) || !fits(&one.does, 30) {
                return refused(
                    "what waits has a key of at most 100 letters, a title of at most 80, and a \
                     button of at most 30",
                );
            }
            if one.text.chars().count() > 600 {
                return refused("what waits is told in at most 600 letters");
            }
            if !one.page.starts_with('/') {
                return refused(format!("the path {:?} must begin with /", one.page));
            }
            if all[..index].iter().any(|other| other.key == one.key) {
                return refused(format!("two things that wait have the key {:?}", one.key));
            }
        }
        self.write(|tx| {
            let before: Vec<(i64, String)> = tx
                .prepare("SELECT id, key FROM needs WHERE add_on = ?")?
                .query_map([name], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?;
            let mut changed = false;
            for (id, _) in before
                .iter()
                .filter(|(_, key)| !all.iter().any(|one| one.key == *key))
            {
                tx.execute("DELETE FROM needs WHERE id = ?", [id])?;
                record(tx, by, "need.gone", "Need", *id)?;
                changed = true;
            }
            for one in all {
                let open = format!("/add-on/{name}{}", one.page);
                if let Some((id, _)) = before.iter().find(|(_, key)| *key == one.key) {
                    let new = tx.execute(
                        "UPDATE needs SET title = ?1, text = ?2, open = ?3, does = ?4 WHERE id = ?5
                            AND (title <> ?1 OR text <> ?2 OR open <> ?3 OR does <> ?4)",
                        params![one.title, one.text, open, one.does, id],
                    )?;
                    if new > 0 {
                        record(tx, by, "need.changed", "Need", *id)?;
                        changed = true;
                    }
                    continue;
                }
                tx.execute(
                    &format!(
                        "INSERT INTO needs (add_on, key, title, text, open, does, tell, since)
                         VALUES (?, ?, ?, ?, ?, ?, ?, {NOW})"
                    ),
                    params![name, one.key, one.title, one.text, open, one.does, one.tell],
                )?;
                record(tx, by, "need.added", "Need", tx.last_insert_rowid())?;
                changed = true;
            }
            Ok(changed)
        })
    }

    /// Notes how much a change touches.
    pub fn touches(&mut self, work: i64, files: i64, added: i64, removed: i64) -> Result<()> {
        self.conn.execute(
            "UPDATE work SET changed = json_object('files', ?, 'added', ?, 'removed', ?) WHERE id = ?",
            params![files, added, removed, work],
        )?;
        Ok(())
    }

    /// What there is to know about a change that waits for the person's word. Nothing for other work.
    pub fn approval(&self, work: i64) -> Result<Option<Approval>> {
        type Found = (Option<(i64, i64, i64)>, Option<(String, String)>);
        let found: Option<Found> = self
            .conn
            .query_row(
                "SELECT changed ->> 'files', changed ->> 'added', changed ->> 'removed', m.sends, m.url
                   FROM work LEFT JOIN remotes m ON m.repository = work.repository
                  WHERE id = ? AND state = 'HELD' AND stage = 'HOLD'",
                [work],
                |row| {
                    let files: Option<i64> = row.get(0)?;
                    let sends: Option<String> = row.get(3)?;
                    Ok((
                        files
                            .map(|files| Ok::<_, rusqlite::Error>((files, row.get(1)?, row.get(2)?)))
                            .transpose()?,
                        sends
                            .map(|sends| Ok::<_, rusqlite::Error>((sends, row.get(4)?)))
                            .transpose()?,
                    ))
                },
            )
            .optional()?;
        let Some((changed, remote)) = found else {
            return Ok(None);
        };
        // The same check done again counts once, as it came out last.
        let checks: Vec<(String, Option<bool>)> = self
            .conn
            .prepare_cached(
                "WITH RECURSIVE down(id) AS (VALUES (?1) UNION
                     SELECT work.id FROM work JOIN down ON part_of = down.id)
                 SELECT how, held FROM proof WHERE id IN (
                     SELECT max(id) FROM proof WHERE work IN (SELECT id FROM down) GROUP BY how, claim)",
            )?
            .query_map([work], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let good = |how: &str| {
            checks
                .iter()
                .any(|(is, held)| is == how && *held == Some(true))
        };
        let failed = checks
            .iter()
            .filter(|(_, held)| *held == Some(false))
            .count();
        let open = checks.iter().filter(|(how, _)| how == "NONE").count();
        let mut said: Vec<String> = [
            ("TESTS", "its tests pass"),
            ("REVIEW", "another agent reviewed it"),
            ("MODEL", "a formal model of it holds"),
        ]
        .iter()
        .filter(|(how, _)| good(how))
        .map(|(_, words)| (*words).to_owned())
        .collect();
        let unchecked = said.is_empty() || failed > 0;
        if said.is_empty() {
            said.push("nobody checked it".into());
        }
        if failed > 0 {
            said.push(many(failed as i64, "check failed", "checks failed"));
        }
        if open > 0 {
            said.push(many(
                open as i64,
                "thing was not checked",
                "things were not checked",
            ));
        }
        Ok(Some(Approval {
            changes: changed.map_or_else(
                || "What was asked".into(),
                |(files, added, removed)| {
                    format!(
                        "{}, with {} added and {removed} removed",
                        many(files, "file", "files"),
                        many(added, "line", "lines"),
                    )
                },
            ),
            checked: sentence(&said.join(", ")),
            unchecked,
            goes: goes(remote.as_ref()),
        }))
    }
}

fn many(count: i64, one: &str, more: &str) -> String {
    format!("{count} {}", if count == 1 { one } else { more })
}

fn sentence(text: &str) -> String {
    let mut letters = text.chars();
    letters.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(letters).collect()
    })
}

fn goes(remote: Option<&(String, String)>) -> String {
    let Some((sends, url)) = remote else {
        return "Into the newest version, in Evoker".into();
    };
    let host = url
        .split("//")
        .nth(1)
        .and_then(|rest| rest.split('/').next())
        .map_or("where it came from", |host| {
            if host == "github.com" { "GitHub" } else { host }
        });
    match sends.as_str() {
        "PULL_REQUEST" => format!("To {host}, as a pull request"),
        "PUSH" => format!("Into the newest version, here and on {host}"),
        _ => format!("Into the newest version, in Evoker and not on {host}"),
    }
}
