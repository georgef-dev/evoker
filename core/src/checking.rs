//! Checks the formal models that are in place in the person's repositories, and Evoker's own: each
//! once, and again when it changed. The same files are never searched twice. What an agent has checked while it makes one comes through its
//! tool `check_model`, and is noted in the same place.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use crate::error::{Error, Result};
use crate::host::Host;
use crate::models::{self, FOLDER, Model, Outcome, Place};
use crate::store::ToCheck;

const LOOK_EVERY: Duration = Duration::from_secs(5);
/// More than this in one repository are not Evoker's.
const MOST: usize = 50;
const MAX_FILE: usize = 500_000;

/// The models of Evoker's own design, with their rules in plain words.
fn own() -> [(Model, Option<&'static str>); 1] {
    [(
        Model {
            name: "Landing".into(),
            module: include_str!("../tla/Landing.tla").into(),
            config: include_str!("../tla/Landing.cfg").into(),
            broken: include_str!("../tla/Landing.broken.cfg").into(),
        },
        Some("A change that needs a review goes in only as the version that was reviewed"),
    )]
}

pub fn start(host: Arc<Host>) {
    if let Err(error) = host.api.store().check_again_later() {
        eprintln!("evoker: {error}");
    }
    std::thread::spawn(move || {
        let mut seen = HashMap::new();
        loop {
            if let Err(error) = look(&host, &mut seen) {
                eprintln!("evoker: checking models: {error}");
            }
            std::thread::sleep(LOOK_EVERY);
        }
    });
}

/// Finds what is new, and checks all that waits. `seen` keeps the version of each repository that
/// was looked at.
pub fn look(host: &Host, seen: &mut HashMap<i64, String>) -> Result<()> {
    let store = || host.api.store();
    if seen.is_empty() {
        store().models_in_place(None, &own())?;
    }
    // Asked first: what goes in after this is still needed the next time.
    let over = store().work_that_made_models()?;
    // Taken out first: the loop would hold the store all along.
    let repositories = store().all_repositories()?;
    for id in repositories {
        let Some(tip) = crate::git::tip(&host.data, id, crate::git::MAIN) else {
            continue;
        };
        if seen.get(&id) == Some(&tip) {
            continue;
        }
        let there = read_all(host, id, &tip)?;
        let there: Vec<_> = there.into_iter().map(|model| (model, None)).collect();
        store().models_in_place(Some(id), &there)?;
        seen.insert(id, tip);
    }
    for work in over {
        store().forget_made(work)?;
    }
    while !host.is_resting() {
        let Some(next) = store().next_model()? else {
            break;
        };
        match find(host, &next) {
            // It is noted when it cannot be checked here, and the others go on.
            Ok(model) => drop(check(host, &next, &model)),
            Err(error) => store().model_checked(&next, &Err(error), 0)?,
        }
    }
    Ok(())
}

/// What came of a check.
pub struct Checked {
    pub outcome: Outcome,
    pub seconds: u64,
    /// It was these very files before, and nothing had to be searched.
    pub before: bool,
}

/// Checks a model and notes what came out. If Evoker saw the very same files hold, that counts.
pub fn check(host: &Host, one: &ToCheck, model: &Model) -> Result<Checked> {
    // One at a time: two agents may ask about the same model, and the second then has its answer.
    static ONE: Mutex<()> = Mutex::new(());
    let _alone = ONE.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((states, seconds)) = host.api.store().held_before(one)? {
        return Ok(Checked {
            outcome: Outcome::Holds { states },
            seconds,
            before: true,
        });
    }
    let started = Instant::now();
    let came = models::check(model, Place::Boxed);
    let seconds = started.elapsed().as_secs();
    host.api.store().model_checked(one, &came, seconds)?;
    Ok(Checked {
        outcome: came?,
        seconds,
        before: false,
    })
}

/// The models of a version that have all three files. Others are not made for Evoker to check.
fn read_all(host: &Host, id: i64, commit: &str) -> Result<Vec<Model>> {
    let files = crate::git::list(&host.data, id, commit, FOLDER)?;
    models::names(files.iter().map(String::as_str))
        .into_iter()
        .filter(|name| models::files(name).iter().all(|file| files.contains(file)))
        .take(MOST)
        .map(|name| read(host, id, commit, &name))
        .filter(|model| {
            model.as_ref().map_or(true, |model| {
                model.module.len() + model.config.len() + model.broken.len() <= MAX_FILE
            })
        })
        .collect()
}

fn read(host: &Host, id: i64, commit: &str, name: &str) -> Result<Model> {
    let [module, config, broken] = models::files(name)
        .map(|file| crate::git::read(&host.data, id, commit, &format!("{FOLDER}/{file}")));
    Ok(Model {
        name: name.into(),
        module: module?,
        config: config?,
        broken: broken?,
    })
}

/// The files of one that waits, if they are still as they were found.
fn find(host: &Host, one: &ToCheck) -> Result<Model> {
    let model = match one.repository {
        None => own()
            .into_iter()
            .map(|(model, _)| model)
            .find(|model| model.name == one.name),
        Some(id) => Some(read(host, id, crate::git::MAIN, &one.name)?),
    };
    model
        .filter(|model| model.hash() == one.hash)
        .ok_or_else(|| Error::Refused("it changed just now".into()))
}
