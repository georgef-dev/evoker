//! What keeps agents inside their boundaries (`docs/core.md`): each runs in a sandbox that holds its
//! own folder and home, and nothing of Evoker's or a person's.
//!
//! It reaches Evoker over a socket only, through its tools ([`crate::tools`]). Nothing outside
//! follows a path the agent controls: folders it writes to are mounted at fixed places, and the few
//! files read back from them are never followed through a link.

use std::ffi::OsString;
use std::io::{Read, Write};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use crate::connector::Connector;
use crate::error::{Result, refused};
use crate::runtime::Runtime;

pub mod mac;

/// Macs have another one.
pub const ON_MAC: bool = cfg!(target_os = "macos");

const HOME: &str = "/home/agent";
/// Where the socket and git's settings are in the sandbox, read-only.
const EVOKER_DIR: &str = "/run/evoker";
/// What a person gave, read-only as well.
pub const FILES: &str = "/run/evoker/files";
const EVOKER_BIN: &str = "/run/evoker-bin";
/// Set in the sandbox only: where Evoker listens.
pub const SOCKET: &str = "EVOKER_SOCKET";
const LOGIN_EVERY: Duration = Duration::from_secs(1);

/// What of the host a session needs to run programs. None of it is Evoker's or a human's.
const SYSTEM: [&str; 13] = [
    "/bin",
    "/etc",
    "/lib",
    "/lib64",
    "/nix",
    "/run/booted-system",
    "/run/current-system",
    "/run/nscd",
    "/run/resolvconf",
    "/run/systemd/resolve",
    "/sbin",
    "/usr",
    "/etc/profiles",
];
/// Kept from the host's environment. Everything else is left out.
const ENVIRONMENT: [&str; 9] = [
    "DISABLE_AUTOUPDATER",
    "LANG",
    "LC_ALL",
    "LOCALE_ARCHIVE",
    "NIX_SSL_CERT_FILE",
    "SSL_CERT_FILE",
    "TERM",
    "TZ",
    "TZDIR",
];

/// What else of its folder on this computer goes with a sign-in.
fn settings(runtime: Runtime) -> &'static [&'static str] {
    match runtime {
        Runtime::Claude => &[],
        Runtime::Codex => &["models_cache.json"],
        // Services the person added to it.
        Runtime::Pi => &["models.json"],
    }
}

/// The program that runs an agent, and what it is given.
pub struct Runs {
    pub connector: Connector,
    /// Put into its folder.
    pub files: Vec<(&'static str, String)>,
}

/// `evoker` as the sandbox has it.
pub fn evoker() -> String {
    format!("{EVOKER_BIN}/evoker")
}

pub fn check_available() -> Result<()> {
    if ON_MAC {
        return mac::check_available();
    }
    let works = Command::new("bwrap")
        .args(["--unshare-all", "--ro-bind", "/", "/", "true"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success());
    if works {
        return Ok(());
    }
    refused(
        "agents run only in a sandbox, and this host has none: put bubblewrap's `bwrap` on \
         Evoker's PATH, and allow user namespaces",
    )
}

/// A program on Evoker's path.
pub fn found(program: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|dir| dir.join(program))
        .find(|path| path.is_file())
}

/// A program that is not in the system's folders, such as one in the person's home, and what the
/// sandbox is shown of it: never the home itself.
#[derive(Debug, PartialEq, Eq)]
struct Brought {
    /// Where it is, and where the sandbox has it.
    shown: (PathBuf, PathBuf),
    /// Its name in [`EVOKER_BIN`] leads here, when it is not shown there itself.
    leads: Option<PathBuf>,
}

fn in_system(path: &Path) -> bool {
    SYSTEM.iter().any(|system| path.starts_with(system))
}

/// How the sandbox gets a program. None when it is there anyway, or nowhere.
fn bring(name: &str, at: Option<PathBuf>) -> Option<Brought> {
    let at = at?;
    let real = at.canonicalize().ok()?;
    if in_system(&at) && in_system(&real) {
        return None;
    }
    let to = Path::new(EVOKER_BIN).join(name);
    // One that npm put there is a script that needs what lies beside it.
    let packages = real
        .ancestors()
        .filter(|folder| folder.ends_with("node_modules"))
        .last()
        .map(Path::to_path_buf);
    Some(match packages {
        Some(packages) => Brought {
            shown: (packages.clone(), packages),
            leads: Some(real),
        },
        None => Brought {
            shown: (real, to),
            leads: None,
        },
    })
}

/// The sandbox of one turn.
pub struct Sandbox {
    /// None is a program without a sign-in: that of an add-on, or an app.
    pub runs: Option<Runs>,
    /// An app that is looked at. Unlike the program of an add-on, it has the network, and writes in its folder.
    pub app: bool,
    /// Evoker's own program, as [`keep_program`] kept it.
    pub program: PathBuf,
    pub workspace: PathBuf,
    /// The address on the agent's commits. None takes the one this computer has.
    pub mail: Option<String>,
    /// The repository the workspace borrows objects from, which the agent only reads.
    pub repository: Option<PathBuf>,
    /// The agent keeps its own things here, from turn to turn.
    pub state: PathBuf,
    /// Evoker writes here, and the agent only reads.
    pub ours: PathBuf,
}

impl Sandbox {
    /// Whether it has the network, and its folder is its own.
    fn is_open(&self) -> bool {
        self.runs.is_some() || self.app
    }

