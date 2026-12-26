//! Copies of everything Evoker keeps, made by itself and when a person asks, and the way back.
//!
//! What never changes once it is written (git's objects, files people and agents gave) is linked and
//! not copied, so a copy takes little room. It is on the same disk: a person can also download one.

use std::io::{Read, Write};
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::caller::Caller;
use crate::error::{Error, Result, refused};
use crate::host::Host;
use crate::store::{Store, at_first, person};

const DATABASE: &str = "evoker.db";
/// The folders that are part of a copy. The homes of agents are not: work begins anew after going
/// back.
const FOLDERS: [&str; 3] = ["repositories", "artifacts", "files"];
const ABOUT: &str = "about.json";
/// There while a person goes back: where what was there before is meanwhile.
const UNDER_WAY: &str = "going-back";
const DAY: i64 = 24 * 60 * 60;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Backup {
    pub id: String,
    /// Seconds since 1970.
    pub at: i64,
    pub why: Why,
    pub bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// A person asked for it, or brought it from elsewhere. It stays until they remove it.
    Asked,
    File,
    Time,
    Update,
    AddOn,
    GoingBack,
}

fn folder(data: &Path) -> PathBuf {
    data.join("backups")
}

/// All there are, newest first.
pub fn list(data: &Path) -> Result<Vec<Backup>> {
    let mut all = Vec::new();
    let Ok(entries) = std::fs::read_dir(folder(data)) else {
        return Ok(all);
    };
    for entry in entries {
        let about = std::fs::read(entry?.path().join(ABOUT));
        all.extend(
            about
                .ok()
                .and_then(|about| serde_json::from_slice::<Backup>(&about).ok()),
        );
    }
    all.sort_by(|a, b| (b.at, &b.id).cmp(&(a.at, &a.id)));
    Ok(all)
}

fn find(data: &Path, id: &str) -> Result<(Backup, PathBuf)> {
    let found = list(data)?.into_iter().find(|one| one.id == id);
    let backup = found.ok_or_else(|| Error::Missing(format!("backup {id}")))?;
    let path = folder(data).join(&backup.id);
    Ok((backup, path))
}

/// Makes one of how things are now.
pub fn make(data: &Path, why: Why) -> Result<Backup> {
    let new = begin(data)?;
    copy_database(data, new.path())?;
    for name in FOLDERS {
        let from = data.join(name);
        if from.exists() {
            link(&from, &new.path().join(name))?;
        }
    }
    let made = keep(data, new, why)?;
    prune(data)?;
    Ok(made)
}

/// What is in the database now, in a file of its own.
pub(crate) fn copy_database(data: &Path, to: &Path) -> Result<()> {
    let conn = Connection::open(data.join(DATABASE))?;
    conn.busy_timeout(Duration::from_secs(10))?;
    conn.execute("VACUUM INTO ?", [to.join(DATABASE).to_string_lossy()])?;
    Ok(())
}

fn begin(data: &Path) -> Result<tempfile::TempDir> {
    let folder = folder(data);
    crate::private::create_dir_all(&folder)?;
    Ok(crate::private::tempdir_in(&folder)?)
}

fn keep(data: &Path, new: tempfile::TempDir, why: Why) -> Result<Backup> {
    crate::private::tighten_file(&new.path().join(DATABASE))?;
    let now = jiff::Timestamp::now();
    let name = now.strftime("%Y%m%d-%H%M%S").to_string();
    let id = (0..)
        .map(|n| {
            if n == 0 {
                name.clone()
            } else {
                format!("{name}-{n}")
            }
        })
        .find(|id| !folder(data).join(id).exists())
        .unwrap_or(name);
    let backup = Backup {
        at: now.as_second(),
        why,
        bytes: size(new.path())?,
        id,
    };
    crate::private::write(&new.path().join(ABOUT), serde_json::to_vec(&backup)?)?;
    std::fs::rename(new.path(), folder(data).join(&backup.id))?;
    // It has another name now, so nothing is left to clean away.
    let _ = new.keep();
    Ok(backup)
}

