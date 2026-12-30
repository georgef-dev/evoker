//! Checks the formal models that are in place in the person's repositories, and Evoker's own: each
//! once, and again when it changed. The same setup of the same model is never searched twice. What an agent has checked while it makes one comes through its
//! tool `check_model`, and is noted in the same place.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};

use crate::error::{Error, Result, refused};
use crate::host::Host;
use crate::models::{self, FOLDER, Model, Outcome, Place};
use crate::store::ToCheck;

const LOOK_EVERY: Duration = Duration::from_secs(5);
/// How long an agent waits for a search. After that it goes on with its work and is told later.
pub const PATIENCE: Duration = Duration::from_secs(20);
/// The setting with which a person puts the checks off.
pub const LATER: &str = "models.later";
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
            setups: Vec::new(),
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
    // What is in place stays noted, and is checked once the person wants it again.
    while !host.is_resting() && !store().models_later()? {
        let Some(next) = store().next_model()? else {
            break;
        };
        match find(host, &next) {
            // It is noted when it cannot be checked here, and the others go on.
            Ok(model) => drop(check(host, &next, &model)),
            Err(error) => store().model_checked(&next, &Err(error), 0, None)?,
        }
    }
    Ok(())
}

/// What came of a check.
pub struct Checked {
    pub outcome: Outcome,
    /// How long the searches took, also those of before.
    pub seconds: u64,
    /// It was these very files before, and nothing had to be searched.
    pub before: bool,
}

/// Checks a model and notes what came out. A setup that Evoker saw hold before counts.
pub fn check(host: &Host, one: &ToCheck, model: &Model) -> Result<Checked> {
    // What is known already takes no place in the line.
    let _seat = match is_known(host, model)? {
        true => None,
        false => Some(Seat::take(&one.hash)),
    };
    let (came, seconds, at) = each_setup(host, model);
    host.api
        .store()
        .model_checked(one, &came, seconds, at.as_deref())?;
    Ok(Checked {
        outcome: came?,
        seconds,
        before: at.is_some(),
    })
}

fn is_known(host: &Host, model: &Model) -> Result<bool> {
    for (_, part) in model.parts() {
        if host
            .api
            .store()
            .held_before(&part.name, &part.hash())?
            .is_none()
        {
            return Ok(false);
        }
    }
    Ok(true)
}

/// A few searches run at a time, each on two cores, so that the agents have some left. Two never search the
/// same files: the second waits, and then has the answer.
struct Seat(String);

static SEATS: (Mutex<Option<HashSet<String>>>, Condvar) = (Mutex::new(None), Condvar::new());

impl Seat {
    fn take(hash: &str) -> Seat {
        let cores = std::thread::available_parallelism().map_or(1, usize::from);
        let most = (cores / 4).clamp(1, 4);
        let (seats, freed) = &SEATS;
        let mut taken = seats.lock().unwrap_or_else(PoisonError::into_inner);
        loop {
            let now = taken.get_or_insert_default();
            if now.len() < most && now.insert(hash.to_owned()) {
                return Seat(hash.to_owned());
            }
            taken = freed.wait(taken).unwrap_or_else(PoisonError::into_inner);
        }
    }
}

impl Drop for Seat {
    fn drop(&mut self) {
        let (seats, freed) = &SEATS;
        let mut taken = seats.lock().unwrap_or_else(PoisonError::into_inner);
        taken.get_or_insert_default().remove(&self.0);
        freed.notify_all();
    }
}

/// What agents had checked, by their work and the name of the model.
pub type Sought = Mutex<HashMap<(i64, String), Search>>;

/// Whether the model holds, and what to tell the agent.
type Came = Mutex<Option<(bool, String)>>;

/// One that runs, or came to an end the agent does not know of yet.
#[derive(Clone)]
pub struct Search {
    hash: String,
    came: Arc<(Came, Condvar)>,
}

impl Search {
    fn now(&self) -> Option<(bool, String)> {
        let came = self.came.0.lock().unwrap_or_else(PoisonError::into_inner);
        came.clone()
    }
}