    fn runtime_dir(&self) -> PathBuf {
        self.state.join(match &self.runs {
            // One with a token never finds the sign-in of this computer there.
            Some(Runs { connector, .. }) if !connector.is_computers() => {
                format!("{}-{}", connector.runtime, connector.id)
            }
            Some(Runs { connector, .. }) => connector.runtime.to_string(),
            None => "none".into(),
        })
    }

    /// Makes the folders, and returns `command` as it runs in the sandbox.
    pub fn wrap(&self, command: &Command) -> Result<Command> {
        check_available()?;
        let temporary = self.state.join("tmp");
        if temporary.exists() {
            std::fs::remove_dir_all(&temporary)?;
        }
        for dir in [
            &temporary,
            &self.state.join("cache"),
            &self.runtime_dir(),
            &self.ours,
        ] {
            crate::private::create_dir_all(dir)?;
        }
        crate::private::write(
            &self.ours.join("gitconfig"),
            git_settings(self.mail.as_deref()),
        )?;
        if let Some(runs) = &self.runs {
            let runtime = runs.connector.runtime;
            let host = host_home().join(runtime.login().0);
            for name in settings(runtime) {
                if runs.connector.is_computers()
                    && let Ok(content) = std::fs::read(host.join(name))
                {
                    replace(&self.runtime_dir(), name, &content)?;
                }
            }
            for (name, content) in &runs.files {
                let content = if ON_MAC {
                    self.put_right(content)?
                } else {
                    content.clone()
                };
                replace(&self.runtime_dir(), name, content.as_bytes())?;
            }
            if let Some((_, key)) = runs.connector.secret() {
                crate::private::write(&self.ours.join("key"), key)?;
            }
        }
        if ON_MAC {
            return self.wrap_on_mac(command);
        }
        // Its first process is bubblewrap's own, whose environment the agent can read there. So
        // it starts with none of the host's.
        let mut wrapped = Command::new("env");
        let mut path = OsString::from("PATH=");
        path.push(std::env::var_os("PATH").unwrap_or_default());
        wrapped.arg("-i").arg(path).arg("bwrap");
        wrapped.args([
            "--unshare-user",
            "--unshare-pid",
            "--unshare-ipc",
            "--unshare-uts",
            "--unshare-cgroup-try",
            "--die-with-parent",
            "--new-session",
            "--clearenv",
        ]);
        if !self.is_open() {
            wrapped.arg("--unshare-net");
        }
        for path in SYSTEM {
            wrapped.args(["--ro-bind-try", path, path]);
        }
        wrapped.args(["--proc", "/proc", "--dev", "/dev"]);
        let mut mount = |how: &str, from: &Path, to: &Path| {
            wrapped.arg(how).arg(from).arg(to);
        };
        let home = Path::new(HOME);
        mount("--bind", &temporary, Path::new("/tmp"));
        mount("--bind", &self.state.join("cache"), &home.join(".cache"));
        if let Some(runs) = &self.runs {
            mount(
                "--bind",
                &self.runtime_dir(),
                &home.join(runs.connector.runtime.login().0),
            );
        }
        if let Some(repository) = &self.repository {
            mount("--ro-bind", repository, repository);
        }
        let how = if self.is_open() {
            "--bind"
        } else {
            "--ro-bind"
        };
        mount(how, &self.workspace, &self.workspace);
        mount("--ro-bind", &self.ours, Path::new(EVOKER_DIR));
        mount("--ro-bind", &self.program, Path::new(&evoker()));
        let program = command.get_program().to_string_lossy().into_owned();
        let mut names = vec![program.as_str()];
        names.extend(self.beside().iter().filter(|name| **name != program));
        for name in names.into_iter().filter(|name| !name.contains('/')) {
            let Some(Brought { shown, leads }) = bring(name, found(name)) else {
                continue;
            };
            wrapped.arg("--ro-bind").arg(shown.0).arg(shown.1);
            if let Some(real) = leads {
                let name = Path::new(EVOKER_BIN).join(name);
                wrapped.arg("--symlink").arg(real).arg(name);
            }
        }
        // It may lead out of `/etc`, to where the network is looked after.
        if let Ok(names) = Path::new("/etc/resolv.conf").canonicalize()
            && !in_system(&names)
        {
            wrapped.arg("--ro-bind-try").arg(&names).arg(&names);
        }
        for (name, value) in self.environment(command) {
            wrapped.arg("--setenv").arg(name).arg(value);
        }
        wrapped.arg("--chdir").arg(&self.workspace).arg("--");
        if let Some((name, _)) = self.runs.as_ref().and_then(|runs| runs.connector.secret()) {
            // On a command line anybody on this computer could read it.
            let give = format!("export {name}=\"$(cat {EVOKER_DIR}/key)\"; exec \"$0\" \"$@\"");
            wrapped.args(["/bin/sh", "-c", &give]);
        }
        wrapped.arg(command.get_program()).args(command.get_args());
        Ok(wrapped)
    }