fn size(path: &Path) -> Result<u64> {
    let mut bytes = 0;
    for entry in std::fs::read_dir(path)? {
        let entry = entry?;
        let meta = entry.metadata()?;
        bytes += if meta.is_dir() {
            size(&entry.path())?
        } else {
            meta.len()
        };
    }
    Ok(bytes)
}

/// Copies a folder. Git's objects come last, so that all that names one has it.
fn link(from: &Path, to: &Path) -> Result<()> {
    crate::private::create_dir_all(to)?;
    let mut entries = std::fs::read_dir(from)?.collect::<std::io::Result<Vec<_>>>()?;
    entries.sort_by_key(|entry| entry.file_name() == "objects");
    let inside = from.components().any(|part| part.as_os_str() == "objects")
        || from.ends_with("artifacts")
        || from.ends_with("files");
    for entry in entries {
        let (path, name) = (entry.path(), entry.file_name());
        let new = to.join(&name);
        let name = name.to_string_lossy();
        let kind = entry.file_type()?;
        if kind.is_dir() {
            link(&path, &new)?;
        } else if kind.is_file() && !name.ends_with(".lock") && !name.starts_with("tmp_") {
            let done = if inside && std::fs::hard_link(&path, &new).is_ok() {
                Ok(())
            } else {
                std::fs::copy(&path, &new).map(drop)
            };
            match done {
                // Git took it away in the meantime.
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                done => done?,
            }
        }
    }
    Ok(())
}

/// Which of those Evoker made by itself are no longer needed, when so many of the newest stay, and one of
/// each week for so many weeks.
fn stale(all: &[Backup], now: i64, newest: usize, for_weeks: i64) -> Vec<String> {
    let mut weeks = std::collections::BTreeSet::new();
    all.iter()
        .filter(|one| !matches!(one.why, Why::Asked | Why::File))
        .enumerate()
        .filter(|(place, one)| {
            let week = one.at / (7 * DAY);
            let first = weeks.insert(week) && now - one.at < for_weeks * 7 * DAY;
            *place >= newest && !first
        })
        .map(|(_, one)| one.id.clone())
        .collect()
}

fn prune(data: &Path) -> Result<()> {
    // Read from the file itself, as before an update nothing else may open it yet. When that does not work,
    // nothing is removed.
    let conn = Connection::open(data.join(DATABASE))?;
    conn.busy_timeout(Duration::from_secs(10))?;
    let any = conn.table_exists(None, "settings")?;
    let set = |name: &str| -> Result<i64> {
        if !any {
            return Ok(at_first(name));
        }
        let value: Option<String> = conn
            .query_row("SELECT value FROM settings WHERE name = ?", [name], |row| {
                row.get(0)
            })
            .optional()?;
        let value = value.and_then(|value| value.parse().ok());
        Ok(value.unwrap_or_else(|| at_first(name)))
    };
    let newest = usize::try_from(set("backup.newest")?).unwrap_or(usize::MAX);
    let weeks = set("backup.weeks")?;
    let now = jiff::Timestamp::now().as_second();
    for id in stale(&list(data)?, now, newest, weeks) {
        std::fs::remove_dir_all(folder(data).join(id))?;
    }
    Ok(())
}

/// The room that all of them take: what would be free without them. What they share with each other counts
/// once, and what Evoker itself still has does not count.
pub fn room(data: &Path) -> Result<u64> {
    let folder = folder(data);
    let mut found = std::collections::HashMap::new();
    if folder.exists() {
        links(&folder, &mut found)?;
    }
    Ok(found
        .values()
        .filter(|(here, all, _)| here >= all)
        .map(|(.., bytes)| bytes)
        .sum())
}

