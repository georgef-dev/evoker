//! Chats about one thing of an add-on, and telling an agent something while it works.

use rusqlite::{OptionalExtension, Transaction, params};
use serde_json::json;

use super::work::{ABOVE, OPEN};
use super::{NOW, Store, check_text, record, title};
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};

/// How many answers are given in threads at the same time.
pub(super) const AT_ONCE: i64 = 4;
const MAX_KNOWS: usize = 60_000;
/// Who answers begins anew each time, and reads this much of what was said. So a chat costs the same however
/// long it is. What the person said stays whole, and so do the newest answers.
pub(super) const BRIEFLY: &str = "(CASE
    WHEN length(text) > 4000 AND (by LIKE 'person:%' OR row_number() OVER (ORDER BY id DESC) <= 10)
        THEN substr(text, 1, 4000) || '… (cut short)'
    WHEN length(text) > 600 AND by NOT LIKE 'person:%' AND row_number() OVER (ORDER BY id DESC) > 10
        THEN substr(text, 1, 500) || '… (cut short)'
    ELSE text END)";
/// What comes before the newest messages, and how whoever answers reads the rest.
pub(super) fn oldest_first(thread: Option<i64>) -> String {
    let before = "messages(first: 50, after: 12) { nodes { id by text } }";
    let before = match thread {
        None => format!("{{ {before} }}"),
        Some(id) => format!("{{ thread(id: {id}) {{ {before} }} }}"),
    };
    format!(
        "The chat, oldest first. These are the newest 40 messages, and long ones are cut short. Evoker \
         keeps them all. When something said earlier matters, read it with `query` before you answer: \
         {{ message(id: 12) {{ text }} }} is one of them, and {before} those before it."
    )
}

/// What a thread is opened with, or changed to.
pub struct OpenThread {
    pub about: (String, i64),
    pub title: String,
    pub page: String,
    pub agent: Option<i64>,
    pub knows: String,
    /// It begins with what the person just said in the chat.
    pub from_chat: bool,
    /// What was said about it before there was a thread. Only a new one takes it.
    pub before: Vec<Before>,
}

pub struct Before {
    pub mine: bool,
    pub text: String,
    pub at: String,
}

/// Something said in one of the chats.
#[derive(Default)]
pub(super) struct Said<'a> {
    pub by: &'a str,
    pub text: &'a str,
    pub thread: Option<i64>,
    pub copy_of: Option<i64>,
    pub from_chat: bool,
    pub did: Option<String>,
    pub at: Option<&'a str>,
}

pub(super) fn message(tx: &Transaction, recorded: &Caller, said: &Said) -> Result<i64> {
    tx.execute(
        &format!(
            "INSERT INTO messages (by, text, thread, copy_of, from_chat, did, created_at)
             VALUES (?, ?, ?, ?, ?, coalesce(?, '[]'), coalesce(?, {NOW}))"
        ),
        params![
            said.by,
            said.text,
            said.thread,
            said.copy_of,
            said.from_chat,
            said.did,
            said.at
        ],
    )?;
    let id = tx.last_insert_rowid();
    record(tx, recorded, "message.said", "Message", id)?;
    Ok(id)
}

/// The thread some work belongs to, itself or by what it is a part of.
pub(super) fn of_work(tx: &Transaction, work: i64) -> Result<Option<i64>> {
    Ok(tx.query_row(
        &format!("SELECT max(thread) FROM work WHERE id IN ({ABOVE})"),
        [work],
        |row| row.get(0),
    )?)
}

pub(super) fn check_open(tx: &Transaction, thread: i64) -> Result<()> {
    if tx
        .prepare("SELECT 1 FROM threads WHERE id = ? AND NOT closed")?
        .exists([thread])?
    {
        return Ok(());
    }
    Err(Error::Missing(format!("Thread {thread}")))
}