    /// The programs it finds besides its own. Much of what agents and add-ons run is a script for node.
    fn beside(&self) -> &'static [&'static str] {
        match (self.app, &self.runs) {
            (false, _) => &["node"],
            (true, None) => &["node", "npm", "npx"],
            // The only one whose sign-in an app may get.
            (true, Some(_)) => &["node", "npm", "npx", "claude"],
        }
    }

    fn environment(&self, command: &Command) -> Vec<(OsString, OsString)> {
        let mut variables: Vec<(OsString, OsString)> = ENVIRONMENT
            .into_iter()
            .filter_map(|name| Some((name.into(), std::env::var_os(name)?)))
            .collect();
        variables.extend(
            command
                .get_envs()
                .filter_map(|(name, value)| Some((name.into(), value?.into()))),
        );
        let programs = std::env::var_os("PATH").unwrap_or_default();
        let programs = std::iter::once(PathBuf::from(EVOKER_BIN))
            .chain(std::env::split_paths(&programs).filter(|dir| in_system(dir)));
        let cache = |name: &str| OsString::from(format!("{HOME}/.cache/{name}"));
        let mut set = |name: &str, value: OsString| variables.push((name.into(), value));
        set(
            "PATH",
            std::env::join_paths(programs).unwrap_or_else(|_| EVOKER_BIN.into()),
        );
        set("HOME", HOME.into());
        set("USER", "agent".into());
        set("CARGO_HOME", cache("cargo"));
        set("npm_config_cache", cache("npm"));
        set(
            "GIT_CONFIG_GLOBAL",
            format!("{EVOKER_DIR}/gitconfig").into(),
        );
        // NixOS shell startup would replace PATH with the host's.
        set("__NIXOS_SET_ENVIRONMENT_DONE", "1".into());
        set("__ETC_PROFILE_DONE", "1".into());
        set(SOCKET, format!("{EVOKER_DIR}/sock").into());
        variables
    }

