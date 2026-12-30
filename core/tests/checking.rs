//! Formal models as the person sees them: found where they are in place, checked by Evoker with the
//! real tool, and kept until they change.

use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;

use evoker::api::Api;
use evoker::caller::Caller;
use evoker::host::Host;
use evoker::models::{Model, Outcome};
use evoker::store::Store;
use serde_json::{Value, json};

const ME: Caller = Caller::Person(1);
const DOOR: &str = "---- MODULE Door ----\nEXTENDS Naturals\nCONSTANTS Max, Locks\nVARIABLE inside\n\
    Init == inside = 0\nNext == \\/ inside < Max /\\ inside' = inside + 1\n        \
    \\/ ~Locks /\\ inside' = Max + 1\nNotFull == inside <= Max\n====\n";

fn door(max: u8) -> Model {
    let config = |locks: &str| {
        format!(
            "INIT Init\nNEXT Next\nCONSTANTS\n  Max = {max}\n  Locks = {locks}\nINVARIANT NotFull\n\
             CHECK_DEADLOCK FALSE\n"
        )
    };
    Model {
        name: "Door".into(),
        module: DOOR.into(),
        config: config("TRUE"),
        broken: config("FALSE"),
        setups: Vec::new(),
    }
}

/// Puts a version of the repository in place, with this model in it.
fn put(host: &Host, repository: i64, model: &Model) {
    let folder = tempfile::tempdir().unwrap();
    let tla = folder.path().join("tla");
    std::fs::create_dir(&tla).unwrap();
    let files = [&model.module, &model.config, &model.broken];
    for (name, text) in evoker::models::files(&model.name).iter().zip(files) {
        std::fs::write(tla.join(name), text).unwrap();
    }
    for (setup, text) in &model.setups {
        std::fs::write(tla.join(format!("{}.{setup}.cfg", model.name)), text).unwrap();
    }
    // Not one for Evoker: it lacks two of the three files.
    std::fs::write(tla.join("Other.cfg"), "INIT Init\n").unwrap();
    evoker::git::put(&host.data, repository, folder.path(), "x").unwrap();
}

async fn seen(host: &Host) -> Value {
    let said = host
        .api
        .ask(
            ME,
            "{ formalModels { nodes { id name rule state inPlace states found repository { name } work { id } } } }",
        )
        .await;
    let said = serde_json::to_value(said).unwrap();
    said["data"]["formalModels"]["nodes"].clone()
}

#[tokio::test]
async fn models_in_place_are_checked_once_and_again_when_they_change() {
    // The tool comes with the development shell.
    assert!(
        option_env!("EVOKER_TLC").is_some_and(|tlc| Path::new(tlc).exists())
            || Command::new("tlc").output().is_ok(),
        "run this in the development shell"
    );
    let data = tempfile::tempdir().unwrap();
    let mut store = Store::open(&data.path().join("evoker.db")).unwrap();
    store.invite("ann").unwrap();
    store.add_agent(&ME, "maker", 1, "opus", None, 4).unwrap();
    let id = store.add_repository(&ME, "core", "club", "x").unwrap();
    evoker::git::ensure(data.path(), id).unwrap();
    let api = Arc::new(Api::new(store, &[]).unwrap());
    let host = Host::new(api.clone(), data.path(), None).unwrap();
    let work = api
        .store()
        .delegate(
            None,
            "Doors",
            "Do it",
            true,
            Some(id),
            Some("maker"),
            None,
            None,
        )
        .unwrap();

    // While an agent makes it, the person sees that it does not hold, and later that it does.
    let made = |outcome| {
        let one = api.store().check_made(work, &door(3), "Never too full");
        api.store()
            .model_checked(&one.unwrap(), &Ok(outcome), 1, None)
    };
    made(Outcome::Fails("a way it breaks".into())).unwrap();
    let there = seen(&host).await;
    assert_eq!(there[0]["state"], "FAILS");
    assert_eq!(there[0]["found"], "a way it breaks");
    assert_eq!(there[0]["inPlace"], false);
    made(Outcome::Holds { states: 77 }).unwrap();

    // It goes in just so, and keeps its rule and what came out.
    put(&host, id, &door(3));
    api.store().stop_work(&ME, work).unwrap();
    let mut known = HashMap::new();
    evoker::checking::look(&host, &mut known).unwrap();
    let there = seen(&host).await;
    let id_of_it = there[0]["id"].clone();
    assert_eq!(
        there[0],
        json!({ "id": id_of_it, "name": "Door", "rule": "Never too full", "state": "HOLDS", "inPlace": true, "states": 77,
                "found": null, "repository": { "name": "club" }, "work": { "id": work.to_string() } })
    );
    // Beside it, Evoker's own, which was really checked.
    assert_eq!(there.as_array().unwrap().len(), 2);
    assert_eq!(there[1]["name"], "Landing");
    assert_eq!(there[1]["state"], "HOLDS", "{there}");
    assert!(there[1]["states"].as_i64().unwrap() > 100);

    // Another version is checked anew, by Evoker itself, and the rule stays.
    put(&host, id, &door(4));
    evoker::checking::look(&host, &mut known).unwrap();
    let there = seen(&host).await;
    assert_eq!(there[0]["states"], 5, "{there}");
    assert_eq!(there[0]["rule"], "Never too full");

    // The very same files are not searched twice, also when other work asks and under another rule.
    let again = api.store().check_made(work, &door(4), "Said anew").unwrap();
    let came = evoker::checking::check(&host, &again, &door(4)).unwrap();
    assert!(came.before);
    assert_eq!(came.outcome, Outcome::Holds { states: 5 });
    let other = api.store().check_made(work, &door(5), "Larger").unwrap();
    assert!(
        !evoker::checking::check(&host, &other, &door(5))
            .unwrap()
            .before
    );
    // Unless the person asks: then it is searched, whatever was noted.
    let all = seen(&host).await;
    let in_place = |one: &&Value| one["name"] == "Door" && one["inPlace"] == true;
    let one = all.as_array().unwrap().iter().find(in_place).unwrap();
    let one = one["id"].as_str().unwrap().parse().unwrap();
    api.store().check_model_again(&ME, one).unwrap();
    let there = api.store().check_made(work, &door(4), "Said anew").unwrap();
    assert!(
        !evoker::checking::check(&host, &there, &door(4))
            .unwrap()
            .before
    );
    api.store().forget_made(work).unwrap();

    // Another setup is found beside it, and only that one is searched.
    let mut more = door(4);
    more.setups = vec![("large".into(), door(9).config)];
    let main = more.parts()[0].1.hash();
    let since = api.store().held_before("Door", &main).unwrap().unwrap().at;
    put(&host, id, &more);
    evoker::checking::look(&host, &mut known).unwrap();
    let there = seen(&host).await;
    assert_eq!(there[0]["state"], "HOLDS", "{there}");
    assert_eq!(there[0]["states"], 5 + 10);
    let still = api.store().held_before("Door", &main).unwrap().unwrap().at;
    assert_eq!(still, since);

    // One that breaks is shown with what the tool found.
    let mut wrong = door(4);
    wrong.config = wrong
        .config
        .replace("Max = 4", "Max = 4\n  \\* no lock")
        .replace("TRUE", "FALSE");
    wrong.broken = wrong.broken.replace("FALSE\nINV", "TRUE\nINV");
    put(&host, id, &wrong);
    evoker::checking::look(&host, &mut known).unwrap();
    let there = seen(&host).await;
    assert_eq!(there[0]["state"], "FAILS");
    assert!(there[0]["found"].as_str().unwrap().contains("NotFull"));
}
