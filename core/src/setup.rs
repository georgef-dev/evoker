//! What makes Evoker easy to begin with: it says what is missing on this computer, starts with it, and
//! has agents and a way in the first time.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::caller::Caller;
use crate::connector::Connector;
use crate::error::{Error, Result, refused};
use crate::runtime::Runtime;
use crate::sandbox::{Runs, Sandbox, found};
use crate::store::Store;

const UNIT: &str = "evoker.service";
const RUNTIMES: [Runtime; 3] = [Runtime::Claude, Runtime::Codex, Runtime::Pi];

/// Where Evoker keeps everything, when nobody says so.
pub fn data() -> PathBuf {
    let home = || PathBuf::from(std::env::var_os("HOME").unwrap_or_default());
    std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .unwrap_or_else(|| home().join(".local/share"))
        .join("evoker")
}

/// One line of what was looked at.
struct Line {
    good: bool,
    /// Evoker does not start, or does nothing, without it.
    must: bool,
    what: String,
    why: String,
}

/// Looks whether this computer has what Evoker needs, and says so. Whether all that must be is there.
pub fn check(to: &mut impl std::io::Write) -> Result<bool> {
    let mut all = Vec::new();
    let git = says("git", "--version");
    all.push(Line {
        good: git.is_some(),
        must: true,
        what: "Git".into(),
        why: git.unwrap_or_else(|| format!("not here. {}", how_to_get("git"))),
    });
    let sandbox = crate::sandbox::check_available();
    all.push(Line {
        good: sandbox.is_ok(),
        must: true,
        what: "The sandbox".into(),
        why: match &sandbox {
            Ok(()) => "works".into(),
            Err(error) if crate::sandbox::ON_MAC => error.to_string(),
            Err(_) if found("bwrap").is_none() => {
                format!("not here. {}", how_to_get("bubblewrap"))
            }
            Err(_) => "bubblewrap is here, but this system does not let it make a sandbox. \
                       See https://evoker.run/api/install.html#sandbox"
                .into(),
        },
    });
    let (mut agents, mut signed_in) = (0, 0);
    for runtime in RUNTIMES {
        let (starts, good, why) = agent(runtime, sandbox.is_ok());
        agents += usize::from(starts);
        signed_in += usize::from(good);
        all.push(Line {
            good,
            must: false,
            what: runtime.title().into(),
            why,
        });
    }
    let node = says("node", "--version");
    all.push(Line {
        good: node.is_some(),
        must: false,
        what: "Node".into(),
        why: node.unwrap_or_else(|| {
            format!(
                "not here, and many add-ons need it. {}",
                how_to_get("nodejs")
            )
        }),
    });
    let tool = crate::models::tool_is_here();
    all.push(Line {
        good: tool.is_ok(),
        must: false,
        what: "Formal checks".into(),
        why: match tool {
            Ok(()) => "can run".into(),
            Err(_) if found("java").is_none() => {
                format!("need Java, which is not here. {}", how_to_get("java"))
            }
            Err(error) => error.to_string(),
        },
    });
    for line in &all {
        let mark = match (line.good, line.must) {
            (true, _) => "✓",
            (false, true) => "✗",
            (false, false) => "·",
        };
        writeln!(to, "{mark} {}: {}", line.what, line.why)?;
    }
    let good = all.iter().all(|line| line.good || !line.must) && agents > 0;
    writeln!(to)?;
    if agents == 0 {
        writeln!(
            to,
            "Agents work with a program you may have already: Claude Code, Codex or Pi. Evoker needs one \
             of them,\ninstalled and signed in. For Claude Code: curl -fsSL https://claude.ai/install.sh \
             | bash, and then run claude."
        )?;
    }
    if agents > 0 && signed_in == 0 {
        writeln!(
            to,
            "Sign in to one of them as said above, or give Evoker a token under Agents once it runs."
        )?;
    }
    writeln!(
        to,
        "{}",
        if good {
            "Evoker can run here."
        } else {
            "Something is missing. Put it right, and run this again."
        }
    )?;
    Ok(good)
}

