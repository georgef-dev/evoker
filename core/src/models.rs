//! Models of a design in TLA+, and Evoker's own run of the tool that checks them (`docs/models.md`).
//!
//! A model is three files in a repository's `tla/`: `<name>.tla`; `<name>.cfg`, for which every rule
//! must hold; and `<name>.broken.cfg`, the same with other constants, which leaves a protection
//! out and for which a rule must fail. A model that cannot fail says nothing.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

use crate::error::{Error, Result, refused};

/// Where a project keeps its models.
pub const FOLDER: &str = "tla";
/// How long one search may take.
const TIME_LIMIT: Duration = Duration::from_secs(5 * 60);
/// A check of more seconds than this is worth a word to whoever made the model.
pub const LONG: u64 = 60;
/// The TLA+ tools, as they come with a download of Evoker.
const JAR: &str = "tla2tools.jar";
const MEMORY: &str = "-Xmx2g";
/// How the tool ends when a rule fails: one about single states, or one about steps or progress.
const RULE_FAILED: [i32; 2] = [12, 13];
/// How much of the end of what the tool said is passed on.
const TAIL_LINES: usize = 60;

/// A model as a project keeps it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Model {
    pub name: String,
    pub module: String,
    pub config: String,
    pub broken: String,
}

impl Model {
    /// The same for the same three files. What stands around their text does not count: git gives it
    /// without.
    pub fn hash(&self) -> String {
        let mut all = ring::digest::Context::new(&ring::digest::SHA256);
        for file in [&self.module, &self.config, &self.broken].map(|file| file.trim()) {
            all.update(&(file.len() as u64).to_le_bytes());
            all.update(file.as_bytes());
        }
        let hash = all.finish();
        hash.as_ref().iter().map(|b| format!("{b:02x}")).collect()
    }
}

/// What came of checking a model.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// Every rule holds in each of this many states, and one fails with the protection left out.
    Holds { states: u64 },
    /// Why it proves nothing, for whoever wrote it.
    Fails(String),
}

/// Where the tool runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// In a sandbox without a network that sees only the model, as the server does it.
    Boxed,
    /// As the caller, who is in a sandbox already or trusts the model.
    Here,
}

/// The names of the models among a folder's files: each `.cfg` that is not a broken one.
pub fn names<'a>(files: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let mut names: Vec<String> = files
        .into_iter()
        .filter_map(|file| file.strip_suffix(".cfg"))
        .filter(|name| !name.ends_with(".broken"))
        .map(str::to_owned)
        .collect();
    names.sort();
    names
}

/// The files of the model named so.
pub fn files(name: &str) -> [String; 3] {
    ["tla", "cfg", "broken.cfg"].map(|ending| format!("{name}.{ending}"))
}

/// Every model in a folder on this computer.
pub fn read(folder: &Path) -> Result<Vec<Model>> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(folder)? {
        found.push(entry?.file_name().to_string_lossy().into_owned());
    }
    names(found.iter().map(String::as_str))
        .into_iter()
        .map(|name| read_one(folder, &name))
        .collect()
}

/// The model with a name.
pub fn read_one(folder: &Path, name: &str) -> Result<Model> {
    let [module, config, broken] = files(name).map(|file| {
        std::fs::read_to_string(folder.join(&file)).map_err(|error| {
            Error::Refused(format!("the model {name} needs a file {file}: {error}"))
        })
    });
    Ok(Model {
        name: name.into(),
        module: module?,
        config: config?,
        broken: broken?,
    })
}

/// Checks a model. It fails only when the tool cannot run here.
pub fn check(model: &Model, place: Place) -> Result<Outcome> {
    if let Err(why) = well_formed(model) {
        return Ok(Outcome::Fails(why));
    }
    let name = &model.name;
    let ran = search(model, &model.config, place)?;
    let Some(status) = ran.status else {
        return Ok(Outcome::Fails(format!(
            "{name}: the search did not end within {} minutes; make its constants smaller",
            TIME_LIMIT.as_secs() / 60
        )));
    };
    let states = match states(&ran.output) {
        Some(states) if status.success() => states,
        _ => {
            return Ok(Outcome::Fails(format!(
                "{name}: not every rule holds, or the tool could not read it\n\n{}",
                end_of(&ran.output)
            )));
        }
    };
    Ok(match can_fail(model, place)? {
        Ok(()) => Outcome::Holds { states },
        Err(why) => Outcome::Fails(why),
    })
}

