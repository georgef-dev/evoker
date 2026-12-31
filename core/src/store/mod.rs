//! What Evoker keeps, in one SQLite database.

mod add_ons;
mod back;
mod connectors;
mod disk;
mod files;
mod formal;
mod going;
mod held;
mod limits;
mod needs;
mod notify;
mod remotes;
mod settings;
mod sign_in;
mod threads;
mod work;

use std::path::Path;

pub use add_ons::{Installed, Rule};
pub use files::Given;
pub use formal::ToCheck;
pub use going::{Going, UnderWay};
pub use held::{Held, Needs, SEND_AGAIN, own_line};
pub use limits::Limit;
pub use needs::{Approval, Need, Put};
pub use notify::{Note, Push};
pub use remotes::Remote;
pub use settings::Waits;
pub(crate) use settings::at_first;
pub use sign_in::{Passkey, Password};
pub use threads::{Before, OpenThread};
pub(crate) use work::person;
pub use work::{Agent, Due, Outcome, Turn};

use rusqlite::{Connection, OptionalExtension, Transaction, params, params_from_iter};
use serde_json::{Map, Value};

use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};
use crate::shape::Shape;

/// A thing as it is kept: its fields by the names the API gives them. A link is an id.
pub type Row = Map<String, Value>;

const MAX_ROW: usize = 256 * 1024;
const MAX_TEXT: usize = 100_000;
const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
/// In order. New ones go last.
const MIGRATIONS: [&str; 20] = [
    include_str!("../schema.sql"),
    include_str!("../add_ons.sql"),
    include_str!("../keys.sql"),
    include_str!("../devices.sql"),
    include_str!("../spending.sql"),
    include_str!("../notify.sql"),
    include_str!("../files.sql"),
    include_str!("../landing.sql"),
    include_str!("../connectors.sql"),
    include_str!("../formal.sql"),
    include_str!("../repositories.sql"),
    include_str!("../signing.sql"),
    include_str!("../going_on.sql"),
    include_str!("../threads.sql"),
    include_str!("../needs.sql"),
    include_str!("../held_models.sql"),
    include_str!("../going.sql"),
    include_str!("../one_home.sql"),
    include_str!("../limits.sql"),
    include_str!("../disk.sql"),
];

pub struct Store {
    conn: Connection,
}

/// What starts work.
pub struct StartWork {
    /// A few words for lists. Without, the beginning of what is asked.
    pub title: Option<String>,
    pub ask: String,
    pub may: String,
    /// The most it may cost. Without, what the person set for one piece of work, and never more.
    pub limit_cents: Option<i64>,
    /// Said again with the same name, it is the same work.
    pub once: Option<String>,
    pub agent: Option<i64>,
    pub repository: Option<i64>,
    pub about: Option<(String, i64)>,
    /// The thing of the add-on whose limit pays for it.
    pub paid_by: Option<(String, i64)>,
    /// Earlier work of the same caller that this carries on, by the same agent with what it has in mind.
    pub continues: Option<i64>,
    /// The thread of the caller it belongs to, and whether its answer is said there.
    pub thread: Option<i64>,
    pub says: bool,
}

