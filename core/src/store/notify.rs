//! What a person is told on their devices while Evoker is not open, and on which of them.

use rusqlite::{OptionalExtension, params};

use super::sign_in::hash;
use super::{NOW, Store};
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};

/// What a device can be told of.
pub const KINDS: [&str; 4] = ["needs", "stopped", "done", "addOns"];
/// How often an add-on may say something, in an hour.
const MOST: i64 = 20;
const SEEN: &str = "push.seen";
const SEEN_NOTICE: &str = "push.notice";

/// Where to send, as the browser of a device gave it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Push {
    pub sign_in: String,
    pub endpoint: String,
    pub key: String,
    pub auth: String,
    pub kinds: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Note {
    pub kind: &'static str,
    pub title: String,
    pub text: String,
    /// The page it leads to, as in the address after `#`.
    pub open: String,
    /// A later one with the same name takes its place.
    pub name: String,
}

impl Store {
    /// Has the device with this secret told of these kinds, or of nothing.
    pub fn set_push(&mut self, secret: &str, push: Option<&Push>) -> Result<()> {
        let sign_in = hash(secret);
        let Some(push) = push else {
            self.conn
                .execute("DELETE FROM pushes WHERE sign_in = ?", [sign_in])?;
            return Ok(());
        };
        if push
            .kinds
            .iter()
            .any(|kind| !KINDS.contains(&kind.as_str()))
        {
            return refused("there is no such kind of notification");
        }
        self.conn.execute(
            "INSERT INTO pushes VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT DO UPDATE SET endpoint = ?2, key = ?3, auth = ?4, kinds = ?5",
            params![
                sign_in,
                push.endpoint,
                push.key,
                push.auth,
                serde_json::to_string(&push.kinds)?
            ],
        )?;
        Ok(())
    }

    /// The devices that are still signed in and are told something.
    pub fn pushes(&self) -> Result<Vec<Push>> {
        self.conn
            .prepare_cached(
                "SELECT sign_in, endpoint, key, auth, kinds FROM pushes
                   JOIN sign_ins ON hash = sign_in WHERE until > unixepoch()",
            )?
            .query_map([], |row| {
                Ok((
                    Push {
                        sign_in: row.get(0)?,
                        endpoint: row.get(1)?,
                        key: row.get(2)?,
                        auth: row.get(3)?,
                        kinds: Vec::new(),
                    },
                    row.get::<_, String>(4)?,
                ))
            })?
            .map(|row| {
                let (mut push, kinds) = row?;
                push.kinds = serde_json::from_str(&kinds)?;
                Ok(push)
            })
            .collect()
    }

    /// The device took its permission back.
    pub fn no_push(&mut self, push: &Push) -> Result<()> {
        self.conn.execute(
            "DELETE FROM pushes WHERE sign_in = ? AND endpoint = ?",
            [&push.sign_in, &push.endpoint],
        )?;
        Ok(())
    }

    /// Says something for an add-on. Whether any device gets it.
    pub fn notify(&mut self, by: &Caller, title: &str, text: &str, open: &str) -> Result<bool> {
        by.check(&Permission::Notify)?;
        let Caller::AddOn { name, .. } = by else {
            return refused("only an add-on sends notifications");
        };
        if title.trim().is_empty() || title.chars().count() > 80 || text.chars().count() > 300 {
            return refused(
                "a notification has a title of at most 80 letters, and at most 300 more",
            );
        }
        let lately: i64 = self.conn.query_row(
            "SELECT count(*) FROM notices WHERE add_on = ?
                AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')",
            [name],
            |row| row.get(0),
        )?;
        if lately >= MOST {
            return refused(format!("an add-on may send {MOST} notifications an hour"));
        }
        self.conn.execute(
            &format!(
                "INSERT INTO notices (add_on, title, text, open, at) VALUES (?, ?, ?, ?, {NOW})"
            ),
            params![
                name,
                title.trim(),
                text.trim(),
                format!("/add-on/{name}/{}", open.trim_start_matches('/'))
            ],
        )?;
        Ok(self
            .pushes()?
            .iter()
            .any(|push| push.kinds.iter().any(|kind| kind == "addOns")))
    }

