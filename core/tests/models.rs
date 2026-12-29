//! Evoker's own rules as formal models, in `tla/`: each holds, and a rule fails as soon as any one of its
//! protections is left out.

use std::path::Path;

use evoker::models::{Model, Outcome, Place, can_fail, check, read};

/// The model with one of its protections left out, for each that it has.
fn without_one(model: &Model) -> Vec<(String, Model)> {
    let on = |line: &&str| line.trim_end().ends_with("= TRUE");
    let all: Vec<&str> = model.config.lines().filter(on).collect();
    all.into_iter()
        .map(|line| {
            let broken = model
                .config
                .replace(line, &line.replace("= TRUE", "= FALSE"));
            let name = line.split('=').next().unwrap_or_default().trim().to_owned();
            (
                name,
                Model {
                    broken,
                    ..model.clone()
                },
            )
        })
        .collect()
}

fn holds_and_needs_each(model: &Model) {
    let all = without_one(model);
    assert!(!all.is_empty(), "{} has no protection", model.name);
    // As it is kept: every rule holds, and one fails with what its own file leaves out.
    match check(model, Place::Here).unwrap() {
        Outcome::Holds { states } => println!("{}: {states} states", model.name),
        Outcome::Fails(why) => panic!("{why}"),
    }
    for (name, without) in all {
        if without.broken.trim() != model.broken.trim()
            && let Err(why) = can_fail(&without, Place::Here).unwrap()
        {
            panic!("without {name}: {why}");
        }
    }
}

#[test]
fn each_model_holds_and_needs_all_its_protections() {
    let models = read(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tla")).unwrap();
    assert!(models.len() >= 6);
    // Two at a time, so that the computer can do something else as well.
    let (some, others) = models.split_at(models.len() / 2);
    std::thread::scope(|scope| {
        for half in [some, others] {
            scope.spawn(|| half.iter().for_each(holds_and_needs_each));
        }
    });
}