/// How this system gets a package.
fn how_to_get(package: &str) -> String {
    let java = package == "java";
    let (run, name) = if found("nixos-rebuild").is_some() {
        return "Add it to the packages of this system".into();
    } else if found("apt").is_some() {
        let name = if java {
            "default-jre-headless"
        } else {
            package
        };
        ("sudo apt install", name)
    } else if found("pacman").is_some() {
        let name = if java {
            "jre-openjdk-headless"
        } else {
            package
        };
        ("sudo pacman -S", name)
    } else if found("dnf").is_some() {
        let name = if java {
            "java-latest-openjdk-headless"
        } else {
            package
        };
        ("sudo dnf install", name)
    } else if found("brew").is_some() {
        let name = match package {
            "java" => "openjdk",
            "nodejs" => "node",
            other => other,
        };
        ("brew install", name)
    } else {
        return "Install it with your package manager".into();
    };
    format!("Get it with: {run} {name}")
}

/// The first line a program says of itself.
fn says(program: &str, how: &str) -> Option<String> {
    first_line(Command::new(found(program)?).arg(how))
}

fn first_line(command: &mut Command) -> Option<String> {
    let said = command
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    let line = String::from_utf8_lossy(&said.stdout)
        .lines()
        .next()?
        .trim()
        .to_owned();
    said.status.success().then_some(line)
}

/// Whether it starts in the sandbox, whether it is signed in as well, and what to say of it.
fn agent(runtime: Runtime, sandbox: bool) -> (bool, bool, String) {
    let name = runtime.to_string();
    let Some(at) = found(&name) else {
        return (false, false, "not here. One of the three is enough".into());
    };
    if !sandbox {
        return (
            false,
            false,
            format!("at {}, but there is no sandbox", at.display()),
        );
    }
    let Some(version) = in_sandbox(runtime) else {
        let at = at.display();
        return (
            false,
            false,
            format!(
                "at {at}, but it does not start in the sandbox. Install it the way its maker says"
            ),
        );
    };
    let connector = Connector {
        id: 0,
        name,
        runtime,
        service: None,
        url: None,
        key: None,
    };
    match connector.problem() {
        Some(why) => (true, false, format!("{version}. {why}")),
        None => (true, true, format!("{version}, signed in")),
    }
}

fn in_sandbox(runtime: Runtime) -> Option<String> {
    let folder = tempfile::tempdir().ok()?;
    let program = folder.path().join("evoker");
    crate::sandbox::keep_program(&program).ok()?;
    let sandbox = Sandbox {
        app: false,
        // As one with a token, it gets nothing of the person's sign-in.
        runs: Some(Runs {
            connector: Connector {
                id: 1,
                name: "check".into(),
                runtime,
                service: None,
                url: None,
                key: Some("none".into()),
            },
            files: Vec::new(),
        }),
        program,
        workspace: folder.path().join("work"),
        mail: None,
        repository: None,
        state: folder.path().join("state"),
        ours: folder.path().join("ours"),
    };
    std::fs::create_dir(&sandbox.workspace).ok()?;
    let mut command = Command::new(runtime.to_string());
    command.arg("--version");
    first_line(&mut sandbox.wrap(&command).ok()?)
}

/// The first time, there are agents for what is signed in on this computer. The person changes them as
/// they like.
pub fn first_agents(store: &mut Store) -> Result<()> {
    if store.has_agents()? {
        return Ok(());
    }
    for runtime in [Runtime::Claude, Runtime::Codex] {
        let id = store.connector_of(runtime)?;
        let connector = store.connector(id)?;
        if connector.problem().is_some() {
            continue;
        }
        let take = if runtime == Runtime::Claude { 2 } else { 1 };
        for (model, title) in connector.models().unwrap_or_default().iter().take(take) {
            store.add_agent(&Caller::Person(0), title, id, model, None, 2)?;
        }
    }
    Ok(())
}

/// A link that signs in whoever runs this, when nobody ever was.
pub fn first_link(store: &mut Store, listen: &str) -> Result<Option<String>> {
    if store.has_people()? {
        return Ok(None);
    }
    link(store, listen).map(Some)
}