    /// Answers the agent with `answer`, and keeps its login and the host's the same, until the
    /// [`Serving`] is dropped.
    pub fn serve(&self, answer: impl Fn(UnixStream) + Send + Sync + 'static) -> Result<Serving> {
        crate::private::create_dir_all(&self.ours)?;
        crate::private::create_dir_all(&self.runtime_dir())?;
        let socket = self.ours.join("sock");
        let _ = std::fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket)?;
        crate::private::tighten_file(&socket)?;
        listener.set_nonblocking(true)?;
        let mut login = self
            .runs
            .as_ref()
            .filter(|runs| runs.connector.is_computers())
            .map(|runs| Login::of(self, runs.connector.runtime));
        if let Some(login) = &mut login {
            login.sync();
        }
        let done = Arc::new(AtomicBool::new(false));
        let answer = Arc::new(answer);
        let thread = std::thread::spawn({
            let done = done.clone();
            move || {
                let mut synced = Instant::now();
                while !done.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            let answer = answer.clone();
                            let _ = stream.set_nonblocking(false);
                            let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
                            std::thread::spawn(move || answer(stream));
                        }
                        Err(_) => std::thread::sleep(Duration::from_millis(20)),
                    }
                    if let Some(login) = &mut login
                        && synced.elapsed() >= LOGIN_EVERY
                    {
                        login.sync();
                        synced = Instant::now();
                    }
                }
                if let Some(login) = &mut login {
                    login.sync();
                }
            }
        });
        Ok(Serving {
            done,
            thread: Some(thread),
            ours: self.ours.clone(),
        })
    }
}

/// While it lives, the agent is answered.
pub struct Serving {
    done: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
    ours: PathBuf,
}

impl Drop for Serving {
    fn drop(&mut self) {
        self.done.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        let _ = std::fs::remove_dir_all(&self.ours);
    }
}

/// A runtime's login, which it renews by replacing the file. The session has a copy, and
/// whichever of the two changed last is copied to the other.
struct Login {
    host: PathBuf,
    dir: PathBuf,
    name: &'static str,
    /// What both held when they last agreed.
    agreed: Option<Vec<u8>>,
}

impl Login {
    fn of(sandbox: &Sandbox, runtime: Runtime) -> Login {
        let (dir, name) = runtime.login();
        Login {
            host: host_home().join(dir).join(name),
            dir: sandbox.runtime_dir(),
            name,
            agreed: None,
        }
    }

    fn sync(&mut self) {
        let Ok(host) = std::fs::read(&self.host) else {
            return;
        };
        let theirs = read_plain(&self.dir.join(self.name));
        let renewed = self.agreed.as_ref() == Some(&host);
        let result = match theirs {
            Some(theirs) if theirs == host => Ok(host),
            // Only the session's changed since, and it is still a login of the same shape.
            Some(theirs) if renewed && same_shape(&host, &theirs) => {
                crate::private::write_atomic(&self.host, &theirs).map(|()| theirs)
            }
            _ => replace(&self.dir, self.name, &host).map(|()| host),
        };
        match result {
            Ok(agreed) => self.agreed = Some(agreed),
            Err(error) => eprintln!("evoker: copying the login {}: {error}", self.host.display()),
        }
    }
}

/// Whether both are JSON objects with the same names in them, so a broken or emptied login never
/// replaces the host's.
fn same_shape(host: &[u8], theirs: &[u8]) -> bool {
    let names = |content: &[u8]| {
        let value: serde_json::Value = serde_json::from_slice(content).ok()?;
        let names: Vec<String> = value.as_object()?.keys().cloned().collect();
        Some(names)
    };
    names(host).is_some_and(|host| names(theirs).as_ref() == Some(&host))
}

/// Reads a small regular file, not following a link the agent may have put there.
fn read_plain(path: &Path) -> Option<Vec<u8>> {
    let file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut content = Vec::new();
    file.take(1024 * 1024).read_to_end(&mut content).ok()?;
    Some(content)
}