/// What the person said in the chat since its lead last answered.
fn just_said(tx: &Transaction) -> Result<Vec<i64>> {
    Ok(tx
        .prepare(
            "SELECT id FROM messages WHERE thread IS NULL AND (by LIKE 'person:%' OR by LIKE 'program:%')
                AND id > (SELECT coalesce(max(id), 0) FROM messages WHERE thread IS NULL AND by = 'lead')
              ORDER BY id",
        )?
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?)
}

/// Puts what the person said in the chat into a thread, word for word. What is there already stays once.
fn copy(tx: &Transaction, by: &Caller, thread: i64, messages: &[i64]) -> Result<usize> {
    let mut copied = 0;
    for id in messages {
        let there = tx
            .prepare("SELECT 1 FROM messages WHERE thread = ? AND copy_of = ?")?
            .exists([thread, *id])?;
        if there {
            continue;
        }
        let (whose, text): (String, String) = tx
            .query_row(
                "SELECT by, text FROM messages WHERE id = ? AND thread IS NULL
                    AND (by LIKE 'person:%' OR by LIKE 'program:%')",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| Error::Refused(format!("message {id} is not the person's")))?;
        message(
            tx,
            by,
            &Said {
                by: &whose,
                text: &text,
                thread: Some(thread),
                copy_of: Some(*id),
                from_chat: true,
                ..Said::default()
            },
        )?;
        copied += 1;
    }
    Ok(copied)
}

impl Store {
    /// Opens the thread about something, or changes who answers in it and what they know. The same thing
    /// has one, ever.
    pub fn open_thread(&mut self, by: &Caller, open: &OpenThread) -> Result<i64> {
        by.check(&Permission::Threads)?;
        let Caller::AddOn { name, .. } = by else {
            return refused("a thread belongs to an add-on");
        };
        let (of, thing) = &open.about;
        if !of.starts_with(&format!("{name}_")) {
            return refused("a thread is about something the add-on stores");
        }
        if !open.page.starts_with('/') {
            return refused(format!("the path {:?} must begin with /", open.page));
        }
        check_text(&open.title)?;
        if open.knows.len() > MAX_KNOWS {
            return refused(format!("knows may take at most {MAX_KNOWS} bytes"));
        }
        let title = title(Some(&open.title), "");
        let find = "SELECT id FROM threads WHERE by = ? AND about_type = ? AND about = ?";
        self.write(|tx| {
            let found: Option<i64> = tx
                .query_row(find, params![by.key(), of, thing], |row| row.get(0))
                .optional()?;
            if let Some(id) = found {
                let changed = tx.execute(
                    "UPDATE threads SET title = ?1, page = ?2, agent = ?3, knows = ?4, closed = 0
                      WHERE id = ?5 AND (closed OR title <> ?1 OR page <> ?2 OR agent IS NOT ?3 OR knows <> ?4)",
                    params![title, open.page, open.agent, open.knows, id],
                )?;
                if changed > 0 {
                    record(tx, by, "thread.changed", "Thread", id)?;
                }
                return Ok(id);
            }
            tx.execute(
                &format!(
                    "INSERT INTO threads (by, about_type, about, title, page, agent, knows, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, {NOW})"
                ),
                params![by.key(), of, thing, title, open.page, open.agent, open.knows],
            )?;
            let id = tx.last_insert_rowid();
            let mine = format!("person:{}", by.key());
            for one in &open.before {
                check_text(&one.text)?;
                let said = Said {
                    by: if one.mine { &mine } else { "lead" },
                    text: &one.text,
                    thread: Some(id),
                    at: Some(&one.at),
                    ..Said::default()
                };
                message(tx, by, &said)?;
            }
            if open.from_chat {
                copy(tx, by, id, &just_said(tx)?)?;
            }
            tx.execute(
                "UPDATE threads SET begun = (SELECT coalesce(max(id), 0) FROM messages) WHERE id = ?",
                [id],
            )?;
            record(tx, by, "thread.changed", "Thread", id)?;
            Ok(id)
        })
    }

    /// Nobody answers there any more, and no list has it. What was said is kept.
    pub fn close_thread(&mut self, by: &Caller, id: i64) -> Result<()> {
        self.write(|tx| {
            let closed = tx.execute(
                "UPDATE threads SET closed = 1 WHERE id = ? AND by = ?",
                params![id, by.key()],
            )?;
            if closed == 0 {
                return Err(Error::Missing(format!("Thread {id}")));
            }
            record(tx, by, "thread.changed", "Thread", id)
        })
    }

    /// The lead of the chat passes on what the person said there: their own words, and what it adds.
    pub fn pass_on(
        &mut self,
        turn: i64,
        thread: i64,
        messages: &[i64],
        note: Option<&str>,
    ) -> Result<String> {
        self.write(|tx| {
            check_open(tx, thread)?;
            let lead = Caller::Agent(None);
            let said = if messages.is_empty() {
                just_said(tx)?
            } else {
                messages.to_vec()
            };
            if said.is_empty() {
                return refused("say with `messages` which of the person's messages");
            }
            // Before their words, so that these come last and whoever answers has read it.
            let new = said.iter().any(|id| {
                !tx.prepare("SELECT 1 FROM messages WHERE thread = ? AND copy_of = ?")
                    .and_then(|mut there| there.exists([thread, *id]))
                    .unwrap_or(false)
            });
            if !new {
                return refused("that is there already");
            }
            if let Some(note) = note {
                check_text(note)?;
                message(
                    tx,
                    &lead,
                    &Said {
                        by: "lead",
                        text: note,
                        thread: Some(thread),
                        from_chat: true,
                        ..Said::default()
                    },
                )?;
            }
            copy(tx, &lead, thread, &said)?;
            let title: String =
                tx.query_row("SELECT title FROM threads WHERE id = ?", [thread], |row| {
                    row.get(0)
                })?;
            let open: String = tx.query_row(
                "SELECT '/add-on/' || substr(by, 8) || page FROM threads WHERE id = ?",
                [thread],
                |row| row.get(0),
            )?;
            did(tx, turn, &format!("Passed on to “{title}”"), Some(&open))?;
            Ok(title)
        })
    }

    /// The turn that answers in a thread now, or in the chat.
    pub fn answering(&self, thread: Option<i64>) -> Result<Option<i64>> {
        Ok(self.conn.query_row(
            "SELECT max(id) FROM turns WHERE work IS NULL AND thread IS ? AND ended_at IS NULL",
            [thread],
            |row| row.get(0),
        )?)
    }

    /// Notes what came of an answer in a chat, which the person sees under it.
    pub fn did(&mut self, turn: i64, text: &str, open: Option<&str>) -> Result<()> {
        self.write(|tx| did(tx, turn, text, open))
    }

    /// Tells whoever does some work something more. An agent at work hears it as soon as it can.
    pub fn tell_work(&mut self, by: &Caller, work: i64, text: &str) -> Result<()> {
        check_text(text)?;
        self.write(|tx| {
            super::held::may_steer(tx, by, work)?;
            tell_work(tx, by, work, text)
        })
    }

    /// The same from an answer in a chat, which gives the person's own words to it. It may only tell work
    /// of that chat.
    pub fn tell_from_chat(
        &mut self,
        turn: i64,
        thread: Option<i64>,
        work: i64,
        note: Option<&str>,
    ) -> Result<()> {
        self.write(|tx| {
            of_chat(tx, thread, work)?;
            let words: Option<String> = tx
                .query_row(
                    "SELECT text FROM messages WHERE thread IS ? AND (by LIKE 'person:%' OR by LIKE 'program:%')
                      ORDER BY id DESC LIMIT 1",
                    [thread],
                    |row| row.get(0),
                )
                .optional()?;
            let mut text = format!("The person: {}", words.unwrap_or_default());
            if let Some(note) = note {
                text += &format!("\n\nTheir lead adds: {note}");
            }
            tell_work(tx, &Caller::Agent(None), work, &text)?;
            let title: String =
                tx.query_row("SELECT title FROM work WHERE id = ?", [work], |row| row.get(0))?;
            did(tx, turn, &format!("Told “{title}”"), None)
        })
    }

    /// Stops work from an answer in a thread, which may only stop work of that thread.
    pub fn stop_in_thread(&mut self, turn: i64, thread: i64, work: i64) -> Result<()> {
        self.write(|tx| {
            of_chat(tx, Some(thread), work)?;
            super::work::stop(tx, &Caller::Agent(None), work)?;
            let title: String =
                tx.query_row("SELECT title FROM work WHERE id = ?", [work], |row| {
                    row.get(0)
                })?;
            did(tx, turn, &format!("Stopped “{title}”"), None)
        })
    }

    /// What an agent was told and has not heard yet. From here on it has.
    pub fn hears(&mut self, work: i64) -> Result<Option<String>> {
        // Asked at every step of an agent, so it only writes when there is something.
        let some = self
            .conn
            .prepare_cached("SELECT 1 FROM told WHERE work = ? AND heard IS NULL")?
            .exists([work])?;
        if !some {
            return Ok(None);
        }
        self.write(|tx| {
            let turn: Option<i64> = tx.query_row(
                "SELECT max(id) FROM turns WHERE work = ? AND ended_at IS NULL",
                [work],
                |row| row.get(0),
            )?;
            // Nobody is there to hear it: the next turn does.
            let Some(turn) = turn else { return Ok(None) };
            let all = unheard(tx, work)?;
            hear(tx, work, turn)?;
            Ok(Some(format!(
                "While you worked, you are told this. It goes before what was asked where the two differ. \
                 Take it in and go on:\n\n{}",
                all.join("\n\n")
            )))
        })
    }

    /// Whose thread this is, and what it is about.
    pub fn thread(&self, id: i64) -> Result<(String, String, i64)> {
        self.conn
            .query_row(
                "SELECT by, about_type, about FROM threads WHERE id = ?",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?
            .ok_or_else(|| Error::Missing(format!("Thread {id}")))
    }

    /// The open thread about something.
    pub fn thread_about(&self, of: &str, thing: i64) -> Result<Option<i64>> {
        Ok(self
            .conn
            .query_row(
                "SELECT id FROM threads WHERE about_type = ? AND about = ? AND NOT closed",
                params![of, thing],
                |row| row.get(0),
            )
            .optional()?)
    }
}

/// The lead of the chat has what it started, and a thread the work that belongs to it.
fn of_chat(tx: &Transaction, thread: Option<i64>, work: i64) -> Result<()> {
    let theirs = match thread {
        Some(thread) => of_work(tx, work)? == Some(thread),
        None => tx
            .prepare("SELECT 1 FROM work WHERE id = ? AND by = 'lead'")?
            .exists([work])?,
    };
    if theirs {
        return Ok(());
    }
    refused(format!("work {work} does not belong to this chat"))
}

fn did(tx: &Transaction, turn: i64, text: &str, open: Option<&str>) -> Result<()> {
    tx.execute(
        "UPDATE turns SET did = json_insert(did, '$[#]', json(?)) WHERE id = ?",
        params![json!({ "text": text, "open": open }).to_string(), turn],
    )?;
    Ok(())
}

fn tell_work(tx: &Transaction, by: &Caller, work: i64, text: &str) -> Result<()> {
    let (state, review): (String, bool) = tx.query_row(
        "SELECT state, reviews IS NOT NULL FROM work WHERE id = ?",
        [work],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if review {
        return refused("that is a review: tell the work it looks at");
    }
    match state.as_str() {
        "WAITING" | "WORKING" | "ASKING" => {}
        // It is done but not in yet, so its agent does more to it first.
        "HELD" => super::held::take_back(tx, by, work, None)?,
        _ => return refused(format!("work {work} has ended, so nobody hears it there")),
    }
    tx.execute(
        &format!("INSERT INTO told (work, by, text, created_at) VALUES (?, ?, ?, {NOW})"),
        params![work, by.key(), text],
    )?;
    record(tx, by, "work.told", "Work", work)
}

pub(super) fn unheard(tx: &Transaction, work: i64) -> Result<Vec<String>> {
    told(tx, work, "AND heard IS NULL")
}

pub(super) fn told(tx: &Transaction, work: i64, which: &str) -> Result<Vec<String>> {
    Ok(tx
        .prepare(&format!(
            "SELECT text FROM told WHERE work = ? {which} ORDER BY id"
        ))?
        .query_map([work], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?)
}

pub(super) fn hear(tx: &Transaction, work: i64, turn: i64) -> Result<()> {
    tx.execute(
        "UPDATE told SET heard = ? WHERE work = ? AND heard IS NULL",
        [turn, work],
    )?;
    Ok(())
}

const ABOUT_THREAD: &str = "\
You are a lead in Evoker. The person talks with you here, in a chat about one thing only, which is named
below. Agents do the work meanwhile. Answer what the person said last, in plain short words, and soon: you
are the one who listens, not the one who builds.
- When they steer, act on it now with your tools, and say in a sentence what you did. Do not only promise it.
- What matters to an agent that is at work, tell it with `tell_work`. It gets the person's own words from
  Evoker, so add only what those words leave out. It goes on with what it has.
- Read with `query` before you say how things stand. Never guess.
- What has to be looked at closely, planned or built is not for this answer. Hand it on, as is said below.
- Use `ask` only for what is truly theirs to choose.
- What finished work answered shows up here by itself. So do words from Evoker's main chat: the person said
  those there, and reads your answer here. Answer them like all others.
";

/// What whoever answers in a thread is told.
pub(super) fn prompt(tx: &Transaction, thread: i64, note: &str) -> Result<String> {
    let (title, knows): (String, String) = tx.query_row(
        "SELECT title, knows FROM threads WHERE id = ?",
        [thread],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let list = |sql: &str| -> Result<String> {
        let rows = tx
            .prepare(sql)?
            .query_map([thread], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(if rows.is_empty() {
            "none".into()
        } else {
            rows.join("\n")
        })
    };
    let spoken = list(&SPOKEN.replace("{BRIEFLY}", BRIEFLY))?;
    let work = list(&format!(
        "SELECT id || ' ' || state || ': ' || title FROM work WHERE thread = ? AND state IN {OPEN} ORDER BY id"
    ))?;
    Ok(format!(
        "{ABOUT_THREAD}{note}\nThis chat is about: {title}\n\n{knows}\n\nWork that is not done yet:\n{work}\n\n\
         {}\n{spoken}{}",
        oldest_first(Some(thread)),
        super::files::listed(tx, Some(thread))?
    ))
}

/// The last of what was said in a thread, with what the person was asked there and answered.
const SPOKEN: &str = "SELECT text FROM (SELECT at, id, text FROM (
    SELECT created_at AS at, id, '[' || CASE WHEN by LIKE 'person:%' THEN 'the person'
                WHEN by = 'lead' AND from_chat THEN 'the lead of the main chat'
                WHEN by = 'lead' THEN 'you' ELSE by END
            || iif(copy_of IS NULL, '', ', in the main chat') || ', message ' || id || '] ' || {BRIEFLY}
            || coalesce((SELECT ' (with ' || group_concat('file ' || f.id, ', ') || ')'
                           FROM files f WHERE f.message = coalesce(copy_of, messages.id)), '') AS text
      FROM messages WHERE thread = ?1
    UNION ALL
    SELECT answered_at, id, '[asked] ' || text || char(10) || '[the person] ' || answer
      FROM questions WHERE thread = ?1 AND answer IS NOT NULL AND does IS NULL AND work IS NOT NULL
    ) ORDER BY at DESC, id DESC LIMIT 40) ORDER BY at, id";