/// Has a model checked that an agent makes. The answer comes at once if it is there within `patience`. If not, the agent
/// goes on with its work, and `news` has it later.
pub fn seek(
    host: &Arc<Host>,
    work: i64,
    model: Model,
    shows: &str,
    patience: Duration,
) -> Result<String> {
    {
        let store = host.api.store();
        if store.models_later()? && !store.needs(work)?.proof.iter().any(|kind| kind == "MODEL") {
            return Ok("The person has put formal checks off for now, so this was not searched. Go on with your work \
                       and write no more models. Those in `tla` stay there, and are checked when the person wants \
                       it. Say with `prove` that this one was not checked."
                .into());
        }
    }
    let hash = model.hash();
    let key = (work, model.name.clone());
    let search = {
        let mut sought = host.sought.lock().unwrap_or_else(PoisonError::into_inner);
        match sought.get(&key).filter(|search| search.hash == hash) {
            Some(search) => search.clone(),
            None => {
                let search = Search {
                    hash,
                    came: Arc::default(),
                };
                let one = host.api.store().check_made(work, &model, shows)?;
                let (host, shows, running) = (host.clone(), shows.to_owned(), search.clone());
                std::thread::spawn(move || {
                    let came = match search_one(&host, work, &one, &model, &shows) {
                        Ok(said) => (true, said),
                        Err(error) => (false, error.to_string()),
                    };
                    let (place, told) = &*running.came;
                    *place.lock().unwrap_or_else(PoisonError::into_inner) = Some(came);
                    told.notify_all();
                });
                sought.insert(key.clone(), search.clone());
                search
            }
        }
    };
    let (place, told) = &*search.came;
    let waiting = place.lock().unwrap_or_else(PoisonError::into_inner);
    let came = told
        .wait_timeout_while(waiting, patience, |came| came.is_none())
        .unwrap_or_else(PoisonError::into_inner)
        .0
        .clone();
    let Some((holds, said)) = came else {
        return Ok(format!(
            "{} is still being searched, or waits for a place. Do not wait for it: go on with your work now. You are told here \
             what came out as soon as it is there, and it is noted as proof if it holds.",
            key.1
        ));
    };
    forget(host, &key, &search);
    if holds { Ok(said) } else { refused(said) }
}

fn forget(host: &Host, key: &(i64, String), search: &Search) {
    let mut sought = host.sought.lock().unwrap_or_else(PoisonError::into_inner);
    // The model may be another by now.
    if sought
        .get(key)
        .is_some_and(|now| Arc::ptr_eq(&now.came, &search.came))
    {
        sought.remove(key);
    }
}

/// What came out since the agent went on, once: whether each holds, and what to tell.
pub fn news(host: &Host, work: i64) -> Vec<(bool, String)> {
    let mut sought = host.sought.lock().unwrap_or_else(PoisonError::into_inner);
    let done: Vec<_> = sought
        .iter()
        .filter(|((of, _), _)| *of == work)
        .filter_map(|(key, search)| Some((key.clone(), search.now()?)))
        .collect();
    done.into_iter()
        .map(|(key, came)| {
            sought.remove(&key);
            came
        })
        .collect()
}

/// Whether something of this work is still searched.
pub fn is_open(host: &Host, work: i64) -> bool {
    let sought = host.sought.lock().unwrap_or_else(PoisonError::into_inner);
    sought
        .iter()
        .any(|((of, _), search)| *of == work && search.now().is_none())
}

