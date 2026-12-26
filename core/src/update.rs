//! Newer versions of Evoker itself: it looks for one now and then, asks the person, and on a yes puts it
//! in the place of this one and begins again.
//!
//! What comes is what the installer would get, from the same place. Before anything is replaced, the new
//! one has to read a copy of what Evoker keeps.

use std::io::Read;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use ureq::config::Config;

use crate::caller::Caller;
use crate::error::{Error, Result, refused};
use crate::host::Host;
use crate::store::{Store, person};

const HERE: &str = env!("CARGO_PKG_VERSION");
const RELEASES: &str = "https://github.com/georgef-dev/evoker/releases";
/// What changed in each version.
const NEWS: &str = "https://evoker.run/changelog.html";
const EVERY: i64 = 60 * 60;
const MOST: u64 = 300 * 1024 * 1024;
const TRY_TIME: Duration = Duration::from_secs(120);
/// What lies beside the program, in `share/evoker`.
const BESIDE: [&str; 3] = ["LICENSE", "NOTICES", "tla2tools.jar"];

/// Where releases are. A fork has its own.
fn releases() -> String {
    std::env::var("EVOKER_RELEASES")
        .ok()
        .filter(|at| !at.is_empty())
        .unwrap_or_else(|| RELEASES.into())
}

/// Three numbers, such as 0.1.2.
fn numbers(version: &str) -> Option<[u32; 3]> {
    let parts: Vec<&str> = version.split('.').collect();
    let plain = |part: &&str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    if parts.len() != 3 || !parts.iter().all(plain) {
        return None;
    }
    let mut all = parts.iter().map(|part| part.parse().ok());
    Some([all.next()??, all.next()??, all.next()??])
}

fn is_newer(version: &str, than: &str) -> bool {
    matches!((numbers(version), numbers(than)), (Some(new), Some(old)) if new > old)
}

/// Where this program is, and what lies beside it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Place {
    program: PathBuf,
    share: PathBuf,
}

/// Where a newer one goes. None when something else looks after this one: it is part of the system, came with
/// Nix, or was just built. A file that was replaced since has no name any more, so this is asked early.
pub fn place() -> Option<&'static Place> {
    static PLACE: OnceLock<Option<Place>> = OnceLock::new();
    PLACE
        .get_or_init(|| place_of(&std::env::current_exe().ok()?))
        .as_ref()
}

fn place_of(program: &Path) -> Option<Place> {
    let bin = program.parent()?;
    // The installer keeps the rest in the folder above. Who put it somewhere by hand has it right beside.
    let installed = bin.parent()?.join("share/evoker");
    let is_installed =
        program.ends_with("bin/evoker") && BESIDE.iter().all(|one| installed.join(one).is_file());
    if is_installed {
        return Some(Place {
            program: program.to_owned(),
            share: installed,
        });
    }
    let is_built =
        ["debug", "release"].iter().any(|name| bin.ends_with(name)) && bin.join("deps").is_dir();
    // Whether this may change what is in there is found out by doing it.
    let is_ours = !program.starts_with("/nix") && tempfile::NamedTempFile::new_in(bin).is_ok();
    (is_ours && !is_built).then(|| Place {
        program: program.to_owned(),
        share: bin.join("share/evoker"),
    })
}

fn agent(from: &str, redirects: u32) -> ureq::Agent {
    Config::builder()
        // Only somebody who tries this out has them elsewhere than on https.
        .https_only(from.starts_with("https://"))
        .http_status_as_error(false)
        .max_redirects(redirects)
        .max_redirects_will_error(false)
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_global(Some(Duration::from_secs(20 * 60)))
        .user_agent("Evoker")
        .build()
        .into()
}