/// Whether some rule fails with the protection left out, and otherwise why that is not known.
pub fn can_fail(model: &Model, place: Place) -> Result<std::result::Result<(), String>> {
    if let Err(why) = well_formed(model) {
        return Ok(Err(why));
    }
    let name = &model.name;
    let ran = search(model, &model.broken, place)?;
    if ran
        .status
        .and_then(|status| status.code())
        .is_some_and(|code| RULE_FAILED.contains(&code))
    {
        return Ok(Ok(()));
    }
    Ok(Err(format!(
        "{name}: with {name}.broken.cfg some rule must fail, and none did, so this model does not \
         show that its rules can catch anything\n\n{}",
        end_of(&ran.output)
    )))
}

/// Why the model may not count, before anything runs.
fn well_formed(model: &Model) -> std::result::Result<(), String> {
    let name = &model.name;
    let plain = !name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
    if !plain {
        return Err(format!(
            "{name}: a model's name has only letters and digits"
        ));
    }
    // It can end a search early as if it were complete.
    if model.module.contains("TLCSet") {
        return Err(format!("{name}: a model may not use TLCSet"));
    }
    let (config, constants) = sections(&model.config);
    let (broken, others) = sections(&model.broken);
    if !config.iter().any(|word| CHECKED.contains(&word.as_str())) {
        return Err(format!("{name}: {name}.cfg names no INVARIANT or PROPERTY"));
    }
    if config != broken || constants == others {
        return Err(format!(
            "{name}: {name}.broken.cfg must be {name}.cfg with other CONSTANTS and nothing else \
             changed"
        ));
    }
    Ok(())
}

const CHECKED: [&str; 4] = ["INVARIANT", "INVARIANTS", "PROPERTY", "PROPERTIES"];
const SECTIONS: [&str; 13] = [
    "SPECIFICATION",
    "INIT",
    "NEXT",
    "CONSTRAINT",
    "CONSTRAINTS",
    "ACTION_CONSTRAINT",
    "ACTION_CONSTRAINTS",
    "SYMMETRY",
    "VIEW",
    "CHECK_DEADLOCK",
    "POSTCONDITION",
    "ALIAS",
    "TYPE",
];

/// A configuration's words without its comments: all but the constants, and the constants.
fn sections(config: &str) -> (Vec<String>, Vec<String>) {
    let (mut rest, mut constants) = (Vec::new(), Vec::new());
    let mut in_constants = false;
    for line in config.lines() {
        let line = line.split("\\*").next().unwrap_or_default();
        for word in line.split_whitespace() {
            if word == "CONSTANT" || word == "CONSTANTS" {
                in_constants = true;
                continue;
            }
            if SECTIONS.contains(&word) || CHECKED.contains(&word) {
                in_constants = false;
            }
            match in_constants {
                true => constants.push(word.to_owned()),
                false => rest.push(word.to_owned()),
            }
        }
    }
    (rest, constants)
}

struct Ran {
    /// `None` when it was stopped for taking too long.
    status: Option<ExitStatus>,
    output: String,
}

/// Whether models can be checked here, and why not.
pub fn tool_is_here() -> Result<()> {
    tool().map(drop)
}

/// The program that checks models, and how it is started.
struct Tool {
    command: Vec<PathBuf>,
    /// What it needs of this computer beyond the system's folders.
    sees: Vec<PathBuf>,
}

/// The tool that `EVOKER_TLC` names, the one this Evoker was built with, `tlc` on the path, or the TLA+
/// tools that came with Evoker, which need Java.
fn tool() -> Result<Tool> {
    let named = std::env::var_os("EVOKER_TLC").map(PathBuf::from);
    let built = option_env!("EVOKER_TLC").map(PathBuf::from);
    let there = [named, built]
        .into_iter()
        .flatten()
        .find(|path| path.is_file())
        .or_else(|| crate::sandbox::found("tlc"));
    if let Some(tlc) = there {
        let tlc = tlc.canonicalize()?;
        return Ok(Tool {
            sees: vec![tlc.clone()],
            command: vec![tlc],
        });
    }
    let jar = std::env::current_exe()?
        .ancestors()
        .skip(1)
        .take(2)
        .flat_map(|folder| [folder.join(JAR), folder.join("share/evoker").join(JAR)])
        .find(|jar| jar.is_file());
    let java = crate::sandbox::found("java").and_then(|java| java.canonicalize().ok());
    match (java, jar) {
        (Some(java), Some(jar)) => {
            let mut sees = vec![jar.clone()];
            // It is in `bin` of its own folder, which it needs all of.
            sees.extend(java.ancestors().nth(2).map(Path::to_path_buf));
            let class = "tlc2.TLC".into();
            Ok(Tool {
                command: vec![java, "-cp".into(), jar, class],
                sees,
            })
        }
        (None, Some(_)) => refused("checking formal models needs Java, and this computer has none"),
        (_, None) => {
            refused("checking formal models needs the TLA+ tools: put `tlc` on Evoker's PATH")
        }
    }
}