    /// What happened since the last time that a person may want to know. Nothing twice.
    pub fn news(&mut self) -> Result<Vec<Note>> {
        let last = self.last_event()?;
        let Some(seen) = self.number_of(SEEN)? else {
            self.keep(SEEN, &last.to_string())?;
            return Ok(Vec::new());
        };
        let mut notes = Vec::new();
        for event in self.events_after(seen)? {
            // After a long sleep, what is old is no news.
            let old = event
                .at
                .parse::<jiff::Timestamp>()
                .is_ok_and(|at| jiff::Timestamp::now().as_second() - at.as_second() > 60 * 60);
            if !old {
                notes.extend(match event.what.as_str() {
                    "question.asked" => self.question_note(event.thing)?,
                    "work.held" => self.change_note(event.thing)?,
                    "need.added" => self.need_note(event.thing)?,
                    "message.said" => self.message_note(event.thing)?,
                    _ => None,
                });
            }
            self.keep(SEEN, &event.id.to_string())?;
        }
        let seen = self.number_of(SEEN_NOTICE)?.unwrap_or_default();
        let notices: Vec<(i64, Note)> = self
            .conn
            .prepare_cached(
                "SELECT n.id, n.title, n.text, n.open FROM notices n
                   JOIN add_ons a ON a.name = n.add_on AND a.is_on WHERE n.id > ? ORDER BY n.id",
            )?
            .query_map([seen], |row| {
                let id: i64 = row.get(0)?;
                Ok((
                    id,
                    Note {
                        kind: "addOns",
                        title: row.get(1)?,
                        text: row.get(2)?,
                        open: row.get(3)?,
                        name: format!("notice-{id}"),
                    },
                ))
            })?
            .collect::<rusqlite::Result<_>>()?;
        for (id, note) in notices {
            self.keep(SEEN_NOTICE, &id.to_string())?;
            notes.push(note);
        }
        Ok(notes)
    }

    fn number_of(&self, name: &str) -> Result<Option<i64>> {
        Ok(self.setting(name)?.and_then(|value| value.parse().ok()))
    }

    fn question_note(&self, id: i64) -> Result<Option<Note>> {
        let found: Option<(String, Option<String>, String)> = self
            .conn
            .query_row(
                "SELECT q.text, coalesce(h.title, w.title), coalesce('/add-on/' || substr(h.by, 8) || h.page, '/')
                   FROM questions q LEFT JOIN work w ON w.id = q.work LEFT JOIN threads h ON h.id = q.thread
                  WHERE q.id = ? AND q.answer IS NULL",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        Ok(found.map(|(text, title, open)| Note {
            kind: "needs",
            title: title.unwrap_or_else(|| "Evoker asks you".into()),
            text: plain(&text),
            open,
            name: format!("question-{id}"),
        }))
    }

    /// A change that waits for a word: the person tries it, and puts it in.
    fn change_note(&self, id: i64) -> Result<Option<Note>> {
        let change = self.change(id)?;
        Ok(change.waits.then(|| Note {
            kind: "needs",
            title: format!("Try it: {}", change.title),
            text: "It is done, and goes in when you say so.".into(),
            open: format!("/app/{}/change/{id}", change.repository),
            name: format!("change-{id}"),
        }))
    }

    /// What an add-on says waits, unless it says so all the time.
    fn need_note(&self, id: i64) -> Result<Option<Note>> {
        // What add-ons put there is counted from 1.
        if id == 0 {
            return Ok(self.low_disk()?.map(|(text, _)| Note {
                kind: "needs",
                title: "The disk is almost full".into(),
                text,
                open: "/settings/evoker".into(),
                name: "disk".into(),
            }));
        }
        Ok(self
            .conn
            .query_row(
                "SELECT n.title, n.text, n.open FROM needs n
                   JOIN add_ons a ON a.name = n.add_on AND a.is_on
                   JOIN events e ON e.what = 'need.added' AND e.thing = n.id
                  WHERE n.id = ?1 AND n.tell AND ?2 >= (SELECT count(*) FROM events o
                        WHERE o.what = 'need.added' AND o.by = e.by AND o.id <= e.id
                          AND o.at > strftime('%Y-%m-%dT%H:%M:%fZ', e.at, '-1 hour'))",
                params![id, MOST],
                |row| {
                    Ok(Note {
                        kind: "needs",
                        title: row.get(0)?,
                        text: plain(&row.get::<_, String>(1)?),
                        open: row.get(2)?,
                        name: format!("need-{id}"),
                    })
                },
            )
            .optional()?)
    }

    fn message_note(&self, id: i64) -> Result<Option<Note>> {
        // What a thread began with, and what the lead passed on, the person knows.
        let found: Option<(String, String, Option<String>, String)> = self
            .conn
            .query_row(
                "SELECT m.by, m.text, h.title, coalesce('/add-on/' || substr(h.by, 8) || h.page, '/')
                   FROM messages m LEFT JOIN threads h ON h.id = m.thread
                  WHERE m.id = ? AND NOT m.from_chat AND m.id > coalesce(h.begun, 0)",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?;
        let Some((by, text, thread, open)) = found else {
            return Ok(None);
        };
        let (kind, title) = match by.as_str() {
            by if thread.is_some() && !by.starts_with("person:") => {
                ("done", thread.unwrap_or_default())
            }
            "lead" => ("done", "Your lead answered".to_owned()),
            "evoker" => ("stopped", "Evoker".into()),
            by => {
                let Some(work) = by.strip_prefix("work:") else {
                    return Ok(None);
                };
                let (title, failed): (String, bool) = self.conn.query_row(
                    "SELECT title, state = 'FAILED' FROM work WHERE id = ?",
                    [work],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )?;
                if failed {
                    ("stopped", format!("Failed: {title}"))
                } else {
                    ("done", format!("Done: {title}"))
                }
            }
        };
        Ok(Some(Note {
            kind,
            title,
            text: plain(&text),
            open,
            name: format!("message-{id}"),
        }))
    }

    /// Where the device with this secret gets them.
    pub fn push_of(&self, secret: &str) -> Result<Push> {
        let sign_in = hash(secret);
        let found = self
            .pushes()?
            .into_iter()
            .find(|push| push.sign_in == sign_in);
        found.ok_or_else(|| Error::Refused("this device gets no notifications yet".into()))
    }
}