/// Puts a file in a directory the agent writes to, replacing whatever is there, link or not.
fn replace(dir: &Path, name: &str, content: &[u8]) -> std::io::Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    file.write_all(content)?;
    file.persist(dir.join(name))?;
    Ok(())
}

/// The program that runs, also after its file was replaced.
pub fn this_program() -> std::io::Result<PathBuf> {
    if ON_MAC {
        return std::env::current_exe();
    }
    Ok(PathBuf::from("/proc/self/exe"))
}

/// Ends a program that runs in a sandbox, with all it started.
pub fn end(child: &mut std::process::Child) {
    if ON_MAC && let Ok(group) = libc::pid_t::try_from(child.id()) {
        // SAFETY: it only sends a signal. [`mac::command`] gave the program a group of its own.
        unsafe { libc::killpg(group, libc::SIGKILL) };
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Keeps a copy of the program that runs, for agents. An update replaces the file it came from.
pub fn keep_program(to: &Path) -> Result<()> {
    let mut from = std::fs::File::open(this_program()?)?;
    let dir = to.parent().unwrap_or(Path::new("."));
    crate::private::create_dir_all(dir)?;
    let mut copy = tempfile::NamedTempFile::new_in(dir)?;
    std::io::copy(&mut from, &mut copy)?;
    copy.as_file()
        .set_permissions(std::fs::Permissions::from_mode(0o700))?;
    copy.persist(to).map_err(|error| error.error)?;
    Ok(())
}

fn host_home() -> PathBuf {
    std::env::var_os("HOME").map_or_else(|| PathBuf::from("/nonexistent"), PathBuf::from)
}

/// Git's settings in the sandbox: whose name is on commits, and nothing that holds a credential.
fn git_settings(mail: Option<&str>) -> String {
    let mut settings = String::from("[safe]\n\tdirectory = *\n[user]\n");
    for (name, otherwise) in [("name", "Evoker agent"), ("email", "agent@evoker.invalid")] {
        let value = Command::new("git")
            .args(["config", "--global", &format!("user.{name}")])
            .output()
            .ok()
            .filter(|output| output.status.success())
            .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_owned());
        let value = mail
            .filter(|_| name == "email")
            .map(ToOwned::to_owned)
            .or(value)
            .filter(|value| !value.is_empty() && !value.contains(['"', '\\', '\n']))
            .unwrap_or_else(|| otherwise.into());
        settings.push_str(&format!("\t{name} = \"{value}\"\n"));
    }
    settings
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commits_carry_the_address_that_is_given() {
        let settings = git_settings(Some("7+ann@users.noreply.github.com"));
        assert!(settings.contains("\temail = \"7+ann@users.noreply.github.com\"\n"));
        assert!(!git_settings(Some("a\"\nb")).contains("a\"\nb"));
    }

    #[test]
    fn only_the_program_is_shown_of_a_home() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path().canonicalize().unwrap();
        let put = |file: &str| {
            let file = home.join(file);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(&file, "").unwrap();
            file
        };
        std::fs::create_dir_all(home.join("bin")).unwrap();
        let alone = put(".local/share/claude/versions/2");
        std::os::unix::fs::symlink(&alone, home.join("bin/claude")).unwrap();
        let brought = bring("claude", Some(home.join("bin/claude"))).unwrap();
        assert_eq!(brought.shown, (alone, "/run/evoker-bin/claude".into()));
        assert_eq!(brought.leads, None);

        let script = put(".nvm/lib/node_modules/@openai/codex/node_modules/x/codex.js");
        std::os::unix::fs::symlink(&script, home.join("bin/codex")).unwrap();
        let brought = bring("codex", Some(home.join("bin/codex"))).unwrap();
        let packages = home.join(".nvm/lib/node_modules");
        assert_eq!(brought.shown, (packages.clone(), packages));
        assert_eq!(brought.leads, Some(script));

        assert_eq!(bring("sh", Some("/bin/sh".into())), None);
        assert_eq!(bring("nothing", None), None);
    }
}
