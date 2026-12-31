//! Keeps the disk from filling up. What building leaves in the folders of agents is cleared when their work is over,
//! and the person is told when little room is left all the same.
//!
//! Nothing anybody wrote goes: a folder of build output says so itself, with a file `CACHEDIR.TAG`, and
//! `node_modules` is made from the list beside it. Work that is not over keeps all it has.

use std::collections::HashMap;
use std::io::Read;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::error::Result;
use crate::host::Host;

const GB: u64 = 1_000_000_000;
/// The first line of the file, as <https://bford.info/cachedir/> has it.
const SIGNATURE: &[u8] = b"Signature: 8a477f597d28d172789f06886806bc55";
/// Build output is not looked for deeper than this in a folder.
const DEEP: usize = 6;
/// What was downloaded stays so long, for the next work in the same place.
const CACHE_DAYS: i64 = 7;
/// What is on its way out, in the home of some work.
const GONE: &str = "gone-build-";

/// The room on a disk, in bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Room {
    pub free: u64,
    pub all: u64,
}

impl Room {
    /// Of the disk that has this folder.
    pub fn of(path: &Path) -> Result<Room> {
        let path = std::ffi::CString::new(path.as_os_str().as_bytes())
            .map_err(|error| std::io::Error::other(error.to_string()))?;
        // SAFETY: the path ends with a zero, and all of `found` may be zeros.
        let (done, found) = unsafe {
            let mut found: libc::statvfs = std::mem::zeroed();
            (libc::statvfs(path.as_ptr(), &raw mut found), found)
        };
        if done != 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        // How wide these are differs between systems.
        #[allow(clippy::unnecessary_cast, clippy::cast_lossless)]
        Ok(Room {
            free: found.f_bavail as u64 * found.f_frsize as u64,
            all: found.f_blocks as u64 * found.f_frsize as u64,
        })
    }

    /// So little that caches go too.
    fn is_tight(self) -> bool {
        self.free < (self.all / 10).min(20 * GB)
    }

    /// So little that the person should know.
    fn is_low(self) -> bool {
        self.free < (self.all / 30).min(5 * GB)
    }

    /// So little that work would fail for it.
    fn is_full(self) -> bool {
        self.free < (self.all / 60).min(2 * GB)
    }

    fn words(self) -> String {
        let gb = |bytes: u64| bytes as f64 / GB as f64;
        let still = if self.is_full() {
            "New work waits until there is more. The chat still answers."
        } else {
            "When it is full, work fails."
        };
        format!(
            "{:.1} GB of {:.0} GB is free on the computer that Evoker runs on. {still}",
            gb(self.free),
            gb(self.all)
        )
    }
}

/// The homes that were cleared, with when their last work ended, and whether their caches went too.
pub type Cleared = Mutex<HashMap<i64, (String, bool)>>;

/// Clears away what is over, and notes how much room is left.
pub fn tidy(host: &Host) -> Result<()> {
    let on = host.api.store().number("disk.clear")? != Some(0);
    let room = Room::of(&host.data)?;
    if on {
        clear(host, room.is_tight())?;
    }
    note(host, Room::of(&host.data)?)
}

pub fn note(host: &Host, room: Room) -> Result<()> {
    let low = room.is_low().then(|| (room.words(), room.is_full()));
    host.api.store().disk_is_low(low)
}

/// Clears the homes of work that is over. When room is tight, their caches go as well, however new.
pub fn clear(host: &Host, tight: bool) -> Result<()> {
    let agents = host.data.join("agents");
    let mut cleared = host
        .cleared
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let over = host.api.store().homes_over(CACHE_DAYS)?;
    for one in over {
        let caches = tight || one.is_old;
        let now = (one.ended.clone(), caches);
        let home = agents.join(format!("work-{}", one.home));
        if cleared.get(&one.home) == Some(&now) || !home.is_dir() {
            continue;
        }
        let mut found = Vec::new();
        builds(&home.join("folder"), 0, &mut found);
        // Each turn begins with an empty one.
        found.push(home.join("state").join("tmp"));
        if caches {
            found.push(home.join("state").join("cache"));
        }
        let out = home.join(format!("{GONE}{}", one.home));
        {
            // While this is held no turn begins, so nobody works in it when it moves out of the way.
            let store = host.api.store();
            if !store.is_over(one.home)? {
                continue;
            }
            crate::private::create_dir_all(&out)?;
            for (index, path) in found.iter().enumerate() {
                // It is there only if nothing went wrong last time.
                let _ = std::fs::rename(path, out.join(format!("{}-{index}", uuid())));
            }
        }
        if let Err(error) = remove(&out) {
            eprintln!("evoker: clearing away {}: {error}", out.display());
        }
        cleared.insert(one.home, now);
    }
    Ok(())
}