/// The beginning of a text, without what only makes sense on a page.
fn plain(text: &str) -> String {
    let words: Vec<&str> = text
        .split_whitespace()
        .filter(|word| *word != "-")
        .collect();
    let text: String = words
        .join(" ")
        .chars()
        .filter(|c| !"*`#".contains(*c))
        .collect();
    if text.chars().count() <= 200 {
        return text;
    }
    let cut: String = text.chars().take(199).collect();
    format!("{}…", cut.trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;

    #[test]
    fn news_come_once_and_say_what_they_are() {
        let me = Caller::Person(1);
        let mut store = Store::in_memory().unwrap();
        store.invite("ann").unwrap();
        store.say(&me, "before").unwrap();
        assert_eq!(store.news().unwrap(), [], "what was there is no news");
        store.say(&me, "mine").unwrap();
        assert_eq!(store.news().unwrap(), [], "nor is what the person says");
        store
            .write(|tx| super::super::work::message(tx, "lead", "**Done**, see `it`").map(drop))
            .unwrap();
        let news = store.news().unwrap();
        assert_eq!(news.len(), 1);
        assert_eq!(
            (news[0].kind, news[0].text.as_str()),
            ("done", "Done, see it")
        );
        assert_eq!(store.news().unwrap(), []);
    }

    #[test]
    fn a_device_is_told_until_it_signs_out() {
        let mut store = Store::in_memory().unwrap();
        let code = store.invite("ann").unwrap();
        let secret = store.sign_in(&code).unwrap();
        let push = Push {
            sign_in: String::new(),
            endpoint: "https://push.example.com/1".into(),
            key: "k".into(),
            auth: "a".into(),
            kinds: vec!["needs".into()],
        };
        store.set_push(&secret, Some(&push)).unwrap();
        assert_eq!(store.pushes().unwrap()[0].kinds, ["needs"]);
        let devices = store.devices(&Caller::Person(1), &secret).unwrap();
        store
            .sign_out_device(&Caller::Person(1), devices[0]["id"].as_str().unwrap())
            .unwrap();
        assert_eq!(store.pushes().unwrap(), []);
    }
}