/// The newest version there is.
fn newest(from: &str) -> Result<String> {
    let did_not = |why: String| Error::Refused(format!("could not look for a new version: {why}"));
    let answer = agent(from, 0)
        .get(format!("{from}/latest"))
        .call()
        .map_err(|error| did_not(error.to_string()))?;
    // It leads to the page of that version.
    answer
        .headers()
        .get("location")
        .and_then(|to| to.to_str().ok()?.rsplit_once("/tag/v"))
        .map(|(_, version)| version.to_owned())
        .filter(|version| numbers(version).is_some())
        .ok_or_else(|| did_not(format!("it answered {}", answer.status())))
}

/// Looks once an hour, unless the person does not want that.
pub fn look_if_due(host: &Host) -> Result<()> {
    let now = jiff::Timestamp::now().as_second();
    {
        let mut store = host.api.store();
        let last = store.setting("update.looked")?;
        let last = last.and_then(|at| at.parse::<i64>().ok()).unwrap_or(0);
        if store.number("update.look")? == Some(0) || now - last < EVERY {
            return Ok(());
        }
        // Also when it fails, so that no computer without internet asks each minute.
        store.keep("update.looked", &now.to_string())?;
    }
    look(host)
}

/// Looks now. The person is asked once about each version.
pub fn look(host: &Host) -> Result<()> {
    let from = releases();
    let version = newest(&from)?;
    let mut store = host.api.store();
    store.keep("update.newest", &version)?;
    if !is_newer(&version, HERE) || store.setting("update.asked")?.as_deref() == Some(&version) {
        return Ok(());
    }
    let news = format!("[What is new]({NEWS}#v{version})");
    let (text, choices) = if place().is_some() {
        (
            format!(
                "**Evoker {version}** is out, and you have {HERE}. Get it? Evoker makes a backup and starts \
                 again by itself. Work that runs goes on after that.\n\n{news}"
            ),
            ["Yes", "Not now"].as_slice(),
        )
    } else {
        (
            format!(
                "**Evoker {version}** is out, and you have {HERE}. This one is looked after by something else \
                 on its computer, so Evoker cannot get it by itself: update it the way you got it.\n\n{news}"
            ),
            ["I will do that myself"].as_slice(),
        )
    };
    store.ask_about_update(&version, &text, choices)
}

/// The version there is to get, if it is newer than this one.
pub fn waiting(store: &Store) -> Result<Option<String>> {
    let found = store.setting("update.newest")?;
    Ok(found.filter(|version| is_newer(version, HERE)))
}

/// Gets a version and puts it in the place of this one. Evoker then begins again.
pub fn get(host: &Host, by: &Caller, version: &str) -> Result<()> {
    person(by)?;
    if !is_newer(version, HERE) {
        return refused(format!("{version} is not newer than {HERE}"));
    }
    let Some(place) = place() else {
        return refused(
            "something else on this computer looks after this Evoker: update it the way you got it",
        );
    };
    let Ok(_one) = host.updating.try_lock() else {
        return refused("it is being updated already");
    };
    let new = download(&releases(), version)?;
    try_out(&new.path().join("evoker"), version, &host.data)?;
    put(new.path(), place)?;
    eprintln!("evoker: {version} is in the place of {HERE}");
    Ok(())
}

fn download(from: &str, version: &str) -> Result<tempfile::TempDir> {
    let system = if crate::sandbox::ON_MAC {
        "macos"
    } else {
        "linux"
    };
    let file = format!("evoker-{system}-{}.tar.gz", std::env::consts::ARCH);
    let agent = agent(from, 5);
    let bring = |name: &str| -> Result<Vec<u8>> {
        let failed =
            |why: String| Error::Refused(format!("{name} of {version} did not come: {why}"));
        let mut answer = agent
            .get(format!("{from}/download/v{version}/{name}"))
            .call()
            .map_err(|error| failed(error.to_string()))?;
        if answer.status() != 200 {
            return Err(failed(format!("it answered {}", answer.status())));
        }
        let mut all = Vec::new();
        let read = answer
            .body_mut()
            .as_reader()
            .take(MOST)
            .read_to_end(&mut all);
        read.map_err(|error| failed(error.to_string()))?;
        Ok(all)
    };
    let sums = bring("SHA256SUMS")?;
    let packed = bring(&file)?;
    if !is_whole(&String::from_utf8_lossy(&sums), &file, &packed) {
        return refused("what came is not what was released");
    }
    unpack(&packed)
}