/// A name nothing else in the folder has.
fn uuid() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_nanos())
}

/// Finds the folders in here that are only what building left. Links are not followed.
fn builds(folder: &Path, deep: usize, found: &mut Vec<PathBuf>) {
    let Ok(all) = std::fs::read_dir(folder) else {
        return;
    };
    for one in all.flatten() {
        if !one.file_type().is_ok_and(|kind| kind.is_dir()) || one.file_name() == ".git" {
            continue;
        }
        let path = one.path();
        let packages = one.file_name() == "node_modules" && folder.join("package.json").is_file();
        if packages || is_tagged(&path) {
            found.push(path);
        } else if deep < DEEP {
            builds(&path, deep + 1, found);
        }
    }
}

fn is_tagged(folder: &Path) -> bool {
    let tag = folder.join("CACHEDIR.TAG");
    // An agent may have put anything there, such as a pipe that never ends.
    if !tag.symlink_metadata().is_ok_and(|meta| meta.is_file()) {
        return false;
    }
    let mut start = Vec::new();
    std::fs::File::open(tag)
        .and_then(|file| file.take(SIGNATURE.len() as u64).read_to_end(&mut start))
        .is_ok_and(|_| start == SIGNATURE)
}

/// Removes a folder, with what cannot be written to. Some tools keep what they downloaded that way.
fn remove(folder: &Path) -> std::io::Result<()> {
    if std::fs::remove_dir_all(folder).is_ok() {
        return Ok(());
    }
    open_up(folder);
    std::fs::remove_dir_all(folder)
}

fn open_up(folder: &Path) {
    let _ = std::fs::set_permissions(folder, std::fs::Permissions::from_mode(0o700));
    for one in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        if one.file_type().is_ok_and(|kind| kind.is_dir()) {
            open_up(&one.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_building_left_is_found() {
        let folder = tempfile::tempdir().unwrap();
        let at = |path: &str| {
            let path = folder.path().join(path);
            std::fs::create_dir_all(&path).unwrap();
            path
        };
        let tag = |path: &Path, text: &[u8]| std::fs::write(path.join("CACHEDIR.TAG"), text);
        tag(&at("server/target"), &[SIGNATURE, b"\n# more"].concat()).unwrap();
        tag(&at("notes"), b"mine").unwrap();
        at("src/target");
        at("alone/node_modules");
        at("web/node_modules/left/node_modules");
        std::fs::write(folder.path().join("web/package.json"), "{}").unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        tag(elsewhere.path(), SIGNATURE).unwrap();
        std::os::unix::fs::symlink(elsewhere.path(), folder.path().join("link")).unwrap();
        let mut found = Vec::new();
        builds(folder.path(), 0, &mut found);
        found.sort();
        assert_eq!(
            found,
            [at("server/target"), at("web/node_modules")],
            "and nothing that is only called so, or is a link"
        );
    }

    #[test]
    fn what_cannot_be_written_to_goes_too() {
        let folder = tempfile::tempdir().unwrap();
        let out = folder.path().join("out");
        let deep = out.join("a").join("b");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("c"), "x").unwrap();
        std::fs::set_permissions(&deep, std::fs::Permissions::from_mode(0o500)).unwrap();
        remove(&out).unwrap();
        assert!(!out.exists());
    }

    #[test]
    fn how_little_is_too_little() {
        let of = |free, all| {
            let room = Room {
                free: free * GB / 10,
                all: all * GB,
            };
            (room.is_tight(), room.is_low(), room.is_full())
        };
        assert_eq!(of(250, 250), (false, false, false));
        assert_eq!(of(190, 250), (true, false, false));
        assert_eq!(of(49, 250), (true, true, false));
        assert_eq!(of(19, 250), (true, true, true));
        assert_eq!(of(19, 30), (true, false, false), "a small disk");
    }
}
