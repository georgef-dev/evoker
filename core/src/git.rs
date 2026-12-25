//! The repositories. Each is bare and Evoker's own. An agent works in a clone, and what it submits
//! comes back as a bundle, so Evoker never runs git in a folder an agent can write to.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::error::{Result, refused};

pub const MAIN: &str = "main";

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
    let output = Command::new("git")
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

pub fn newest(data: &Path, id: i64) -> Result<String> {
    git(&path(data, id), &["rev-parse", MAIN])
}

pub fn read(data: &Path, id: i64, commit: &str, file: &str) -> Result<String> {
    git(&path(data, id), &["show", &format!("{commit}:{file}")])
}

/// Puts the files of a version in a new folder.
pub fn unpack(data: &Path, id: i64, commit: &str, to: &Path) -> Result<()> {
    crate::private::create_dir_all(to)?;
    let to = std::path::absolute(to)?;
    let index = tempfile::tempdir()?;
    let work_tree = format!("--work-tree={}", to.display());
    let output = Command::new("git")
        .arg("-C")
        .arg(path(data, id))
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

pub fn clone(data: &Path, id: i64, to: &Path) -> Result<()> {
    ensure(data, id)?;
    let from = path(data, id);
    let to = to.to_string_lossy();
    git(
        data,
        &["clone", "-q", "--shared", &from.to_string_lossy(), &to],
    )?;
    Ok(())
}

/// Takes in what an agent submits, if it goes on from the newest version.
pub fn submit(data: &Path, id: i64, bundle: &[u8]) -> Result<String> {
    let path = path(data, id);
    let mut file = tempfile::NamedTempFile::new()?;
    std::io::Write::write_all(&mut file, bundle)?;
    let from = file.path().to_string_lossy();
    let new = format!("refs/submitted/{:x}", rand());
    git(
        &path,
        &["fetch", "-q", "--no-tags", &from, &format!("HEAD:{new}")],
    )?;
    let main = format!("refs/heads/{MAIN}");
    let old = git(&path, &["rev-parse", &main])?;
    let commit = git(&path, &["rev-parse", &format!("{new}^{{commit}}")])?;
    let follows = git(&path, &["merge-base", "--is-ancestor", &old, &commit]).is_ok();
    // Only if nobody else was faster.
    let moved = follows && git(&path, &["update-ref", &main, &commit, &old]).is_ok();
    git(&path, &["update-ref", "-d", &new])?;
    if !moved {
        return refused(format!(
            "{MAIN} has moved on: run `git fetch && git rebase origin/{MAIN}`, check your work \
             again, and submit again"
        ));
    }
    Ok(commit)
}

fn rand() -> u128 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    now.as_nanos() << 16 | u128::from(NEXT.fetch_add(1, Ordering::Relaxed) & 0xffff)
}
