//! The repositories. Each is bare and Evoker's own. An agent works in a clone, and what it submits
//! comes back as a bundle, so Evoker never runs git in a folder an agent can write to.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;

use crate::error::{Result, refused};

pub const MAIN: &str = "main";
/// The newest version elsewhere, as it was last seen.
pub const THERE: &str = "refs/there/main";

pub fn path(data: &Path, id: i64) -> PathBuf {
    data.join("repositories").join(format!("{id}.git"))
}

fn git(dir: &Path, args: &[&str]) -> Result<String> {
    Ok(String::from_utf8_lossy(&run(dir, args)?).trim().to_owned())
}

/// The newest version, as a zip.
pub fn zip(data: &Path, id: i64) -> Result<Vec<u8>> {
    let path = path(data, id);
    if !path.exists() {
        return Err(crate::error::Error::Missing(format!("Repository {id}")));
    }
    run(&path, &["archive", "--format=zip", MAIN])
}

fn run(dir: &Path, args: &[&str]) -> Result<Vec<u8>> {
    run_as(dir, args, None)
}

/// Runs git, signed in with a token where that is needed. It is in no argument, which others on the
/// computer could read.
fn run_as(dir: &Path, args: &[&str], login: Option<&str>) -> Result<Vec<u8>> {
    let mut command = Command::new("git");
    if let Some(token) = login {
        let basic = STANDARD.encode(format!("x-access-token:{token}"));
        command
            .env("GIT_CONFIG_COUNT", "1")
            .env("GIT_CONFIG_KEY_0", "http.https://github.com/.extraHeader")
            .env(
                "GIT_CONFIG_VALUE_0",
                format!("Authorization: Basic {basic}"),
            );
    }
    let output = command
        .arg("-C")
        .arg(dir)
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "transfer.fsckObjects=true",
            // Backups link objects, and rely on none being taken away.
            "-c",
            "gc.auto=0",
            "-c",
            "maintenance.auto=false",
            // Nothing but these ways, wherever a server leads it.
            "-c",
            "protocol.allow=never",
            "-c",
            "protocol.https.allow=always",
            "-c",
            "protocol.file.allow=always",
        ])
        .args([
            "-c",
            "user.name=Evoker",
            "-c",
            "user.email=evoker@localhost",
        ])
        .args(args)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .output()?;
    if !output.status.success() {
        return refused(format!(
            "git: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(output.stdout)
}

/// Makes an empty repository, with a first commit to branch from.
pub fn create(data: &Path, id: i64) -> Result<()> {
    let path = path(data, id);
    crate::private::create_dir_all(&path)?;
    git(&path, &["init", "-q", "--bare", "-b", MAIN])?;
    let tree = git(&path, &["hash-object", "-t", "tree", "-w", "/dev/null"])?;
    let first = git(&path, &["commit-tree", &tree, "-m", "Begin"])?;
    git(
        &path,
        &["update-ref", &format!("refs/heads/{MAIN}"), &first],
    )?;
    Ok(())
}

/// Gives a repository from elsewhere the settings of one Evoker made, and no hooks.
pub fn plain_settings(path: &Path) -> Result<()> {
    let _ = std::fs::remove_dir_all(path.join("hooks"));
    let settings = "[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = true\n";
    Ok(crate::private::write(&path.join("config"), settings)?)
}

/// Makes it, if it was only named so far.
pub fn ensure(data: &Path, id: i64) -> Result<()> {
    if path(data, id).join("HEAD").exists() {
        Ok(())
    } else {
        create(data, id)
    }
}

/// Makes what is in a folder the newest version, if it differs.
pub fn put(data: &Path, id: i64, folder: &Path, about: &str) -> Result<()> {
    let path = path(data, id);
    let folder = folder.canonicalize()?;
    let (git_dir, tree) = (path.to_string_lossy(), folder.to_string_lossy());
    let in_it = ["--git-dir", &git_dir, "--work-tree", &tree];
    // What was staged for another version is not in this one.
    let _ = std::fs::remove_file(path.join("index"));
    git(&folder, &[&in_it[..], &["add", "-A"]].concat())?;
    let made = git(&path, &["write-tree"])?;
    let _ = std::fs::remove_file(path.join("index"));
    let old = newest(data, id)?;
    if made == git(&path, &["rev-parse", &format!("{old}^{{tree}}")])? {
        return Ok(());
    }
    let new = git(&path, &["commit-tree", &made, "-p", &old, "-m", about])?;
    git(
        &path,
        &["update-ref", &format!("refs/heads/{MAIN}"), &new, &old],
    )?;
    Ok(())
}

pub fn newest(data: &Path, id: i64) -> Result<String> {
    git(&path(data, id), &["rev-parse", MAIN])
}

pub fn read(data: &Path, id: i64, commit: &str, file: &str) -> Result<String> {
    git(&path(data, id), &["show", &format!("{commit}:{file}")])
}

/// Puts the files of a version in a new folder.
/// The files right in a folder of a version.
pub fn list(data: &Path, id: i64, commit: &str, folder: &str) -> Result<Vec<String>> {
    let tree = format!("{commit}:{folder}");
    let path = path(data, id);
    if git(&path, &["rev-parse", "-q", "--verify", &tree]).is_err() {
        return Ok(Vec::new());
    }
    let names = git(&path, &["ls-tree", "--name-only", &tree])?;
    Ok(names.lines().map(str::to_owned).collect())
}

pub fn unpack(data: &Path, id: i64, commit: &str, to: &Path) -> Result<()> {
    write_out(&path(data, id), commit, to)
}

/// Gets only the newest version of a folder from elsewhere, by way of a place for git's own things.
pub fn get(from: &crate::get::From, login: Option<&str>, by: &Path, to: &Path) -> Result<()> {
    let branch = match &from.branch {
        Some(branch) => branch.clone(),
        None => branch_there(&from.url, login)?,
    };
    crate::private::create_dir_all(by)?;
    git(by, &["init", "-q", "--bare", "-b", MAIN])?;
    let what = format!("+refs/heads/{branch}:{THERE}");
    let how = [
        "-c",
        "fetch.fsckObjects=false",
        "fetch",
        "-q",
        "--no-tags",
        "--depth",
        "1",
        "--",
    ];
    run_as(by, &[&how[..], &[&from.url, &what]].concat(), login)?;
    let tree = format!("{THERE}:{}", from.folder);
    let Ok(tree) = git(by, &["rev-parse", "--verify", "-q", &tree]) else {
        return refused(format!("there is no folder {} there", from.folder));
    };
    write_out(by, &tree, to)
}

fn write_out(from: &Path, commit: &str, to: &Path) -> Result<()> {
    crate::private::create_dir_all(to)?;
    let to = std::path::absolute(to)?;
    let index = tempfile::tempdir()?;
    let work_tree = format!("--work-tree={}", to.display());
    let output = Command::new("git")
        .arg("-C")
        .arg(from)
        .arg("--git-dir=.")
        .args([
            &work_tree,
            "-c",
            "core.hooksPath=/dev/null",
            "checkout",
            "-q",
            "-f",
            commit,
            "--",
            ".",
        ])
        .env("GIT_INDEX_FILE", index.path().join("index"))
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()?;
    if !output.status.success() {
        return refused(format!(
            "git: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(())
}

/// Makes a folder that something else writes to hold the files of a version. What is not in any version, such as
/// data, stays. Git keeps what it knows of the folder outside of it, in `index`.
pub fn lay_out(data: &Path, id: i64, commit: &str, folder: &Path, index: &Path) -> Result<()> {
    crate::private::create_dir_all(folder)?;
    let folder = std::path::absolute(folder)?;
    let output = Command::new("git")
        .arg("-C")
        .arg(path(data, id))
        .arg("--git-dir=.")
        .arg(format!("--work-tree={}", folder.display()))
        .args(["-c", "core.hooksPath=/dev/null"])
        .args(["read-tree", "--reset", "-u", commit])
        .env("GIT_INDEX_FILE", std::path::absolute(index)?)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .stdin(Stdio::null())
        .output()?;
    if !output.status.success() {
        return refused(format!(
            "git: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(())
}

/// A copy to work in, of the newest version or of a line of work that is not in yet.
pub fn clone(data: &Path, id: i64, line: Option<&str>, to: &Path) -> Result<()> {
    ensure(data, id)?;
    let line = line.unwrap_or(MAIN);
    if !has_line(data, id, line) {
        let main = newest(data, id)?;
        git(
            &path(data, id),
            &["update-ref", &format!("refs/heads/{line}"), &main],
        )?;
    }
    let from = path(data, id);
    let to = to.to_string_lossy();
    git(
        data,
        &[
            "clone",
            "-q",
            "--shared",
            "--branch",
            line,
            &from.to_string_lossy(),
            &to,
        ],
    )?;
    // What it hands in goes on from there. Nobody else was in this folder yet.
    git(
        Path::new(to.as_ref()),
        &["remote", "set-head", "origin", line],
    )?;
    Ok(())
}

/// Takes in what an agent submits, if it goes on from the newest version of its line.
pub fn submit(data: &Path, id: i64, line: Option<&str>, bundle: &[u8]) -> Result<String> {
    let line = line.unwrap_or(MAIN);
    let path = path(data, id);
    let mut file = tempfile::NamedTempFile::new()?;
    std::io::Write::write_all(&mut file, bundle)?;
    let from = file.path().to_string_lossy();
    let new = format!("refs/submitted/{:x}", rand());
    git(
        &path,
        &["fetch", "-q", "--no-tags", &from, &format!("HEAD:{new}")],
    )?;
    let main = format!("refs/heads/{line}");
    let old = git(&path, &["rev-parse", &main])?;
    let commit = git(&path, &["rev-parse", &format!("{new}^{{commit}}")])?;
    let follows = git(&path, &["merge-base", "--is-ancestor", &old, &commit]).is_ok();
    // Only if nobody else was faster.
    let moved = follows && git(&path, &["update-ref", &main, &commit, &old]).is_ok();
    git(&path, &["update-ref", "-d", &new])?;
    if !moved {
        return refused(format!(
            "{line} has moved on: run `git fetch && git rebase origin/{line}`, check your work \
             again, and submit again"
        ));
    }
    Ok(commit)
}

/// When a version was made, in seconds.
pub fn made(data: &Path, id: i64, commit: &str) -> Result<i64> {
    git(&path(data, id), &["log", "-1", "--format=%ct", commit])?
        .parse()
        .map_err(|_| crate::error::Error::Refused("git says no time".into()))
}

pub fn tip(data: &Path, id: i64, name: &str) -> Option<String> {
    let name = format!("{name}^{{commit}}");
    git(&path(data, id), &["rev-parse", "-q", "--verify", &name]).ok()
}

pub fn has_line(data: &Path, id: i64, line: &str) -> bool {
    tip(data, id, &format!("refs/heads/{line}")).is_some()
}

/// Whether all of one line is in another.
pub fn is_in(data: &Path, id: i64, line: &str, other: &str) -> Result<bool> {
    let more = format!("{other}..{line}");
    Ok(git(&path(data, id), &["rev-list", "--count", &more])? == "0")
}

/// How much a line changes in the newest version: files, and lines added and removed.
pub fn touches(data: &Path, id: i64, line: &str) -> Result<(i64, i64, i64)> {
    let since = format!("{MAIN}...{line}");
    let said = git(&path(data, id), &["diff", "--numstat", &since])?;
    let mut all = (0, 0, 0);
    for file in said.lines() {
        // A picture has no lines, and says so with a dash.
        let mut lines = file.split('\t').map(|part| part.parse().unwrap_or(0));
        all.0 += 1;
        all.1 += lines.next().unwrap_or(0);
        all.2 += lines.next().unwrap_or(0);
    }
    Ok(all)
}

pub fn drop_line(data: &Path, id: i64, line: &str) -> Result<()> {
    git(
        &path(data, id),
        &["update-ref", "-d", &format!("refs/heads/{line}")],
    )?;
    Ok(())
}

pub fn move_main(data: &Path, id: i64, to: &str) -> Result<()> {
    git(
        &path(data, id),
        &["update-ref", &format!("refs/heads/{MAIN}"), to],
    )?;
    Ok(())
}

pub enum Merged {
    /// The version that has both.
    As(String),
    /// The files both changed in the same places.
    Not(String),
}

/// Puts two lines together, without changing either.
pub fn merge(data: &Path, id: i64, one: &str, other: &str, about: &str) -> Result<Merged> {
    let path = path(data, id);
    let git = |args: &[&str]| git(&path, args);
    let commit = |name: &str| git(&["rev-parse", &format!("{name}^{{commit}}")]);
    let (one, other) = (commit(one)?, commit(other)?);
    if git(&["merge-base", "--is-ancestor", &one, &other]).is_ok() {
        return Ok(Merged::As(other));
    }
    if git(&["merge-base", "--is-ancestor", &other, &one]).is_ok() {
        return Ok(Merged::As(one));
    }
    let output = Command::new("git")
        .arg("-C")
        .arg(&path)
        .args(["merge-tree", "--write-tree", "--name-only", "--no-messages"])
        .args([&one, &other])
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()?;
    let said = String::from_utf8_lossy(&output.stdout);
    let mut lines = said.lines();
    let tree = lines.next().unwrap_or_default();
    match output.status.code() {
        Some(0) => Ok(Merged::As(git(&[
            "commit-tree",
            tree,
            "-p",
            &one,
            "-p",
            &other,
            "-m",
            about,
        ])?)),
        Some(1) => Ok(Merged::Not(lines.take(10).collect::<Vec<_>>().join(", "))),
        _ => refused(format!(
            "git: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )),
    }
}

/// Makes the folder of a repository whose content comes from elsewhere.
pub fn begin(data: &Path, id: i64) -> Result<()> {
    let path = path(data, id);
    if !path.join("HEAD").exists() {
        crate::private::create_dir_all(&path)?;
        git(&path, &["init", "-q", "--bare", "-b", MAIN])?;
    }
    Ok(())
}

/// The branch that is the main one elsewhere.
pub fn branch_there(url: &str, login: Option<&str>) -> Result<String> {
    let said = run_as(
        Path::new("/"),
        &["ls-remote", "--symref", "--", url, "HEAD"],
        login,
    )?;
    let said = String::from_utf8_lossy(&said);
    let name = said
        .lines()
        .find_map(|line| line.strip_prefix("ref: refs/heads/")?.split('\t').next());
    Ok(name.unwrap_or(MAIN).to_owned())
}

/// Gets the newest version from elsewhere. None if there is nothing yet.
pub fn fetch(
    data: &Path,
    id: i64,
    url: &str,
    branch: &str,
    login: Option<&str>,
) -> Result<Option<String>> {
    let path = path(data, id);
    let what = format!("+refs/heads/{branch}:{THERE}");
    match run_as(
        &path,
        &[
            // What others wrote long ago may have small faults.
            "-c",
            "fetch.fsckObjects=false",
            "fetch",
            "-q",
            "--no-tags",
            "--",
            url,
            &what,
        ],
        login,
    ) {
        Ok(_) => Ok(tip(data, id, THERE)),
        Err(error) if error.to_string().contains("couldn't find remote ref") => Ok(None),
        Err(error) => Err(error),
    }
}

pub fn push(data: &Path, id: i64, url: &str, what: &str, login: Option<&str>) -> Result<()> {
    match run_as(&path(data, id), &["push", "-q", "--", url, what], login) {
        Ok(_) => Ok(()),
        Err(error) if error.to_string().contains("GH007") => refused(
            "it has commits with your own email address, which you keep private on GitHub, so GitHub does not take \
             them. New work carries the address GitHub has for this. To let these through once, switch off \
             \"Block command line pushes that expose my email\" on https://github.com/settings/emails",
        ),
        Err(error) => Err(error),
    }
}

/// Notes that the newest version is elsewhere as well.
pub fn note_there(data: &Path, id: i64) -> Result<()> {
    git(&path(data, id), &["update-ref", THERE, MAIN])?;
    Ok(())
}

fn rand() -> u128 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    now.as_nanos() << 16 | u128::from(NEXT.fetch_add(1, Ordering::Relaxed) & 0xffff)
}
