//! What goes on, as the person sees it at home. An add-on says what it is and how far it is. Whether
//! agents work on it, and whether it waits for the person, is read from the work itself, so nobody can
//! say it is under way when it is not. Work that belongs to none of it is there as itself.

use rusqlite::params;

use super::{NOW, Store, record};
use crate::caller::{Caller, Permission};
use crate::error::{Result, refused};

/// How many things of one add-on can go on at the same time.
const MOST: usize = 50;
const MOST_ABOUT: usize = 200;

/// Something an add-on says goes on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnderWay {
    pub key: String,
    pub title: String,
    pub text: String,
    pub page: String,
    /// So many done, of so many.
    pub far: Option<(i64, i64)>,
    /// The add-on's own things whose work belongs to it.
    pub about: Vec<(String, i64)>,
    /// Whether something the add-on put on the list of what waits is about it.
    pub needs: bool,
}

/// One thing that goes on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Going {
    pub id: String,
    pub title: String,
    pub text: String,
    pub add_on: Option<String>,
    /// Where it is, as in the address after `#`.
    pub page: Option<String>,
    pub work: Option<i64>,
    pub far: Option<(i64, i64)>,
    pub needs: bool,
    /// How many agents work on it now.
    pub at_work: i64,
    pub spent_cents: i64,
    /// When agents go on whose account is at its limit, if that is all it waits for.
    pub until: Option<i64>,
    pub since: String,
}

impl Going {
    /// What waits for the person goes before what runs beside it.
    pub fn state(&self) -> &'static str {
        match (self.needs, self.at_work) {
            (true, _) => "NEEDS_YOU",
            (false, 0) => "WAITING",
            _ => "WORKING",
        }
    }
}

/// Work that has not ended, with its parts taken together.
struct Open {
    id: i64,
    title: String,
    about: Option<(String, i64)>,
    agent: String,
    page: Option<String>,
    since: String,
    spent: i64,
    at_work: i64,
    needs: bool,
    until: Option<i64>,
}

impl Store {
    /// All that goes on, what began first at the beginning.
    pub fn all_going(&self, by: &Caller) -> Result<Vec<Going>> {
        by.check(&Permission::WorkRead)?;
        let mut open = self.open_work()?;
        // Asked in a thread, and by no work: by whoever answers there.
        let asked: Vec<(String, i64)> = self
            .conn
            .prepare_cached(
                "SELECT h.about_type, h.about FROM questions q JOIN threads h ON h.id = q.thread
                  WHERE q.answer IS NULL AND q.work IS NULL",
            )?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        type Kept = (Going, String);
        let kept: Vec<Kept> = self
            .conn
            .prepare_cached(
                "SELECT g.id, g.title, g.text, g.add_on, g.open, g.done, g.total, g.needs, g.since, g.about,
                        (SELECT coalesce(sum(w.spent_cents), 0) FROM json_each(g.about) a JOIN work w
                            ON w.about_type = a.value ->> 0 AND w.about = a.value ->> 1
                         WHERE w.part_of IS NULL)
                   FROM going g JOIN add_ons a ON a.name = g.add_on AND a.is_on
                  ORDER BY g.since, g.id",
            )?
            .query_map([], |row| {
                let far: (Option<i64>, Option<i64>) = (row.get(5)?, row.get(6)?);
                Ok((
                    Going {
                        id: format!("going-{}", row.get::<_, i64>(0)?),
                        title: row.get(1)?,
                        text: row.get(2)?,
                        add_on: row.get(3)?,
                        page: row.get(4)?,
                        work: None,
                        far: far.0.zip(far.1),
                        needs: row.get(7)?,
                        at_work: 0,
                        spent_cents: row.get(10)?,
                        until: None,
                        since: row.get(8)?,
                    },
                    row.get(9)?,
                ))
            })?
            .collect::<rusqlite::Result<_>>()?;
        let mut all = Vec::new();
        for (mut one, about) in kept {
            let about: Vec<(String, i64)> = serde_json::from_str(&about)?;
            let its = |of: &Open| of.about.as_ref().is_some_and(|thing| about.contains(thing));
            let mine: Vec<&Open> = open.iter().filter(|work| its(work)).collect();
            one.needs |= mine.iter().any(|work| work.needs)
                || asked.iter().any(|thing| about.contains(thing));
            one.at_work = mine.iter().map(|work| work.at_work).sum();
            if mine.iter().all(|work| work.until.is_some()) {
                one.until = mine.iter().filter_map(|work| work.until).min();
            }
            open.retain(|work| !its(work));
            all.push(one);
        }
        all.extend(open.into_iter().map(|work| Going {
            id: format!("work-{}", work.id),
            title: work.title,
            text: work.agent,
            add_on: None,
            page: work.page,
            work: Some(work.id),
            far: None,
            needs: work.needs,
            at_work: work.at_work,
            spent_cents: work.spent,
            until: work.until,
            since: work.since,
        }));
        all.sort_by(|a, b| a.since.cmp(&b.since));
        Ok(all)
    }

