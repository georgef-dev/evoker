//! The sandbox on a Mac, which has no namespaces: Apple's own, by rules on what a program may do. It
//! starts from nothing being allowed. Programs see the paths of this computer, not places of their own, so
//! what they are told about [`FILES`] and [`evoker`] is put right here.
//!
//! What it does not do, and bubblewrap does: hide that a file exists, and end what an agent left running
//! when Evoker itself is killed.

use std::ffi::OsString;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use super::{ENVIRONMENT, FILES, SOCKET, Sandbox, evoker, found};
use crate::error::{Result, refused};

const PROGRAM: &str = "/usr/bin/sandbox-exec";
/// What of the computer programs need. None of it is a person's.
const SYSTEM: [&str; 13] = [
    "/bin",
    "/sbin",
    "/usr",
    "/System",
    "/Library",
    "/opt/homebrew",
    "/opt/local",
    "/nix",
    "/private/etc",
    "/private/var/db/dyld",
    "/private/var/db/timezone",
    "/private/var/select",
    "/private/var/run/resolv.conf",
];

/// What every program may. After the ones Chromium and Codex use, without what leads to the keychain,
/// the clipboard, or other programs.
const BASE: &str = r#"(version 1)
(deny default)
(allow process-exec)
(allow process-fork)
(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))
(allow sysctl-read)
(allow sysctl-write (sysctl-name "kern.grade_cputype"))
(allow ipc-posix-sem)
(allow pseudo-tty)
(allow mach-lookup
  (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.system.opendirectoryd.membership")
  (global-name "com.apple.bsd.dirhelper"))
(allow file-read-metadata)
(allow file-read* (literal "/"))
(allow file-read* file-write* file-ioctl
  (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/ptmx")
  (regex #"^/dev/ttys[0-9]+") (subpath "/dev/fd"))
(allow file-read* (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/dtracehelper"))
"#;

const NETWORK: &str = r#"(allow network-outbound (remote ip "*:*"))
(allow network-inbound (local ip "*:*"))
(allow network-bind (local ip "*:*"))
(allow network-outbound (literal "/private/var/run/mDNSResponder"))
(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))
(allow mach-lookup
  (global-name "com.apple.networkd")
  (global-name "com.apple.trustd.agent")
  (global-name "com.apple.SystemConfiguration.DNSConfiguration")
  (global-name "com.apple.SystemConfiguration.configd"))
"#;

/// For a program that listens for itself: only this computer reaches it, and it reaches nobody.
const LISTENS: &str = r#"(allow network-bind (local ip "localhost:*"))
(allow network-inbound (local ip "localhost:*"))
"#;

/// What one program may reach beyond the system.
#[derive(Default)]
pub struct Reach {
    pub reads: Vec<PathBuf>,
    /// Folders it may change things in, though not the folder itself: else it could put a link there.
    pub writes: Vec<PathBuf>,
    pub socket: Option<PathBuf>,
    pub network: bool,
    /// Without the network, whether it may still listen on this computer.
    pub listens: bool,
}

/// As a rule has a path: in quotes, and as the system itself calls it.
fn path(path: &Path) -> String {
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let path = path.to_string_lossy();
    format!("\"{}\"", path.replace('\\', "\\\\").replace('"', "\\\""))
}

pub fn profile(reach: &Reach) -> String {
    let mut rules = BASE.to_owned();
    if reach.network {
        rules.push_str(NETWORK);
    } else if reach.listens {
        rules.push_str(LISTENS);
    }
    let mut allow = |line: String| {
        rules.push_str(&line);
        rules.push('\n');
    };
    for folder in SYSTEM.iter().map(|one| format!("\"{one}\"")) {
        allow(format!("(allow file-read* (subpath {folder}))"));
    }
    for one in reach.reads.iter().map(|one| path(one)) {
        allow(format!("(allow file-read* (subpath {one}))"));
    }
    for one in reach.writes.iter().map(|one| path(one)) {
        allow(format!("(allow file-read* file-write* (subpath {one}))"));
        allow(format!("(deny file-write* (literal {one}))"));
    }
    if let Some(socket) = &reach.socket {
        // It is there only once Evoker listens, so its folder says where it really is.
        let at = socket
            .parent()
            .and_then(|folder| folder.canonicalize().ok())
            .map_or_else(|| socket.clone(), |folder| folder.join("sock"));
        allow(format!("(allow network-outbound (literal {}))", path(&at)));
    }
    rules
}

fn in_system(path: &Path) -> bool {
    SYSTEM.iter().any(|system| path.starts_with(system))
}

/// Runs a command by these rules, with this environment and no other.
pub fn command(reach: &Reach, environment: &[(OsString, OsString)]) -> Command {
    let mut command = Command::new("/usr/bin/env");
    command.arg("-i");
    for (name, value) in environment {
        let mut one = name.clone();
        one.push("=");
        one.push(value);
        command.arg(one);
    }
    command.args([PROGRAM, "-p", &profile(reach)]);
    // So that all it starts can be ended with it.
    command.process_group(0);
    command
}

/// Whether the rules hold here: a file that is given can be read, and one beside it cannot.
pub fn works() -> bool {
    let holds = || -> std::io::Result<bool> {
        let folder = tempfile::tempdir()?;
        let (open, closed) = (folder.path().join("open"), folder.path().join("closed"));
        for one in [&open, &closed] {
            std::fs::create_dir(one)?;
            std::fs::write(one.join("file"), "x")?;
        }
        let reach = Reach {
            reads: vec![open.clone()],
            ..Reach::default()
        };
        let runs = |program: &[&str], file: &Path| {
            Ok::<_, std::io::Error>(
                command(&reach, &[])
                    .args(program)
                    .arg(file)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()?
                    .success(),
            )
        };
        let read = ["/bin/cat"];
        let write = ["/usr/bin/touch"];
        Ok(runs(&read, &open.join("file"))?
            && !runs(&read, &closed.join("file"))?
            && !runs(&write, &open.join("new"))?
            && !runs(&write, &closed.join("new"))?)
    };
    static WORKS: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *WORKS.get_or_init(|| holds().unwrap_or(false))
}

/// What of a program that lies elsewhere, such as in the person's home, must be readable: itself, or all
/// that npm put beside it.
fn shown(real: &Path) -> Option<PathBuf> {
    if in_system(real) {
        return None;
    }
    let packages = real
        .ancestors()
        .filter(|folder| folder.ends_with("node_modules"))
        .last();
    Some(packages.unwrap_or(real).to_path_buf())
}

impl Sandbox {
    /// As [`Sandbox::wrap`], once the folders are there.
    pub(super) fn wrap_on_mac(&self, asked: &Command) -> Result<Command> {
        let home = self.state.join("home");
        let bin = self.ours.join("bin");
        // Made anew each time. An agent changes its home, and nothing here follows what it left.
        for folder in [&home, &bin] {
            if folder.exists() {
                std::fs::remove_dir_all(folder)?;
            }
            crate::private::create_dir_all(folder)?;
        }
        let temporary = self.state.join("tmp");
        let cache = self.state.join("cache");
        let mut reach = Reach {
            reads: vec![self.ours.clone(), self.program.clone()],
            writes: vec![home.clone(), temporary.clone(), cache.clone()],
            socket: Some(self.ours.join("sock")),
            network: self.is_open(),
            listens: false,
        };
        if let Some(runs) = &self.runs {
            let at = home.join(runs.connector.runtime.login().0);
            if let Some(folder) = at.parent() {
                crate::private::create_dir_all(folder)?;
            }
            std::os::unix::fs::symlink(std::path::absolute(self.runtime_dir())?, at)?;
            reach.writes.push(self.runtime_dir());
        }
        if self.is_open() {
            reach.writes.push(self.workspace.clone());
        } else {
            reach.reads.push(self.workspace.clone());
        }
        reach.reads.extend(self.repository.clone());
        let program = asked.get_program().to_string_lossy().into_owned();
        std::os::unix::fs::symlink(std::path::absolute(&self.program)?, bin.join("evoker"))?;
        for name in std::iter::once(program.as_str()).chain(self.beside().iter().copied()) {
            let to = bin.join(name);
            if name.contains('/') || to.exists() {
                continue;
            }
            if let Some(real) = found(name).and_then(|at| at.canonicalize().ok()) {
                reach.reads.extend(shown(&real));
                std::os::unix::fs::symlink(real, to)?;
            }
        }
        let absolute = |path: &Path| std::path::absolute(path).map(PathBuf::into_os_string);
        let programs = std::env::var_os("PATH").unwrap_or_default();
        let programs = std::iter::once(std::path::absolute(&bin)?)
            .chain(std::env::split_paths(&programs).filter(|folder| in_system(folder)));
        let mut environment: Vec<(OsString, OsString)> = ENVIRONMENT
            .into_iter()
            .filter_map(|name| Some((name.into(), std::env::var_os(name)?)))
            .collect();
        let mut set = |name: &str, value: OsString| environment.push((name.into(), value));
        set(
            "PATH",
            std::env::join_paths(programs).unwrap_or_else(|_| bin.clone().into()),
        );
        set("HOME", absolute(&home)?);
        set("USER", "agent".into());
        set("TMPDIR", absolute(&temporary)?);
        set("CLAUDE_CODE_TMPDIR", absolute(&temporary)?);
        set("XDG_CACHE_HOME", absolute(&cache)?);
        set("CARGO_HOME", absolute(&cache.join("cargo"))?);
        set("npm_config_cache", absolute(&cache.join("npm"))?);
        set("GIT_CONFIG_GLOBAL", absolute(&self.ours.join("gitconfig"))?);
        set(SOCKET, absolute(&self.ours.join("sock"))?);
        for (name, value) in asked.get_envs() {
            if let Some(value) = value {
                environment.push((name.into(), value.into()));
            }
        }
        let mut wrapped = command(&reach, &environment);
        wrapped.current_dir(&self.workspace);
        if let Some((name, _)) = self.runs.as_ref().and_then(|runs| runs.connector.secret()) {
            let key = std::path::absolute(self.ours.join("key"))?;
            let give = format!(
                "export {name}=\"$(cat '{}')\"; exec \"$0\" \"$@\"",
                key.to_string_lossy().replace('\'', "'\\''")
            );
            wrapped.args(["/bin/sh", "-c", &give]);
        }
        wrapped.arg(program);
        for arg in asked.get_args() {
            wrapped.arg(self.put_right(&arg.to_string_lossy())?);
        }
        Ok(wrapped)
    }

    /// The places the sandbox of Linux has, as they are here.
    pub(super) fn put_right(&self, text: &str) -> Result<String> {
        let files = std::path::absolute(self.ours.join("files"))?;
        let program = std::path::absolute(&self.program)?;
        Ok(text
            .replace(FILES, &files.to_string_lossy())
            .replace(&evoker(), &program.to_string_lossy()))
    }
}

pub fn check_available() -> Result<()> {
    if works() {
        return Ok(());
    }
    refused("agents run only in a sandbox, and the one of this Mac did not do what it must")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_profile_starts_from_nothing_and_opens_what_is_given() {
        let folder = tempfile::tempdir().unwrap();
        let real = folder.path().canonicalize().unwrap();
        let odd = real.join("a \"b\" (c)");
        std::fs::create_dir(&odd).unwrap();
        let reach = Reach {
            reads: vec!["/Users/ann/.local/bin/claude".into()],
            writes: vec![odd],
            socket: Some(folder.path().join("sock")),
            network: false,
            listens: true,
        };
        let rules = profile(&reach);
        assert!(rules.starts_with("(version 1)\n(deny default)\n"));
        assert!(rules.contains("(allow file-read* (subpath \"/Users/ann/.local/bin/claude\"))"));
        let odd = format!("\"{}/a \\\"b\\\" (c)\"", real.display());
        assert!(rules.contains(&format!(
            "(allow file-read* file-write* (subpath {odd}))\n(deny file-write* (literal {odd}))"
        )));
        assert!(rules.contains(&format!("(literal \"{}/sock\")", real.display())));
        assert!(
            !rules.contains("remote ip") && !rules.contains("*:*") && !rules.contains("\"/Users\"")
        );
        assert!(
            !rules.contains("SecurityServer"),
            "it leads to the keychain"
        );
        // Quotes and brackets close again.
        let depth = rules
            .replace("\\\"", "")
            .split('"')
            .step_by(2)
            .fold(0i32, |depth, text| {
                depth + text.matches('(').count() as i32 - text.matches(')').count() as i32
            });
        assert_eq!(depth, 0);
        let more = profile(&Reach {
            network: true,
            ..Reach::default()
        });
        assert!(more.contains("(remote ip \"*:*\")"));
    }
}