/// Each file by what it is on the disk: how many names it has in here, how many in all, and its size.
fn links(
    path: &Path,
    found: &mut std::collections::HashMap<(u64, u64), (u64, u64, u64)>,
) -> Result<()> {
    for entry in std::fs::read_dir(path)? {
        let entry = entry?;
        // One may be removed or made while this looks.
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            links(&entry.path(), found)?;
        } else {
            let one = found.entry((meta.dev(), meta.ino()));
            one.or_insert((0, meta.nlink(), meta.len())).0 += 1;
        }
    }
    Ok(())
}

pub fn remove(data: &Path, by: &Caller, id: &str) -> Result<()> {
    person(by)?;
    let (_, path) = find(data, id)?;
    Ok(std::fs::remove_dir_all(path)?)
}

/// Makes one, if it is time.
pub fn make_if_due(host: &Host) -> Result<()> {
    let hours = host.api.store().number("backup.hours")?.unwrap_or(24);
    // Only those made on time count, so that they stay at about the same time of day.
    let all = list(&host.data)?;
    let last = all
        .iter()
        .find(|one| one.why == Why::Time)
        .map_or(0, |one| one.at);
    if hours == 0 || jiff::Timestamp::now().as_second() - last < hours * 60 * 60 {
        return Ok(());
    }
    make(&host.data, Why::Time).map(drop)
}

/// Before this program, which is another than ran last, touches anything.
pub fn before_update(data: &Path) -> Result<()> {
    let same = || -> std::io::Result<bool> {
        let (now, last) = (
            crate::sandbox::this_program()?,
            data.join("bin").join("evoker"),
        );
        Ok(
            std::fs::metadata(&now)?.len() == std::fs::metadata(&last)?.len()
                && std::fs::read(&now)? == std::fs::read(&last)?,
        )
    };
    if !data.join(DATABASE).exists() || same().unwrap_or(false) {
        return Ok(());
    }
    make(data, Why::Update).map(drop)
}

/// Goes back to a copy: everything is as it was then. How it is now is kept as another copy.
pub fn restore(host: &Host, by: &Caller, id: &str) -> Result<()> {
    person(by)?;
    let (backup, from) = find(&host.data, id)?;
    check(&from)?;
    let _rest = host.rest()?;
    let data = &host.data;
    make(data, Why::GoingBack)?;
    // Everything is made ready first, so that what is left to do is quick and can be undone.
    let new = crate::private::tempdir_in(data)?;
    let old = crate::private::tempdir_in(data)?;
    std::fs::copy(from.join(DATABASE), new.path().join(DATABASE))?;
    for name in FOLDERS {
        let from = from.join(name);
        if from.exists() {
            link(&from, &new.path().join(name))?;
        } else {
            crate::private::create_dir_all(&new.path().join(name))?;
        }
    }
    {
        let mut store = host.api.store();
        let kept = store.what_stays()?;
        *store = Store::in_memory()?;
        note(data, old.path())?;
        let swapped = move_all(&swap(data, new.path(), old.path()))
            .and_then(|()| Store::open(&data.join(DATABASE)))
            .and_then(|mut next| {
                next.went_back(&kept, backup.at)?;
                Ok(next)
            });
        match swapped {
            Ok(next) => *store = next,
            Err(error) => {
                put_back(data, old.path())?;
                std::fs::remove_file(data.join(UNDER_WAY))?;
                *store = Store::open(&data.join(DATABASE))?;
                return Err(error);
            }
        }
        // From here on it has happened.
        std::fs::remove_file(data.join(UNDER_WAY))?;
    }
    // What agents had begun fits nothing any more.
    let _ = std::fs::remove_dir_all(data.join("agents"));
    host.unpack_add_ons()?;
    host.api.reload()
}

/// Notes it so that it is still there after the power went off.
fn note(data: &Path, old: &Path) -> Result<()> {
    let name = old.file_name().unwrap_or_default().to_string_lossy();
    let path = data.join(UNDER_WAY);
    crate::private::write(&path, name.as_bytes())?;
    std::fs::File::open(&path)?.sync_all()?;
    Ok(std::fs::File::open(data)?.sync_all()?)
}