    fn open_work(&self) -> Result<Vec<Open>> {
        let row = super::table("Work").expect("work is kept").1;
        Ok(self
            .conn
            .prepare_cached(&format!(
                "WITH RECURSIVE tree(root, id) AS (
                     SELECT id, id FROM work WHERE part_of IS NULL
                        AND state IN ('WAITING', 'WORKING', 'ASKING', 'HELD')
                     UNION ALL SELECT root, work.id FROM work JOIN tree ON part_of = tree.id)
                 SELECT r.id, r.title, r.about_type, r.about, coalesce(a.name, ''),
                        '/add-on/' || substr(h.by, 8) || h.page, r.created_at, r.spent_cents,
                        (SELECT count(*) FROM tree JOIN work w ON w.id = tree.id
                          WHERE root = r.id AND w.state = 'WORKING'),
                        EXISTS (SELECT 1 FROM tree JOIN work w ON w.id = tree.id
                          WHERE root = r.id AND ((w.state = 'HELD' AND w.stage = 'HOLD')
                             OR EXISTS (SELECT 1 FROM questions q WHERE q.work = w.id AND q.answer IS NULL))),
                        (SELECT {row} ->> 'pausedUntil' FROM work WHERE work.id = r.id)
                   FROM work r LEFT JOIN agents a ON a.id = r.agent LEFT JOIN threads h ON h.id = r.thread
                  WHERE r.id IN (SELECT root FROM tree) ORDER BY r.id"
            ))?
            .query_map([], |row| {
                let about: (Option<String>, Option<i64>) = (row.get(2)?, row.get(3)?);
                Ok(Open {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    about: about.0.zip(about.1),
                    agent: row.get(4)?,
                    page: row.get(5)?,
                    since: row.get(6)?,
                    spent: row.get(7)?,
                    at_work: row.get(8)?,
                    needs: row.get(9)?,
                    until: row.get(10)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?)
    }

    /// All that goes on in an add-on, in place of what it said before. Whether that changed anything.
    pub fn set_going(&mut self, by: &Caller, all: &[UnderWay]) -> Result<bool> {
        by.check(&Permission::Notify)?;
        let Caller::AddOn { name, .. } = by else {
            return refused("only an add-on says what goes on in it");
        };
        if all.len() > MOST {
            return refused(format!("at most {MOST} things of an add-on can go on"));
        }
        for (index, one) in all.iter().enumerate() {
            let fits = |text: &str, most| !text.trim().is_empty() && text.chars().count() <= most;
            if !fits(&one.key, 100) || !fits(&one.title, 80) || one.text.chars().count() > 120 {
                return refused(
                    "what goes on has a key of at most 100 letters, a title of at most 80, and a \
                     text of at most 120",
                );
            }
            if !one.page.starts_with('/') {
                return refused(format!("the path {:?} must begin with /", one.page));
            }
            if one
                .far
                .is_some_and(|(done, of)| done < 0 || of < 1 || done > of)
            {
                return refused(
                    "how far it is needs `done` and `of`, with no more done than there is",
                );
            }
            if one.about.len() > MOST_ABOUT
                || !one
                    .about
                    .iter()
                    .all(|(of, _)| of.starts_with(&format!("{name}_")))
            {
                return refused(format!(
                    "what goes on is about at most {MOST_ABOUT} things, of the add-on's own"
                ));
            }
            if all[..index].iter().any(|other| other.key == one.key) {
                return refused(format!("two things that go on have the key {:?}", one.key));
            }
        }
        self.write(|tx| {
            let keys = serde_json::to_string(&all.iter().map(|one| &one.key).collect::<Vec<_>>())?;
            let mut changed = tx.execute(
                "DELETE FROM going WHERE add_on = ? AND key NOT IN (SELECT value FROM json_each(?))",
                params![name, keys],
            )?;
            for one in all {
                let (done, of) = one.far.unzip();
                changed += tx.execute(
                    &format!(
                        "INSERT INTO going (add_on, key, title, text, open, done, total, about, needs, since)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, {NOW})
                         ON CONFLICT DO UPDATE SET title = ?3, text = ?4, open = ?5, done = ?6, total = ?7,
                                about = ?8, needs = ?9
                          WHERE title <> ?3 OR text <> ?4 OR open <> ?5 OR done IS NOT ?6 OR total IS NOT ?7
                             OR about <> ?8 OR needs <> ?9"
                    ),
                    params![
                        name,
                        one.key,
                        one.title,
                        one.text,
                        format!("/add-on/{name}{}", one.page),
                        done,
                        of,
                        serde_json::to_string(&one.about)?,
                        one.needs
                    ],
                )?;
            }
            if changed > 0 {
                record(tx, by, "going.changed", "Going", 0)?;
            }
            Ok(changed > 0)
        })
    }
}