fn link(store: &mut Store, listen: &str) -> Result<String> {
    let name = std::env::var("USER").ok().filter(|name| !name.is_empty());
    let code = store.invite(name.as_deref().unwrap_or("me"))?;
    Ok(format!("http://{}/sign-in/{code}", near(listen)))
}

/// An address this computer's own browser can open.
fn near(listen: &str) -> String {
    listen
        .replace("0.0.0.0", "127.0.0.1")
        .replace("[::]", "[::1]")
}

/// Has the system start Evoker by itself, now and whenever the computer starts.
pub fn service(data: &Path, listen: &str) -> Result<()> {
    if crate::sandbox::ON_MAC {
        agent_of_mac(data, listen)?;
        return came_up(data, listen, "the file evoker.log beside its data");
    }
    if !systemd() {
        return refused(
            "this needs systemd, which does not run for you here. Run `evoker serve` instead, in \
             whatever starts programs on this computer",
        );
    }
    let program = std::env::current_exe()?;
    let path = unit_path()?;
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let paths = std::env::var("PATH").unwrap_or_default();
    std::fs::write(
        &path,
        unit(&program, &std::path::absolute(data)?, listen, &paths),
    )?;
    systemctl(&["daemon-reload"])?;
    systemctl(&["enable", UNIT])?;
    systemctl(&["restart", UNIT])?;
    // Without this it ends when the person logs out. Some systems ask for a password, or refuse.
    let stays = Command::new("loginctl")
        .args(["enable-linger"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success());
    if !stays {
        println!("It ends when you log out. To keep it running: sudo loginctl enable-linger $USER");
    }
    came_up(data, listen, "journalctl --user -u evoker")
}

fn came_up(data: &Path, listen: &str, says: &str) -> Result<()> {
    let mut up = false;
    for _ in 0..100 {
        up = std::net::TcpStream::connect(near(listen)).is_ok();
        if up {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    if !up {
        return refused(format!("it does not answer. See what it says: {says}"));
    }
    println!("Evoker runs, and starts with this computer.");
    println!("Everything it keeps is in {}", data.display());
    Ok(())
}

/// The way in, once it runs.
pub fn say_link(store: &mut Store, listen: &str) -> Result<()> {
    println!("\nOpen this to sign in. It works once, for 15 minutes:\n");
    println!("  {}\n", link(store, listen)?);
    Ok(())
}

/// A Mac starts it when the person logs in.
fn agent_of_mac(data: &Path, listen: &str) -> Result<()> {
    let program = std::env::current_exe()?;
    let path = plist_path()?;
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let paths = std::env::var("PATH").unwrap_or_default();
    std::fs::write(
        &path,
        plist(&program, &std::path::absolute(data)?, listen, &paths),
    )?;
    let me = format!("gui/{}", user());
    // One that runs is ended first. That none does is fine.
    let _ = launchctl(&["bootout", &format!("{me}/{LABEL}")]);
    let mut done = Ok(());
    // It may still be ending.
    for _ in 0..20 {
        done = launchctl(&["bootstrap", &me, &path.to_string_lossy()]);
        if done.is_ok() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    done
}

const LABEL: &str = "run.evoker";

fn user() -> u32 {
    // SAFETY: it only asks who runs this, and cannot fail.
    unsafe { libc::getuid() }
}

fn launchctl(args: &[&str]) -> Result<()> {
    let done = Command::new("launchctl").args(args).output()?;
    if done.status.success() {
        return Ok(());
    }
    refused(format!(
        "launchctl {}: {}",
        args.join(" "),
        String::from_utf8_lossy(&done.stderr).trim()
    ))
}

fn plist_path() -> Result<PathBuf> {
    std::env::var_os("HOME")
        .map(|home| {
            PathBuf::from(home)
                .join("Library/LaunchAgents")
                .join(format!("{LABEL}.plist"))
        })
        .ok_or_else(|| Error::Refused("there is no home folder".into()))
}

fn plist(program: &Path, data: &Path, listen: &str, path: &str) -> String {
    let safe = |text: &str| {
        text.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    };
    let program = safe(&program.to_string_lossy());
    let log = safe(&data.join("evoker.log").to_string_lossy());
    let (data, listen, path) = (safe(&data.to_string_lossy()), safe(listen), safe(path));
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>{LABEL}</string>
  <key>ProgramArguments</key><array>
    <string>{program}</string><string>serve</string><string>--listen</string><string>{listen}</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>EVOKER_DATA</key><string>{data}</string>
    <key>PATH</key><string>{path}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>{log}</string>
</dict></plist>
"#
    )
}

pub fn no_service() -> Result<()> {
    if crate::sandbox::ON_MAC {
        let path = plist_path()?;
        if !path.exists() {
            return refused("it is not set up to start by itself");
        }
        let _ = launchctl(&["bootout", &format!("gui/{}/{LABEL}", user())]);
        std::fs::remove_file(path)?;
        println!("Evoker no longer starts by itself. What it keeps is still there.");
        return Ok(());
    }
    let path = unit_path()?;
    if !path.exists() {
        return refused("it is not set up to start by itself");
    }
    systemctl(&["disable", "--now", UNIT])?;
    std::fs::remove_file(path)?;
    systemctl(&["daemon-reload"])?;
    println!("Evoker no longer starts by itself. What it keeps is still there.");
    Ok(())
}

fn systemd() -> bool {
    Command::new("systemctl")
        .args(["--user", "show-environment"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

fn systemctl(args: &[&str]) -> Result<()> {
    let done = Command::new("systemctl")
        .arg("--user")
        .args(args)
        .output()?;
    if done.status.success() {
        return Ok(());
    }
    Err(Error::Refused(format!(
        "systemctl {}: {}",
        args.join(" "),
        String::from_utf8_lossy(&done.stderr).trim()
    )))
}

fn unit_path() -> Result<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let config = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from);
    config
        .filter(|path| path.is_absolute())
        .or_else(|| home.map(|home| home.join(".config")))
        .map(|config| config.join("systemd/user").join(UNIT))
        .ok_or_else(|| Error::Refused("there is no home folder".into()))
}

/// As systemd reads it: in quotes, with nothing filled in.
fn quoted(text: &str) -> String {
    let text = text
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('%', "%%");
    format!("\"{text}\"")
}

fn unit(program: &Path, data: &Path, listen: &str, path: &str) -> String {
    let program = quoted(&program.to_string_lossy()).replace('$', "$$");
    let data = quoted(&format!("EVOKER_DATA={}", data.display()));
    let path = quoted(&format!("PATH={path}"));
    let listen = quoted(listen).replace('$', "$$");
    format!(
        "# Made by `evoker service`. Run that again after you change where programs are.\n\
         [Unit]\nDescription=Evoker\n\n\
         [Service]\nExecStart={program} serve --listen {listen}\n\
         Environment={data}\nEnvironment={path}\n\
         Restart=always\nRestartSec=3\n\n\
         [Install]\nWantedBy=default.target\n"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_unit_has_everything_in_quotes() {
        let unit = unit(
            Path::new("/home/a b/evoker"),
            Path::new("/home/100%/data"),
            "127.0.0.1:7778",
            "/bin:/a \"b\"",
        );
        assert!(
            unit.contains("ExecStart=\"/home/a b/evoker\" serve --listen \"127.0.0.1:7778\"\n")
        );
        assert!(unit.contains("Environment=\"EVOKER_DATA=/home/100%%/data\"\n"));
        assert!(unit.contains("Environment=\"PATH=/bin:/a \\\"b\\\"\"\n"));
    }

    #[test]
    fn the_first_time_there_is_a_link_and_later_there_is_none() {
        let mut store = Store::in_memory().unwrap();
        let link = first_link(&mut store, "0.0.0.0:7778").unwrap().unwrap();
        let code = link.strip_prefix("http://127.0.0.1:7778/sign-in/").unwrap();
        store.sign_in(code).unwrap();
        assert_eq!(first_link(&mut store, "0.0.0.0:7778").unwrap(), None);
    }
}