/// Where a core type is kept, and its row as JSON.
fn table(name: &str) -> Option<(&'static str, &'static str)> {
    Some(match name {
        "Work" => (
            "work",
            "json_object('title', title, 'ask', ask, 'state', state, 'may', may, 'by', by, 'agent', agent,
              'repository', repository, 'about', CASE WHEN about IS NULL THEN NULL
                ELSE json_object('type', about_type, 'id', about) END,
              'partOf', part_of, 'limitCents', iif(limit_cents < 500000000000, limit_cents, NULL), 'spentCents', spent_cents,
              'answer', answer, 'createdAt', created_at, 'startedAt', started_at,
              'endedAt', ended_at, 'link', link, 'reviews', reviews, 'continues', continues, 'thread', thread, 'says', json(iif(says, 'true', 'false')),
              'waitsFor', iif(state = 'HELD', CASE stage WHEN 'REVIEW' THEN 'REVIEW' WHEN 'HOLD' THEN 'RELEASE' END, NULL),
              'pausedUntil', CASE
                WHEN state = 'WAITING' AND NOT on_parts THEN (SELECT iif(min(coalesce(a.paused_until, 0)) > unixepoch(), min(a.paused_until), NULL)
                  FROM agents a WHERE a.retired = 0 AND a.id = coalesce(work.agent, a.id))
                WHEN state = 'WAITING' OR (state = 'HELD' AND stage = 'REVIEW') THEN (SELECT iif(count(*) = count(until), min(until), NULL)
                  FROM (SELECT iif(p.state = 'WAITING' AND NOT p.on_parts, (SELECT iif(min(coalesce(a.paused_until, 0)) > unixepoch(), min(a.paused_until), NULL)
                      FROM agents a WHERE a.retired = 0 AND a.id = coalesce(p.agent, a.id)), NULL) AS until
                    FROM work p WHERE p.part_of = work.id AND p.state IN ('WAITING', 'WORKING', 'ASKING', 'HELD'))) END)",
        ),
        "Repository" => (
            "repositories",
            "json_object('owner', owner, 'name', name, 'about', about, 'createdAt', created_at,
              'url', (SELECT url FROM remotes WHERE repository = repositories.id),
              'sends', (SELECT sends FROM remotes WHERE repository = repositories.id),
              'problem', (SELECT error FROM remotes WHERE repository = repositories.id))",
        ),
        "Agent" => (
            "agents",
            "json_object('name', name, 'runtime', runtime,
              'connector', (SELECT name FROM connectors WHERE id = agents.connector), 'model', model, 'effort', effort,
              'atOnce', at_once, 'leads', json(iif(leads, 'true', 'false')),
              'retired', json(iif(retired, 'true', 'false')), 'pausedUntil', paused_until,
              'spentWeekCents', (SELECT coalesce(sum(spent_cents), 0) FROM turns WHERE agent = agents.id
                  AND started_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')))",
        ),
        "Question" => (
            "questions",
            "json_object('work', work, 'by', by, 'text', text, 'choices', json(choices),
              'needsYes', json(iif(does IS NULL, 'false', 'true')), 'answer', answer,
              'limitCents', iif(answer IS NULL AND does LIKE 'limit%', iif(pays = 0,
                (SELECT l.limit_cents FROM limits l JOIN work w ON w.paid_type = l.type AND w.paid = l.thing WHERE w.id = questions.work),
                (SELECT iif(limit_cents < 500000000000, limit_cents, NULL) FROM work WHERE id = coalesce(pays, questions.work))), NULL),
              'spentCents', iif(answer IS NULL AND does LIKE 'limit%', iif(pays = 0,
                (SELECT l.before_cents + coalesce(sum(o.spent_cents), 0) FROM work w
                   JOIN limits l ON w.paid_type = l.type AND w.paid = l.thing
                   JOIN work o ON o.paid_type = l.type AND o.paid = l.thing AND o.part_of IS NULL AND o.id > l.counted
                  WHERE w.id = questions.work),
                (SELECT spent_cents FROM work WHERE id = coalesce(pays, questions.work))), NULL),
              'createdAt', created_at, 'answeredAt', answered_at, 'thread', thread)",
        ),
        "Proof" => (
            "proof",
            "json_object('work', work, 'claim', claim, 'how', how,
              'held', json(CASE held WHEN 1 THEN 'true' WHEN 0 THEN 'false' ELSE 'null' END),
              'evidence', evidence, 'createdAt', created_at)",
        ),
        "FormalModel" => (
            "formal_models",
            "json_object('name', name, 'rule', rule, 'repository', repository, 'work', work, 'state', state,
              'inPlace', json(iif(place LIKE 'work:%', 'false', 'true')), 'states', states,
              'seconds', seconds, 'found', found, 'checkedAt', checked_at)",
        ),
        "Artifact" => (
            "artifacts",
            "json_object('work', work, 'name', name, 'bytes', bytes, 'createdAt', created_at)",
        ),
        "File" => (
            "files",
            "json_object('message', message, 'name', name, 'bytes', bytes, 'createdAt', created_at)",
        ),
        "Thread" => (
            "threads",
            "json_object('title', title, 'about', json_object('type', about_type, 'id', about),
              'page', '/add-on/' || substr(by, 8) || page, 'agent', agent, 'knows', knows, 'createdAt', created_at,
              'answering', json(iif(EXISTS (SELECT 1 FROM messages m WHERE m.thread = threads.id
                    AND (m.by LIKE 'person:%' OR m.by LIKE 'program:%')
                    AND m.id > max(begun, (SELECT coalesce(max(message), 0) FROM turns t
                          WHERE t.thread = threads.id AND t.ended_at IS NOT NULL))), 'true', 'false')))",
        ),
        "Message" => (
            "messages",
            "json_object('by', by, 'text', text, 'createdAt', created_at, 'thread', thread,
              'fromChat', json(iif(from_chat, 'true', 'false')), 'did', json(did))",
        ),
        _ => return None,
    })
}