/// One at a time in Evoker itself: each takes much of the computer.
static BUSY: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn search(model: &Model, config: &str, place: Place) -> Result<Ran> {
    let _alone = (place == Place::Boxed).then(|| {
        BUSY.lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    });
    let tool = tool()?;
    // Only these two files, so that no other module or Java class changes what the tool does.
    let folder = tempfile::Builder::new().prefix("evoker-model-").tempdir()?;
    let module = format!("{}.tla", model.name);
    std::fs::write(folder.path().join(&module), &model.module)?;
    std::fs::write(folder.path().join("model.cfg"), config)?;
    let mut command = match place {
        Place::Boxed => {
            crate::sandbox::check_available()?;
            boxed(folder.path(), &tool)
        }
        Place::Here => {
            let mut command = Command::new(&tool.command[0]);
            command.args(&tool.command[1..]);
            command
                .current_dir(folder.path())
                .env("JAVA_TOOL_OPTIONS", MEMORY);
            command
        }
    };
    let mut output = tempfile::tempfile()?;
    command
        .args(["-workers", "2", "-metadir", "states"])
        .args(["-config", "model.cfg", &module])
        .stdin(Stdio::null())
        .stdout(output.try_clone()?)
        .stderr(output.try_clone()?);
    let mut child = command.spawn().map_err(|error| {
        Error::Io(std::io::Error::new(
            error.kind(),
            format!(
                "could not start the tool that checks models ({}): {error}",
                tool.command[0].display()
            ),
        ))
    })?;
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break Some(status);
        }
        if started.elapsed() > TIME_LIMIT {
            crate::sandbox::end(&mut child);
            break None;
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    // Killed by something else, or never started inside the box: it says nothing of the model.
    if status.is_some_and(|status| status.code().is_none_or(|code| code == 126 || code == 127)) {
        return Err(Error::Io(std::io::Error::other(format!(
            "the tool that checks models was cut off: {}",
            end_of(&all_of(&mut output)?)
        ))));
    }
    Ok(Ran {
        status,
        output: all_of(&mut output)?,
    })
}

fn all_of(output: &mut File) -> Result<String> {
    output.seek(SeekFrom::Start(0))?;
    let mut bytes = Vec::new();
    output.read_to_end(&mut bytes)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// It sees the system's folders, the tool, and the model. It has no
/// network and nothing of the environment.
fn boxed(folder: &Path, tool: &Tool) -> Command {
    if crate::sandbox::ON_MAC {
        let reach = crate::sandbox::mac::Reach {
            reads: tool.sees.clone(),
            writes: vec![folder.into()],
            // The tool opens a port for its own parts, also when it works alone.
            listens: true,
            ..Default::default()
        };
        // Java does not go by TMPDIR here.
        let java = format!("{MEMORY} -Djava.io.tmpdir=\"{}\"", folder.display());
        let environment = [
            ("PATH".into(), "/usr/bin:/bin".into()),
            ("HOME".into(), folder.into()),
            ("TMPDIR".into(), folder.into()),
            ("JAVA_TOOL_OPTIONS".into(), java.into()),
        ];
        let mut command = crate::sandbox::mac::command(&reach, &environment);
        command.args(&tool.command).current_dir(folder);
        return command;
    }
    let mut command = Command::new("bwrap");
    command
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap_or_default())
        .args(["--unshare-all", "--die-with-parent", "--new-session"])
        .args(["--clearenv", "--hostname", "evoker"])
        .args(["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"]);
    for system in ["/nix/store", "/usr", "/bin", "/lib", "/lib64"] {
        command.args(["--ro-bind-try", system, system]);
    }
    // Some systems keep Java's settings there.
    for entry in std::fs::read_dir("/etc").into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with("java") {
            command
                .arg("--ro-bind-try")
                .args([entry.path(), entry.path()]);
        }
    }
    for path in &tool.sees {
        command.arg("--ro-bind-try").args([path, path]);
    }
    command
        .arg("--bind")
        .arg(folder)
        .args(["/model", "--chdir", "/model"])
        .args(["--setenv", "HOME", "/tmp"])
        .args(["--setenv", "JAVA_TOOL_OPTIONS", MEMORY, "--"])
        .args(&tool.command);
    command
}