/// Checks one, notes the proof, and says it in words.
fn search_one(host: &Host, work: i64, one: &ToCheck, model: &Model, shows: &str) -> Result<String> {
    let came = check(host, one, model)?;
    let states = match came.outcome {
        Outcome::Holds { states } => states,
        Outcome::Fails(why) => return refused(why),
    };
    let setups = match model.setups.len() {
        0 => String::new(),
        more => {
            let names: Vec<_> = model.setups.iter().map(|(name, _)| name.as_str()).collect();
            format!(
                " of its {} setups (its main one, {})",
                more + 1,
                names.join(", ")
            )
        }
    };
    let found = format!(
        "The model {} holds in each of {states} states{setups}, and fails with its protection left out.",
        model.name
    );
    host.api
        .store()
        .prove(work, shows, "MODEL", Some(true), &found)?;
    let mut said = format!("{found} Noted as proof.");
    if came.before {
        said += " Evoker had checked these very files before, so nothing was searched again.";
    }
    if came.seconds > models::LONG {
        said += &format!(
            " The search took {} seconds, which is long. Unless the rule needs this size, make it smaller, as `guide` \
             with about: model says. If it does need it, say why in a comment.",
            came.seconds
        );
    }
    Ok(said)
}

/// Goes through the setups until one fails. The time is there when each was known, and is that of the last search.
fn each_setup(host: &Host, model: &Model) -> (Result<Outcome>, u64, Option<String>) {
    if let Err(why) = models::well_formed(model) {
        return (Ok(Outcome::Fails(why)), 0, None);
    }
    let (mut states, mut seconds) = (0, 0);
    let mut last = Some(String::new());
    for (setup, part) in model.parts() {
        let hash = part.hash();
        match host.api.store().held_before(&part.name, &hash) {
            Ok(Some(held)) => {
                states += held.states;
                seconds += held.seconds;
                last = last.map(|last| last.max(held.at));
                continue;
            }
            Ok(None) => {}
            Err(error) => return (Err(error), seconds, None),
        }
        last = None;
        let started = Instant::now();
        let came = models::check_part(setup, &part, Place::Boxed);
        let took = started.elapsed().as_secs();
        seconds += took;
        let Ok(Outcome::Holds { states: found }) = came else {
            return (came, seconds, None);
        };
        states += found;
        if let Err(error) = host.api.store().note_held(&part.name, &hash, found, took) {
            return (Err(error), seconds, None);
        }
    }
    (Ok(Outcome::Holds { states }), seconds, last)
}

/// The models of a version that have all three files. Others are not made for Evoker to check.
fn read_all(host: &Host, id: i64, commit: &str) -> Result<Vec<Model>> {
    let files = crate::git::list(&host.data, id, commit, FOLDER)?;
    models::names(files.iter().map(String::as_str))
        .into_iter()
        .filter(|name| models::files(name).iter().all(|file| files.contains(file)))
        .take(MOST)
        .map(|name| read(host, id, commit, &name, &files))
        .filter(|model| {
            model.as_ref().map_or(true, |model| {
                let setups = model.setups.iter().map(|(_, config)| config.len());
                model.module.len() + model.config.len() + model.broken.len() + setups.sum::<usize>()
                    <= MAX_FILE
            })
        })
        .collect()
}

fn read(host: &Host, id: i64, commit: &str, name: &str, files: &[String]) -> Result<Model> {
    let [module, config, broken] = models::files(name)
        .map(|file| crate::git::read(&host.data, id, commit, &format!("{FOLDER}/{file}")));
    Ok(Model {
        name: name.into(),
        module: module?,
        config: config?,
        broken: broken?,
        setups: models::setups(name, files.iter().map(String::as_str))
            .into_iter()
            .map(|(setup, file)| {
                let text = crate::git::read(&host.data, id, commit, &format!("{FOLDER}/{file}"))?;
                Ok((setup, text))
            })
            .collect::<Result<_>>()?,
    })
}

/// The files of one that waits, if they are still as they were found.
fn find(host: &Host, one: &ToCheck) -> Result<Model> {
    let model = match one.repository {
        None => own()
            .into_iter()
            .map(|(model, _)| model)
            .find(|model| model.name == one.name),
        Some(id) => {
            let files = crate::git::list(&host.data, id, crate::git::MAIN, FOLDER)?;
            Some(read(host, id, crate::git::MAIN, &one.name, &files)?)
        }
    };
    model
        .filter(|model| model.hash() == one.hash)
        .ok_or_else(|| Error::Refused("it changed just now".into()))
}
