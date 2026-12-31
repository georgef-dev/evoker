//! Which folders of agents hold only what is over, and whether the disk has room.

use rusqlite::{OptionalExtension, params};

use super::work::OPEN;
use super::{NOW, Store, record};
use crate::caller::Caller;
use crate::error::Result;

/// The folder that some work was done in, all of it over.
pub struct Over {
    /// The number of the first work that had it.
    pub home: i64,
    pub ended: String,
    /// Whether that is longer ago than asked.
    pub is_old: bool,
}

/// What the list of what waits calls it, and what is new.
const LOW: i64 = 0;

impl Store {
    /// The homes in which all work is over, those that ended first come first.
    pub fn homes_over(&self, days: i64) -> Result<Vec<Over>> {
        Ok(self
            .conn
            .prepare_cached(&format!(
                "SELECT coalesce(home, id) at, coalesce(max(ended_at), ''),
                        coalesce(max(ended_at) < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || ? || ' days'), 0)
                   FROM work w GROUP BY at
                 HAVING NOT sum(state IN {OPEN})
                    AND NOT EXISTS (SELECT 1 FROM turns t JOIN work o ON o.id = t.work
                          WHERE t.ended_at IS NULL AND coalesce(o.home, o.id) = coalesce(w.home, w.id))
                  ORDER BY 2"
            ))?
            .query_map([days], |row| {
                Ok(Over {
                    home: row.get(0)?,
                    ended: row.get(1)?,
                    is_old: row.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn is_over(&self, home: i64) -> Result<bool> {
        Ok(!self
            .conn
            .prepare_cached(&format!(
                "SELECT 1 FROM work w WHERE coalesce(home, id) = ? AND (state IN {OPEN}
                    OR EXISTS (SELECT 1 FROM turns WHERE work = w.id AND ended_at IS NULL))"
            ))?
            .exists([home])?)
    }

    /// Notes that little room is left, in words, and whether no new work begins. Without, there is enough.
    pub fn disk_is_low(&mut self, low: Option<(String, bool)>) -> Result<()> {
        let by = Caller::Agent(None);
        self.write(|tx| {
            let before: Option<bool> = tx
                .query_row("SELECT is_full FROM disk", [], |row| row.get(0))
                .optional()?;
            let what = match (&low, before) {
                (None, None) => return Ok(()),
                (None, Some(_)) => {
                    tx.execute("DELETE FROM disk", [])?;
                    "need.gone"
                }
                (Some((text, is_full)), _) => {
                    let new = tx.execute(
                        &format!(
                            "INSERT INTO disk VALUES (1, {NOW}, ?1, ?2) ON CONFLICT DO UPDATE
                                SET text = ?1, is_full = ?2 WHERE text <> ?1 OR is_full <> ?2"
                        ),
                        params![text, is_full],
                    )?;
                    match (new, before) {
                        (0, _) => return Ok(()),
                        // That work waits now is news, and that a little more is gone is not.
                        (_, None) => "need.added",
                        (_, Some(false)) if *is_full => "need.added",
                        _ => "need.changed",
                    }
                }
            };
            record(tx, &by, what, "Need", LOW)
        })
    }

    /// What was noted about the room, when it is little, and whether no new work begins.
    pub fn low_disk(&self) -> Result<Option<(String, bool)>> {
        Ok(self
            .conn
            .query_row("SELECT text, is_full FROM disk", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .optional()?)
    }
}