/// When Evoker ended in the middle of going back, everything is as it was before that again. A person can
/// then go back once more. Nothing else may run on this data.
pub fn after_a_crash(data: &Path) -> Result<()> {
    let Ok(name) = std::fs::read_to_string(data.join(UNDER_WAY)) else {
        return Ok(());
    };
    let old = data.join(Path::new(&name).file_name().unwrap_or_default());
    if name.is_empty() || !old.is_dir() {
        return refused("it ended while going back to a backup, and what was there before is gone");
    }
    put_back(data, &old)?;
    std::fs::remove_file(data.join(UNDER_WAY))?;
    Ok(std::fs::remove_dir_all(old)?)
}

/// What SQLite keeps beside a database. It must never be read into another one.
const BESIDE: [&str; 2] = ["evoker.db-wal", "evoker.db-shm"];

type Moves = Vec<(PathBuf, PathBuf)>;

/// Does these in this order. What is not there is left out.
fn move_all(moves: &Moves) -> Result<()> {
    for (from, to) in moves {
        if from.exists() {
            std::fs::rename(from, to)?;
        }
    }
    Ok(())
}

/// Puts what is in `new` in place, and what was there in `old`.
fn swap(data: &Path, new: &Path, old: &Path) -> Moves {
    // The database goes after what is beside it: `undo` tells by it whose that is.
    FOLDERS
        .into_iter()
        .chain(BESIDE)
        .chain([DATABASE])
        .flat_map(|name| {
            [
                (data.join(name), old.join(name)),
                (new.join(name), data.join(name)),
            ]
        })
        .collect()
}

/// Puts back what `swap` took away, however far it came. It can be broken off itself, and done again:
/// `core/tla/GoingBack.tla`.
fn undo(data: &Path, old: &Path, away: &Path) -> Moves {
    let mut moves = Vec::new();
    // While the database from before is away, what is beside the one here belongs to that one.
    if old.join(DATABASE).exists() {
        moves.extend(BESIDE.map(|name| (data.join(name), away.join(name))));
    }
    for name in [DATABASE].into_iter().chain(BESIDE).chain(FOLDERS) {
        if old.join(name).exists() {
            moves.push((data.join(name), away.join(name)));
            moves.push((old.join(name), data.join(name)));
        }
    }
    moves
}

fn put_back(data: &Path, old: &Path) -> Result<()> {
    let away = crate::private::tempdir_in(data)?;
    move_all(&undo(data, old, away.path()))
}

/// Whether this can be gone back to.
fn check(folder: &Path) -> Result<()> {
    let read = || -> Result<String> {
        let conn = Connection::open(folder.join(DATABASE))?;
        Store::check_version(&conn)?;
        Ok(conn.query_row("PRAGMA integrity_check", [], |row| row.get(0))?)
    };
    match read() {
        Ok(said) if said == "ok" => Ok(()),
        Ok(said) => refused(format!("this backup is damaged: {said}")),
        Err(Error::Refused(why)) => refused(why),
        Err(_) => refused("this is not a backup of Evoker"),
    }
}

/// Writes one as a file to keep elsewhere.
pub fn pack(data: &Path, by: &Caller, id: &str) -> Result<std::fs::File> {
    person(by)?;
    let (_, path) = find(data, id)?;
    let file = tempfile::tempfile_in(data)?;
    let zip = flate2::write::GzEncoder::new(file, flate2::Compression::fast());
    let mut tar = tar::Builder::new(zip);
    tar.follow_symlinks(false);
    tar.append_dir_all(".", &path)?;
    let mut file = tar.into_inner()?.finish()?;
    file.flush()?;
    std::io::Seek::rewind(&mut file)?;
    Ok(file)
}