fn is_whole(sums: &str, file: &str, content: &[u8]) -> bool {
    use std::fmt::Write;
    let digest = ring::digest::digest(&ring::digest::SHA256, content);
    let mut have = String::new();
    for byte in digest.as_ref() {
        let _ = write!(have, "{byte:02x}");
    }
    sums.lines()
        .filter_map(|line| line.split_once(char::is_whitespace))
        .any(|(sum, name)| name.trim_start_matches([' ', '*']) == file && sum == have)
}

/// Only what belongs in it, by name.
fn unpack(packed: &[u8]) -> Result<tempfile::TempDir> {
    let folder = tempfile::tempdir()?;
    let mut there = 0;
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(packed));
    for entry in archive.entries()? {
        let mut entry = entry?;
        let path = entry.path()?.into_owned();
        let Some(name) = BESIDE
            .into_iter()
            .chain(["evoker"])
            .find(|name| path == Path::new("evoker").join(name))
        else {
            continue;
        };
        if !entry.header().entry_type().is_file() {
            return refused("what came is not what was released");
        }
        std::io::copy(
            &mut entry,
            &mut std::fs::File::create(folder.path().join(name))?,
        )?;
        there += 1;
    }
    if there != BESIDE.len() + 1 {
        return refused("something is missing in what came");
    }
    let mode = std::fs::Permissions::from_mode(0o755);
    std::fs::set_permissions(folder.path().join("evoker"), mode)?;
    Ok(folder)
}

/// Whether the new one runs here, is what it should be, and reads a copy of what is kept.
fn try_out(program: &Path, version: &str, data: &Path) -> Result<()> {
    let failed = |why: &str| {
        Error::Refused(format!(
            "{version} does not work here, so nothing was changed: {why}"
        ))
    };
    let said = run(Command::new(program).arg("--version")).map_err(|why| failed(&why))?;
    if said.trim() != format!("evoker {version}") {
        return Err(failed(&format!("it says it is {}", said.trim())));
    }
    let copy = crate::private::tempdir_in(data)?;
    crate::backup::copy_database(data, copy.path())?;
    run(Command::new(program)
        .env_remove("EVOKER_DATA")
        .arg("--data")
        .arg(copy.path())
        .args(["query", "{ __typename }"]))
    .map(drop)
    .map_err(|why| failed(&why))
}

fn run(command: &mut Command) -> std::result::Result<String, String> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let until = Instant::now() + TRY_TIME;
    while child
        .try_wait()
        .map_err(|error| error.to_string())?
        .is_none()
    {
        if Instant::now() > until {
            let _ = child.kill();
            let _ = child.wait();
            return Err("it does not end".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let done = child
        .wait_with_output()
        .map_err(|error| error.to_string())?;
    if done.status.success() {
        return Ok(String::from_utf8_lossy(&done.stdout).into_owned());
    }
    let why = String::from_utf8_lossy(&done.stderr);
    Err(why.lines().last().unwrap_or("it failed").to_owned())
}

/// Each file is moved into place, so that there is never half of one. The program comes last, and the one
/// from before stays beside it as `evoker.before`.
fn put(new: &Path, Place { program, share }: &Place) -> Result<()> {
    crate::private::create_dir_all(share)?;
    lay(program, &share.join("evoker.before"), 0o755)?;
    for name in BESIDE {
        lay(&new.join(name), &share.join(name), 0o644)?;
    }
    lay(&new.join("evoker"), program, 0o755)
}

fn lay(from: &Path, to: &Path, mode: u32) -> Result<()> {
    let into = to.parent().unwrap_or(Path::new("."));
    let mut file = tempfile::NamedTempFile::new_in(into)?;
    std::io::copy(&mut std::fs::File::open(from)?, &mut file)?;
    file.as_file()
        .set_permissions(std::fs::Permissions::from_mode(mode))?;
    file.as_file().sync_all()?;
    file.persist(to).map_err(|error| error.error)?;
    Ok(())
}

/// Lets the answer reach the person first.
pub fn begin_again(host: &Arc<Host>) {
    let host = host.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(1));
        host.again.notify_one();
    });
}