/// How many different states a finished search looked at, and `None` when it did not look at all.
fn states(output: &str) -> Option<u64> {
    if !output.contains("Model checking completed. No error has been found.") {
        return None;
    }
    let line = output
        .lines()
        .rfind(|line| line.ends_with(" 0 states left on queue."))?;
    let (_, rest) = line.split_once("generated, ")?;
    let (count, _) = rest.split_once(" distinct states found")?;
    count.replace(',', "").parse().ok()
}

fn end_of(output: &str) -> String {
    let lines: Vec<&str> = output.lines().collect();
    lines[lines.len().saturating_sub(TAIL_LINES)..].join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    const MODULE: &str = "---- MODULE Door ----\nEXTENDS Naturals\nCONSTANTS Max, Locks\nVARIABLE \
        inside\nInit == inside = 0\nNext == \\/ inside < Max /\\ inside' = inside + 1\n        \\/ \
        ~Locks /\\ inside' = Max + 1\nNotFull == inside <= Max\n====\n";

    fn config(locks: &str) -> String {
        format!(
            "INIT Init\nNEXT Next\nCONSTANTS\n  Max = 3 \\* people\n  Locks = {locks}\n\
             INVARIANT NotFull\nCHECK_DEADLOCK FALSE\n"
        )
    }

    fn door() -> Model {
        Model {
            name: "Door".into(),
            module: MODULE.into(),
            config: config("TRUE"),
            broken: config("FALSE"),
        }
    }

    fn fails(model: &Model) -> String {
        match check(model, Place::Here).unwrap() {
            Outcome::Fails(why) => why,
            holds => panic!("{holds:?}"),
        }
    }

    #[test]
    fn a_model_holds_only_when_its_rules_hold_and_can_fail() {
        assert_eq!(
            check(&door(), Place::Here).unwrap(),
            Outcome::Holds { states: 4 }
        );
        let swapped = Model {
            config: config("FALSE"),
            broken: config("TRUE"),
            ..door()
        };
        assert!(fails(&swapped).contains("NotFull is violated"));
        let empty = Model {
            module: MODULE.replace("inside <= Max", "TRUE"),
            ..door()
        };
        assert!(fails(&empty).contains("some rule must fail, and none did"));
        let unreadable = Model {
            module: MODULE.replace("inside <= Max", "inside <="),
            ..door()
        };
        assert!(fails(&unreadable).contains("could not read it"));
    }

    #[test]
    fn what_could_make_a_search_look_complete_is_refused_before_it_runs() {
        let early = Model {
            module: MODULE.replace("Init ==", "Init == TLCSet(\"exit\", TRUE) /\\"),
            ..door()
        };
        assert!(fails(&early).contains("TLCSet"));
        for broken in [
            config("TRUE"),
            config("FALSE").replace("INVARIANT NotFull", "INVARIANT Other"),
            config("FALSE").replace("NEXT Next", "NEXT Else"),
        ] {
            let other = Model { broken, ..door() };
            assert!(fails(&other).contains("nothing else changed"));
        }
        let unruled = |text: String| text.replace("INVARIANT NotFull\n", "");
        let nothing = Model {
            config: unruled(config("TRUE")),
            broken: unruled(config("FALSE")),
            ..door()
        };
        assert!(fails(&nothing).contains("names no INVARIANT"));
        let away = Model {
            name: "../Door".into(),
            ..door()
        };
        assert!(fails(&away).contains("only letters"));
    }

    #[test]
    fn the_box_changes_nothing_about_the_answer() {
        if crate::sandbox::check_available().is_err() {
            return;
        }
        assert_eq!(
            check(&door(), Place::Boxed).unwrap(),
            Outcome::Holds { states: 4 }
        );
    }

    #[test]
    fn a_folder_needs_all_three_files_of_a_model() {
        let folder = tempfile::tempdir().unwrap();
        for (file, content) in
            files("Door")
                .iter()
                .zip([MODULE.to_owned(), config("TRUE"), config("FALSE")])
        {
            std::fs::write(folder.path().join(file), content).unwrap();
        }
        assert_eq!(read(folder.path()).unwrap(), [door()]);
        std::fs::remove_file(folder.path().join("Door.broken.cfg")).unwrap();
        let error = read(folder.path()).unwrap_err().to_string();
        assert!(error.contains("Door.broken.cfg"), "{error}");
    }
}