/// Takes one that was kept elsewhere. Nothing changes until a person goes back to it.
pub fn unpack(data: &Path, by: &Caller, file: impl Read) -> Result<Backup> {
    person(by)?;
    let new = begin(data)?;
    let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
    let not_one = |_| Error::Refused("this is not a backup of Evoker".into());
    for entry in tar.entries().map_err(not_one)? {
        let mut entry = entry.map_err(not_one)?;
        let path = entry.path().map_err(not_one)?.into_owned();
        let mut parts = path.components().filter(|part| *part != Component::CurDir);
        let first = match parts.next() {
            Some(Component::Normal(name)) => name.to_string_lossy().into_owned(),
            None => continue,
            _ => return refused("this is not a backup of Evoker"),
        };
        let kind = entry.header().entry_type();
        let known = first == DATABASE || first == ABOUT || FOLDERS.contains(&first.as_str());
        if !known || !(kind.is_file() || kind.is_dir()) || !entry.unpack_in(new.path())? {
            return refused("this is not a backup of Evoker");
        }
    }
    crate::private::tighten(new.path())?;
    // A repository's settings and hooks can run programs, and Evoker's own have none.
    if let Ok(repositories) = std::fs::read_dir(new.path().join("repositories")) {
        for repository in repositories {
            crate::git::plain_settings(&repository?.path())?;
        }
    }
    check(new.path())?;
    keep(data, new, Why::File)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_newest_and_one_of_each_week_stay() {
        let now = 100 * 7 * DAY + DAY;
        let one = |days: i64, why| Backup {
            id: days.to_string(),
            at: now - days * DAY,
            why,
            bytes: 0,
        };
        let mut all: Vec<Backup> = (0..60).map(|day| one(day, Why::Time)).collect();
        all.push(one(300, Why::Asked));
        let left = |newest, weeks| {
            let stale = stale(&all, now, newest, weeks);
            let ids = all.iter().map(|one| one.id.clone());
            ids.filter(|id| !stale.contains(id)).collect::<Vec<_>>()
        };
        let ten = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
        assert_eq!(left(10, 5)[..10], ten);
        assert_eq!(left(10, 5)[10..], ["16", "23", "30", "300"]);
        // What a person made stays, however little is kept.
        assert_eq!(left(1, 0), ["0", "300"]);
        assert_eq!(left(2, 2), ["0", "1", "2", "9", "300"]);
        assert_eq!(left(100, 0).len(), all.len());
    }

    #[test]
    fn a_crash_while_going_back_loses_nothing() {
        let all: Vec<&str> = FOLDERS
            .into_iter()
            .chain(BESIDE)
            .chain([DATABASE])
            .collect();
        // Whether SQLite left something beside the old one, and which step is the last before a crash.
        for (beside, first) in [false, true]
            .into_iter()
            .flat_map(|b| (0..=12).map(move |n| (b, n)))
        {
            for second in 0..=14 {
                let data = tempfile::tempdir().unwrap();
                let data = data.path();
                let (new, old) = (data.join("new"), data.join("old"));
                for folder in [&new, &old] {
                    std::fs::create_dir(folder).unwrap();
                }
                for name in all.iter().filter(|name| beside || !BESIDE.contains(name)) {
                    std::fs::write(data.join(name), "before").unwrap();
                }
                for name in FOLDERS.into_iter().chain([DATABASE]) {
                    std::fs::write(new.join(name), "backup").unwrap();
                }
                note(data, &old).unwrap();
                move_all(&swap(data, &new, &old).into_iter().take(first).collect()).unwrap();
                if first == 12 {
                    std::fs::write(data.join(BESIDE[0]), "backup").unwrap();
                }
                let away = data.join("away");
                std::fs::create_dir(&away).unwrap();
                let begun = undo(data, &old, &away).into_iter().take(second).collect();
                move_all(&begun).unwrap();

                after_a_crash(data).unwrap();
                for name in &all {
                    let there = std::fs::read_to_string(data.join(name)).ok();
                    let was = (beside || !BESIDE.contains(name)).then(|| "before".to_owned());
                    assert_eq!(there, was, "{name} after {first} and {second}, {beside}");
                }
                assert!(!data.join(UNDER_WAY).exists() && !old.exists());
            }
        }
    }
}