/// Becomes the new program, as it was called. Whatever watches over this one sees no end of it.
pub fn become_new() -> Result<()> {
    let Some(place) = place() else {
        return refused("there is no new one");
    };
    Err(Error::Io(
        Command::new(&place.program)
            .args(std::env::args_os().skip(1))
            .exec(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_is_three_numbers() {
        assert!(is_newer("0.1.10", "0.1.9") && is_newer("1.0.0", "0.9.9"));
        assert!(!is_newer("0.1.2", "0.1.2") && !is_newer("0.1.1", "0.1.2"));
        for odd in [
            "0.2",
            "v0.2.0",
            "0.2.0-rc1",
            "0.2.0/../x",
            "",
            "+1.0.0",
            "9999999999.0.0",
        ] {
            assert!(!is_newer(odd, "0.1.0"), "{odd}");
        }
    }

    #[test]
    fn only_what_was_released_is_taken() {
        let sum = "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae";
        assert!(is_whole(
            &format!("0 a\n{sum}  b.tar.gz\n"),
            "b.tar.gz",
            b"foo"
        ));
        assert!(!is_whole(&format!("{sum}  a.tar.gz\n"), "b.tar.gz", b"foo"));
        assert!(!is_whole(&format!("{sum}  b.tar.gz\n"), "b.tar.gz", b"fob"));
        assert!(!is_whole("", "b.tar.gz", b"foo"));
    }

    #[test]
    fn it_knows_where_a_newer_one_goes() {
        let folder = tempfile::tempdir().unwrap();
        let (bin, share) = (
            folder.path().join("bin"),
            folder.path().join("share/evoker"),
        );
        std::fs::create_dir_all(&share).unwrap();
        std::fs::create_dir_all(&bin).unwrap();
        let shares = |program: &str| place_of(&bin.join(program)).map(|place| place.share);
        let beside = bin.join("share/evoker");
        assert_eq!(shares("evoker"), Some(beside.clone()));
        for one in BESIDE {
            std::fs::write(share.join(one), "x").unwrap();
        }
        assert_eq!(shares("evoker"), Some(share));
        // Whatever somebody called theirs, it keeps that name.
        assert_eq!(shares("evoker-mine"), Some(beside));

        let built = folder.path().join("target/release");
        std::fs::create_dir_all(built.join("deps")).unwrap();
        assert_eq!(place_of(&built.join("evoker")), None);
        assert_eq!(place_of(Path::new("/nix/store/x/bin/evoker")), None);
        assert_eq!(place_of(&folder.path().join("gone/evoker")), None);
    }

    #[test]
    fn a_package_with_something_missing_is_refused() {
        let mut archive = tar::Builder::new(flate2::write::GzEncoder::new(
            Vec::new(),
            flate2::Compression::fast(),
        ));
        for name in ["evoker/evoker", "evoker/LICENSE", "evoker/other"] {
            let mut header = tar::Header::new_gnu();
            header.set_size(1);
            header.set_mode(0o644);
            header.set_cksum();
            archive.append_data(&mut header, name, &b"x"[..]).unwrap();
        }
        let packed = archive.into_inner().unwrap().finish().unwrap();
        assert!(unpack(&packed).is_err());
    }
}