/// The column behind a field that leads to another thing.
fn column(field: &str) -> Result<&'static str> {
    match field {
        "partOf" => Ok("part_of"),
        "repository" => Ok("repository"),
        "work" => Ok("work"),
        "message" => Ok("message"),
        "thread" => Ok("thread"),
        _ => refused(format!("nothing is found by {field}")),
    }
}

impl Store {
    pub fn open(path: &Path) -> Result<Store> {
        Self::ready(Connection::open(path)?)
    }

    pub fn in_memory() -> Result<Store> {
        Self::ready(Connection::open_in_memory()?)
    }

    fn ready(mut conn: Connection) -> Result<Store> {
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        // A table that others point to can only be made anew while this is off.
        conn.pragma_update(None, "foreign_keys", "OFF")?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let ahead = Self::check_version(&tx)?;
        for migration in ahead {
            tx.execute_batch(migration)?;
        }
        tx.pragma_update(None, "user_version", MIGRATIONS.len() as i64)?;
        if !ahead.is_empty() && tx.prepare("PRAGMA foreign_key_check")?.exists([])? {
            return refused("the database could not be brought to this version");
        }
        tx.commit()?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        Ok(Store { conn })
    }

    /// What is still to be done to a database to bring it here.
    pub fn check_version(conn: &Connection) -> Result<&'static [&'static str]> {
        let done: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        let done = usize::try_from(done).unwrap_or(usize::MAX);
        match MIGRATIONS.get(done..) {
            Some(ahead) => Ok(ahead),
            None => refused("a newer Evoker wrote this database"),
        }
    }

    /// Reads one thing for a caller. Every way through the API to a thing goes through here or
    /// through [`Store::page`], and both refuse what the caller may not see.
    pub fn read(&self, caller: &Caller, shape: &Shape, id: i64) -> Result<Option<Row>> {
        let limit = sight(caller, shape)?;
        let (from, value) = source(shape);
        let mut bound = vec![Value::from(id)];
        let mut sql = format!("SELECT {value} FROM {from} WHERE id = ?");
        limit.add(&mut sql, &mut bound);
        let row: Option<String> = self
            .conn
            .query_row(&sql, params_from_iter(bound.iter().map(bind)), |row| {
                row.get(0)
            })
            .optional()?;
        Ok(row.map(|row| serde_json::from_str(&row)).transpose()?)
    }

    /// A page of things, newest first, from before the id `after`.
    pub fn page(
        &self,
        caller: &Caller,
        shape: &Shape,
        leading: Option<(&str, i64)>,
        after: Option<i64>,
        first: usize,
    ) -> Result<Vec<(i64, Row)>> {
        let limit = sight(caller, shape)?;
        let (from, value) = source(shape);
        let mut bound = Vec::new();
        let mut sql = format!("SELECT id, {value} FROM {from} WHERE 1");
        limit.add(&mut sql, &mut bound);
        if let Some((field, to)) = leading {
            sql += &format!(" AND {} = ?", column(field)?);
            let to = if field == "message" {
                self.first_of(to)?
            } else {
                to
            };
            bound.push(to.into());
        } else if shape.add_on.is_none() {
            // The chat is one, and each thread leads to what is said in it.
            match shape.name.as_str() {
                "Message" => sql += " AND thread IS NULL",
                "Thread" => sql += " AND NOT closed",
                _ => {}
            }
        }
        if let Some(after) = after {
            sql += " AND id < ?";
            bound.push(after.into());
        }
        sql += " ORDER BY id DESC LIMIT ?";
        bound.push(first.into());
        let mut statement = self.conn.prepare_cached(&sql)?;
        let rows = statement
            .query_map(params_from_iter(bound.iter().map(bind)), |row| {
                Ok((row.get(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<(i64, String)>>>()?;
        rows.into_iter()
            .map(|(id, row)| Ok((id, serde_json::from_str(&row)?)))
            .collect()
    }

    /// Keeps a thing of an add-on, new or in place of the one with this id.
    pub fn put(&mut self, by: &Caller, shape: &Shape, id: Option<i64>, row: &Row) -> Result<i64> {
        own(by, shape)?;
        let value = serde_json::to_string(row)?;
        if value.len() > MAX_ROW {
            return refused(format!(
                "one {} may take at most {MAX_ROW} bytes",
                shape.name
            ));
        }
        self.write(|tx| {
            let id = match id {
                None => {
                    tx.execute(
                        "INSERT INTO rows (type, value) VALUES (?, ?)",
                        params![shape.name, value],
                    )?;
                    tx.last_insert_rowid()
                }
                Some(id) => {
                    let changed = tx.execute(
                        "UPDATE rows SET value = ? WHERE id = ? AND type = ?",
                        params![value, id, shape.name],
                    )?;
                    if changed == 0 {
                        return Err(Error::Missing(format!("{} {id}", shape.name)));
                    }
                    id
                }
            };
            record(tx, by, "row.changed", &shape.name, id)?;
            Ok(id)
        })
    }

    /// Whether there was one to remove.
    pub fn remove(&mut self, by: &Caller, shape: &Shape, id: i64) -> Result<bool> {
        own(by, shape)?;
        self.write(|tx| {
            let gone = tx.execute(
                "DELETE FROM rows WHERE id = ? AND type = ?",
                params![id, shape.name],
            )? > 0;
            if gone {
                tx.execute(
                    "DELETE FROM limits WHERE type = ? AND thing = ?",
                    params![shape.name, id],
                )?;
                record(tx, by, "row.changed", &shape.name, id)?;
            }
            Ok(gone)
        })
    }

    pub fn say(&mut self, by: &Caller, text: &str) -> Result<i64> {
        self.say_with(by, text, &[], None)
    }

    /// Whose files a message has: what was passed on has those of the first.
    fn first_of(&self, message: i64) -> Result<i64> {
        Ok(self.conn.query_row(
            "SELECT coalesce(max(copy_of), ?1) FROM messages WHERE id = ?1",
            [message],
            |row| row.get(0),
        )?)
    }

    /// Says something, with files that were kept for it, in the chat or in a thread.
    pub fn say_with(
        &mut self,
        by: &Caller,
        text: &str,
        given: &[i64],
        thread: Option<i64>,
    ) -> Result<i64> {
        // What an add-on says in a thread would be taken for the person's words.
        if thread.is_some() {
            work::person(by)?;
        }
        by.check(&Permission::ChatSpeak)?;
        if given.is_empty() || !text.trim().is_empty() {
            check_text(text)?;
        }
        self.write(|tx| {
            if let Some(thread) = thread {
                threads::check_open(tx, thread)?;
            }
            let said = threads::Said {
                by: &by.key(),
                text,
                thread,
                ..threads::Said::default()
            };
            let id = threads::message(tx, by, &said)?;
            files::attach(tx, by, id, given)?;
            Ok(id)
        })
    }

    /// Names a repository that is only here. Its files are made when somebody first works in it.
    pub fn new_repository(&mut self, by: &Caller, name: &str, about: &str) -> Result<i64> {
        self.may_make(by)?;
        self.add_repository(by, CORE, name, about)
    }

    /// Refuses when this caller cannot make one.
    pub fn may_make(&self, by: &Caller) -> Result<()> {
        by.check(&Permission::WorkStart)?;
        if let Caller::AddOn { name, .. } = by {
            let change = self.add_on(name)?.and_then(|add_on| add_on.manifest.work());
            if change != Some(true) {
                return refused("it may only start work that reads");
            }
        }
        Ok(())
    }

    pub fn start_work(&mut self, by: &Caller, work: &StartWork) -> Result<i64> {
        by.check(&Permission::WorkStart)?;
        if let Some(once) = &work.once {
            let same: Option<i64> = self
                .conn
                .query_row(
                    "SELECT id FROM work WHERE by = ? AND once = ?",
                    params![by.key(), once],
                    |row| row.get(0),
                )
                .optional()?;
            if let Some(id) = same {
                return Ok(id);
            }
        }
        check_text(&work.ask)?;
        if work.limit_cents.is_some_and(|limit| limit <= 0) {
            return refused("work needs a spending limit above 0");
        }
        if let Caller::AddOn { name, .. } = by {
            let allowed = self.add_on(name)?.and_then(|add_on| add_on.manifest.work());
            let Some(change) = allowed else {
                return refused("it may not start work");
            };
            if work.may == "CHANGE" && !change {
                return refused("it may only start work that reads");
            }
        }
        if work.may == "CHANGE" && work.repository.is_none() {
            return refused("say which repository to change");
        }
        let most = self.limit_cents()?;
        if let Some((of, _)) = &work.paid_by
            && !matches!(by, Caller::AddOn { name, .. } if of.starts_with(&format!("{name}_")))
        {
            return refused("only something of the add-on's own pays for its work");
        }
        self.write(|tx| {
            let limit = match &work.paid_by {
                Some(pays) => limits::own_limit(tx, pays, work.limit_cents, most)?,
                None => work.limit_cents.map_or(most, |limit| limit.min(most)),
            };
            let before = work::Before::of(tx, by, work.continues)?;
            if let Some(thread) = work.thread {
                let own = tx
                    .prepare("SELECT 1 FROM threads WHERE id = ? AND by = ? AND NOT closed")?
                    .exists(params![thread, by.key()])?;
                if !own {
                    return Err(Error::Missing(format!("Thread {thread}")));
                }
            }
            tx.execute(
                &format!(
                    "INSERT INTO work (once, title, ask, state, may, by, agent, repository, about_type, about,
                                       limit_cents, continues, home, thread, says, paid_type, paid, created_at)
                     VALUES (?, ?, ?, 'WAITING', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, {NOW})"
                ),
                params![
                    work.once,
                    title(work.title.as_deref(), &work.ask),
                    work.ask,
                    work.may,
                    by.key(),
                    work.agent.or(before.agent),
                    work.repository,
                    work.about.as_ref().map(|(ty, _)| ty),
                    work.about.as_ref().map(|(_, id)| id),
                    limit,
                    work.continues,
                    before.home,
                    work.thread,
                    work.says,
                    work.paid_by.as_ref().map(|(of, _)| of),
                    work.paid_by.as_ref().map(|(_, id)| id)
                ],
            )?;
            let id = tx.last_insert_rowid();
            record(tx, by, "work.waiting", "Work", id)?;
            Ok(id)
        })
    }

    pub fn all_repositories(&self) -> Result<Vec<i64>> {
        let mut all = self
            .conn
            .prepare_cached("SELECT id FROM repositories ORDER BY id")?;
        let all = all.query_map([], |row| row.get(0))?;
        Ok(all.collect::<rusqlite::Result<_>>()?)
    }

    /// The one that is only here, in this place of Evoker's own.
    pub fn repository_inside(&self, place: &str, name: &str) -> Result<Option<i64>> {
        Ok(self
            .conn
            .query_row(
                "SELECT id FROM repositories WHERE inside AND owner = ? AND name = ?",
                [place, name],
                |row| row.get(0),
            )
            .optional()?)
    }

    /// Adds one that is only here, in a place of Evoker's own: [`CORE`] or [`ADD_ONS`].
    pub fn add_repository(
        &mut self,
        by: &Caller,
        place: &str,
        name: &str,
        about: &str,
    ) -> Result<i64> {
        if !is_repository_name(name) {
            return refused("a name has small letters, digits and - only");
        }
        if self.repository_inside(place, name)?.is_some() {
            return refused(format!(
                "there is a repository called {name} in Evoker already"
            ));
        }
        self.write(|tx| {
            tx.execute(
                &format!(
                    "INSERT INTO repositories (owner, name, inside, about, created_at)
                     VALUES (?, ?, 1, ?, {NOW})"
                ),
                params![place, name, about],
            )?;
            let id = tx.last_insert_rowid();
            record(tx, by, "repository.changed", "Repository", id)?;
            Ok(id)
        })
    }

    fn write<T>(&mut self, change: impl FnOnce(&Transaction) -> Result<T>) -> Result<T> {
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let made = change(&tx)?;
        tx.commit()?;
        Ok(made)
    }
}

/// Which things of a type a caller sees.
enum Sight {
    All,
    /// Only what it did itself.
    Own(String),
    /// Only what is about its own work.
    OfOwn(String),
    /// Only what its own work is on.
    Worked(String),
    /// The chat, if it may, and its own threads.
    Talk {
        of: &'static str,
        own: String,
        chat: bool,
    },
}

impl Sight {
    fn add(&self, sql: &mut String, bound: &mut Vec<Value>) {
        let (more, key) = match self {
            Sight::All => return,
            Sight::Talk { of, own, chat } => {
                let there = |thread: &str| {
                    let main = if *chat {
                        format!(" OR {thread} IS NULL")
                    } else {
                        String::new()
                    };
                    format!("({thread} IN (SELECT id FROM threads WHERE by = ?){main})")
                };
                *sql += &match *of {
                    "Thread" => " AND by = ?".to_owned(),
                    "File" => format!(
                        " AND EXISTS (SELECT 1 FROM messages m
                              WHERE coalesce(m.copy_of, m.id) = files.message AND {})",
                        there("m.thread")
                    ),
                    _ => format!(" AND {}", there("messages.thread")),
                };
                bound.push(own.as_str().into());
                return;
            }
            Sight::Own(key) => (" AND by = ?", key),
            Sight::OfOwn(key) => (" AND work IN (SELECT id FROM work WHERE by = ?)", key),
            Sight::Worked(key) => (" AND id IN (SELECT repository FROM work WHERE by = ?)", key),
        };
        *sql += more;
        bound.push(key.as_str().into());
    }
}

fn sight(caller: &Caller, shape: &Shape) -> Result<Sight> {
    if let (Caller::AddOn { .. }, None, "Thread" | "Message" | "File") =
        (caller, &shape.add_on, shape.name.as_str())
    {
        let chat = caller.may(&Permission::ChatRead);
        if chat || caller.may(&Permission::Threads) {
            let of = match shape.name.as_str() {
                "Thread" => "Thread",
                "File" => "File",
                _ => "Message",
            };
            let own = caller.key();
            return Ok(Sight::Talk { of, own, chat });
        }
    }
    if caller.may(&shape.need) {
        return Ok(Sight::All);
    }
    // Whoever may start work follows its own, and the repositories it is on.
    if caller.may(&Permission::WorkStart) {
        match shape.name.as_str() {
            "Work" => return Ok(Sight::Own(caller.key())),
            "Question" | "Proof" | "Artifact" | "FormalModel" => {
                return Ok(Sight::OfOwn(caller.key()));
            }
            "Repository" => return Ok(Sight::Worked(caller.key())),
            _ => {}
        }
    }
    caller.check(&shape.need).map(|()| Sight::All)
}

fn source(shape: &Shape) -> (String, &'static str) {
    match (&shape.add_on, table(&shape.name)) {
        (None, Some((table, value))) => (table.into(), value),
        // The names of types have letters, digits and `_` only.
        _ => (
            format!("(SELECT id, value FROM rows WHERE type = '{}')", shape.name),
            "value",
        ),
    }
}

fn own(by: &Caller, shape: &Shape) -> Result<()> {
    match &shape.add_on {
        Some(add_on) if by.owns(add_on) => Ok(()),
        _ => refused(format!("{by} may not change a {}", shape.name)),
    }
}

/// A line for lists.
fn title(title: Option<&str>, ask: &str) -> String {
    let line = title
        .unwrap_or(ask)
        .trim()
        .lines()
        .next()
        .unwrap_or_default();
    line.chars().take(80).collect()
}

fn check_text(text: &str) -> Result<()> {
    if text.trim().is_empty() {
        return refused("say something");
    }
    if text.len() > MAX_TEXT {
        return refused(format!("that is longer than {MAX_TEXT} bytes"));
    }
    Ok(())
}

fn record(tx: &Transaction, by: &Caller, what: &str, ty: &str, id: i64) -> Result<()> {
    tx.execute(
        &format!("INSERT INTO events (at, by, what, type, thing) VALUES ({NOW}, ?, ?, ?, ?)"),
        params![by.mark(), what, ty, id],
    )?;
    Ok(())
}

fn bind(value: &Value) -> rusqlite::types::Value {
    match value {
        Value::Number(number) => number.as_i64().unwrap_or_default().into(),
        Value::String(text) => text.clone().into(),
        _ => rusqlite::types::Value::Null,
    }
}

/// Something that happened.
#[derive(Debug, Clone)]
pub struct Event {
    pub id: i64,
    pub at: String,
    pub by: String,
    pub what: String,
    pub of: String,
    pub thing: i64,
}

impl Store {
    pub fn last_event(&self) -> Result<i64> {
        Ok(self
            .conn
            .query_row("SELECT coalesce(max(id), 0) FROM events", [], |row| {
                row.get(0)
            })?)
    }

    pub fn next_event(&self, after: i64) -> Result<Option<Event>> {
        Ok(self
            .conn
            .prepare_cached(
                "SELECT id, at, by, what, type, thing FROM events WHERE id > ? ORDER BY id LIMIT 1",
            )?
            .query_row([after], |row| {
                Ok(Event {
                    id: row.get(0)?,
                    at: row.get(1)?,
                    by: row.get(2)?,
                    what: row.get(3)?,
                    of: row.get(4)?,
                    thing: row.get(5)?,
                })
            })
            .optional()?)
    }
}

/// Where Evoker keeps what is only here: what it makes, and the add-ons it uses.
pub const CORE: &str = "core";
pub const ADD_ONS: &str = "addons";

pub fn is_repository_name(name: &str) -> bool {
    name.len() <= 60
        && name.starts_with(|c: char| c.is_ascii_lowercase())
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cards_from_before_the_home_could_be_arranged_become_a_page() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("evoker.db");
        let old = Connection::open(&file).unwrap();
        for migration in &MIGRATIONS[..17] {
            old.execute_batch(migration).unwrap();
        }
        old.execute_batch(
            r#"INSERT INTO settings VALUES
                 ('person:1/canvas.wide', '[{"piece":"chat"}]'), ('person:1/canvas.phone', '[{"piece":"work"}]'),
                 ('person:1/pages', '[{"id":"m1","title":"Money"}]'),
                 ('person:2/canvas.wide', '[{"piece":"chat"}]'), ('person:2/canvas.wide.home', '[]'),
                 ('person:3/canvas.wide', '[{"piece":"chat"}]'), ('person:3/canvas.wide.home', '[]'),
                 ('person:3/screen.home', 'evoker/cards'), ('person:4/canvas.wide', '[]'),
                 ('person:5/screen.home', 'mine/home');
             PRAGMA user_version = 17;"#,
        )
        .unwrap();
        drop(old);
        let store = Store::open(&file).unwrap();
        let pages = |id: i64| crate::pages::all(&store, &Caller::Person(id)).unwrap();
        let titles = |id| -> Vec<String> { pages(id).into_iter().map(|page| page.title).collect() };
        assert_eq!(titles(1), ["Money", "Your cards"]);
        let there = crate::pages::cards(&store, &Caller::Person(1), &pages(1)[1].id).unwrap();
        assert_eq!(there["wide"][0]["piece"], "chat");
        assert_eq!(there["phone"][0]["piece"], "work");
        // Who arranged the home has that, unless they had the cards in its place.
        assert_eq!(titles(2), [""; 0]);
        assert_eq!(titles(3), ["Your cards"]);
        assert_eq!(titles(4), [""; 0]);
        assert_eq!(store.setting("person:3/screen.home").unwrap(), None);
        assert!(store.setting("person:5/screen.home").unwrap().is_some());
    }

    #[test]
    fn repositories_from_before_get_an_owner_and_keep_their_work() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("evoker.db");
        let old = Connection::open(&file).unwrap();
        for migration in &MIGRATIONS[..10] {
            old.execute_batch(migration).unwrap();
        }
        old.execute_batch(
            "INSERT INTO repositories (id, name, about, created_at) VALUES
                 (1, 'parley', '', ''), (2, 'walks', '', ''), (3, 'today', '', ''), (4, 'odd', '', '');
             INSERT INTO remotes (repository, url, branch, sends) VALUES
                 (2, 'https://github.com/ann/walks', 'main', 'PUSH'),
                 (4, 'https://git.example.com/odd', 'main', 'HERE');
             INSERT INTO add_ons (name, repository, version, manifest, secret, seen)
                 VALUES ('today', 3, 'x', '{}', 'x', 0);
             INSERT INTO work (title, ask, state, may, by, repository, limit_cents, created_at)
                 VALUES ('t', 'a', 'DONE', 'CHANGE', 'lead', 1, 1, '');
             PRAGMA user_version = 10;",
        )
        .unwrap();
        drop(old);

        let mut store = Store::open(&file).unwrap();
        let of = |store: &Store, id: i64| -> (String, String, bool) {
            let sql = "SELECT owner, name, inside FROM repositories WHERE id = ?";
            let all = |row: &rusqlite::Row| Ok((row.get(0)?, row.get(1)?, row.get(2)?));
            store.conn.query_row(sql, [id], all).unwrap()
        };
        let is = |owner: &str, name: &str, inside| (owner.into(), name.into(), inside);
        assert_eq!(of(&store, 1), is("core", "parley", true));
        assert_eq!(of(&store, 2), is("ann", "walks", false));
        assert_eq!(of(&store, 3), is("addons", "today", true));
        assert_eq!(of(&store, 4), is("git.example.com", "odd", false));

        // Work still points to it, and nothing can point to one that is not there.
        let points = "UPDATE work SET repository = ?";
        assert!(store.conn.execute(points, [1]).is_ok());
        assert!(store.conn.execute(points, [99]).is_err());

        // The same name is fine under somebody else, and not twice in one place of Evoker's own.
        let me = Caller::Person(1);
        let there = "https://github.com/a-company/parley";
        store
            .add_elsewhere(&me, "x", there, "main", "PUSH")
            .unwrap();
        store.add_repository(&me, ADD_ONS, "parley", "x").unwrap();
        let twice = store.add_repository(&me, CORE, "parley", "x").unwrap_err();
        assert!(twice.to_string().contains("in Evoker already"));

        // Once it is elsewhere, its name in Evoker is free again.
        let there = "https://github.com/ann/parley";
        store.set_remote(&me, 1, there, "main", "PUSH").unwrap();
        assert_eq!(of(&store, 1), is("ann", "parley", false));
        assert!(store.add_repository(&me, CORE, "parley", "x").is_ok());
    }
}
