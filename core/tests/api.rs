//! The door, as add-ons and programs meet it.

use std::collections::BTreeSet;

use evoker::add_on::Manifest;
use evoker::api::Api;
use evoker::caller::{Caller, Permission};
use evoker::store::{Outcome, Store};
use serde_json::{Value, json};

const IDEAS: &str = r#"{ "name": "ideas", "api": 0, "stores": { "Idea": {
    "title": "String!", "putAway": "Boolean!", "like": "[Idea!]!", "repository": "Repository" } },
    "wants": [{ "permission": "work.start", "may": "CHANGE", "why": "To build" }] }"#;

fn manifest(text: &str) -> Manifest {
    Manifest::read(text).unwrap()
}

fn add_on(name: &str, allowed: &[Permission]) -> Caller {
    Caller::AddOn {
        program: false,
        name: name.into(),
        allowed: allowed.iter().cloned().collect(),
    }
}

fn api() -> Api {
    let mut store = Store::in_memory().unwrap();
    store
        .add_repository(
            &Caller::Person(1),
            "core",
            "trains",
            "When the next one leaves",
        )
        .unwrap();
    // Work is started only by what is installed, within what the person allowed it.
    let starter = |name: &str| {
        format!(
            r#"{{ "name": "{name}", "api": 0, "wants": [{{ "permission": "work.start", "may": "READ", "why": "x" }}] }}"#
        )
    };
    for text in [IDEAS, &starter("one"), &starter("two")] {
        store.install(&Caller::Person(1), text, 1, "first").unwrap();
    }
    Api::new(store, &[manifest(IDEAS)]).unwrap()
}

async fn ask(api: &Api, caller: &Caller, query: &str) -> (Value, Vec<String>) {
    let response = api.ask(caller.clone(), query).await;
    let errors = response
        .errors
        .iter()
        .map(|error| error.message.clone())
        .collect();
    (response.data.into_json().unwrap(), errors)
}

async fn fine(api: &Api, caller: &Caller, query: &str) -> Value {
    let (data, errors) = ask(api, caller, query).await;
    assert_eq!(errors, Vec::<String>::new(), "{query}");
    data
}

async fn keep(api: &Api, title: &str, like: &str) -> String {
    let query = format!(
        r#"mutation {{ ideas_putIdea(input: {{ title: "{title}", putAway: false, like: [{like}], repository: 1 }}) {{ id }} }}"#
    );
    let ideas = add_on("ideas", &[Permission::RepositoriesRead]);
    fine(api, &ideas, &query).await["ideas_putIdea"]["id"]
        .as_str()
        .unwrap()
        .into()
}

#[tokio::test]
async fn one_query_goes_from_a_repository_to_its_work_and_the_idea_behind_it() {
    let api = api();
    let idea = keep(&api, "Trains", "").await;
    let starter = add_on(
        "ideas",
        &[Permission::WorkStart, Permission::RepositoriesRead],
    );
    fine(&api, &starter, &format!(
        r#"mutation {{ startWork(input: {{ ask: "Build it", may: CHANGE, limitCents: 500, repository: 1,
            about: {{ type: "ideas_Idea", id: {idea} }} }}) {{ id }} }}"#)).await;
    let query = "{ repositories(first: 5) { nodes { name work(first: 3) { nodes { ask state
        about { ... on ideas_Idea { title } } } } } } }";
    let expected = json!({ "repositories": { "nodes": [{ "name": "trains", "work": { "nodes": [
        { "ask": "Build it", "state": "WAITING", "about": { "title": "Trains" } }] } }] } });
    assert_eq!(fine(&api, &Caller::Person(1), query).await, expected);
}

#[tokio::test]
async fn only_a_person_puts_formal_checks_off_also_on_a_page_of_an_add_on() {
    let api = api();
    let (off, on) = (
        "mutation { setChecksLater(later: true) }",
        "mutation { setChecksLater(later: false) }",
    );
    let later =
        async || fine(&api, &Caller::Person(1), "{ checksLater }").await["checksLater"].clone();
    let allowed: BTreeSet<_> = [Permission::ChecksSet, Permission::RepositoriesRead].into();
    let page = add_on(
        "ideas",
        &[Permission::ChecksSet, Permission::RepositoriesRead],
    );
    let program = Caller::AddOn {
        name: "ideas".into(),
        allowed: allowed.clone(),
        program: true,
    };
    let outside = Caller::Program {
        name: "phone".into(),
        allowed,
    };
    let without = add_on(
        "ideas",
        &[Permission::RepositoriesRead, Permission::RulesSet],
    );
    for caller in [
        &program,
        &outside,
        &without,
        &Caller::Agent(None),
        &Caller::Agent(Some(1)),
    ] {
        assert_eq!(ask(&api, caller, off).await.1.len(), 1, "{caller}");
    }
    assert_eq!(later().await, json!(false));
    // Twice changes nothing more, and the person's own switch is the same one.
    fine(&api, &page, off).await;
    fine(&api, &page, off).await;
    assert_eq!(later().await, json!(true));
    assert_eq!(
        fine(&api, &page, "{ checksLater }").await["checksLater"],
        json!(true)
    );
    assert_eq!(ask(&api, &program, on).await.1.len(), 1);
    fine(&api, &Caller::Person(1), on).await;
    assert_eq!(later().await, json!(false));
}

#[tokio::test]
async fn no_way_through_a_query_goes_around_a_permission() {
    let api = api();
    let first = keep(&api, "Secret", "").await;
    keep(&api, "Second", &first).await;
    let starter = add_on(
        "ideas",
        &[Permission::WorkStart, Permission::RepositoriesRead],
    );
    fine(&api, &starter, &format!(
        r#"mutation {{ startWork(input: {{ ask: "Hidden", may: READ, limitCents: 5, repository: 1,
            about: {{ type: "ideas_Idea", id: {first} }} }}) {{ id }} }}"#)).await;

    // Allowed the repositories, and nothing they lead to.
    let nosy = add_on("nosy", &[Permission::RepositoriesRead]);
    let (data, errors) = ask(
        &api,
        &nosy,
        "{ repositories { nodes { name work { nodes { ask } } } } }",
    )
    .await;
    assert_eq!(
        data["repositories"]["nodes"][0],
        json!({ "name": "trains", "work": null })
    );
    assert_eq!(errors, ["the add-on nosy needs the permission work.read"]);

    // Allowed the work, and not the idea behind it.
    let nosy = add_on("nosy", &[Permission::WorkRead]);
    let (data, errors) = ask(
        &api,
        &nosy,
        "{ allWork { nodes { ask repository { name } about { ... on ideas_Idea { title } } } } }",
    )
    .await;
    assert_eq!(
        data["allWork"]["nodes"][0],
        json!({ "ask": "Hidden", "repository": null, "about": null })
    );
    assert_eq!(errors.len(), 2);
    // Whoever looks for its own passes by what belongs to others.
    let own = add_on("one", &[Permission::WorkRead]);
    let query = "{ allWork { nodes { ask about { ... on Repository { id } } } } }";
    let data = fine(&api, &own, query).await;
    assert_eq!(
        data["allWork"]["nodes"][0],
        json!({ "ask": "Hidden", "about": null })
    );

    for query in [
        "{ ideas_ideas { nodes { title } } }",
        "{ ideas_idea(id: 1) { title } }",
        "{ messages { nodes { text } } }",
        "{ agents { nodes { name } } }",
    ] {
        let (data, errors) = ask(&api, &nosy, query).await;
        assert!(
            errors[0].contains("needs the permission"),
            "{query}: {errors:?}"
        );
        assert!(!data.to_string().contains("Secret"), "{query}");
    }

    // An add-on that may read the ideas sees no repository through them.
    let reader = add_on("nosy", &[Permission::Stored("ideas".into())]);
    let (data, errors) = ask(
        &api,
        &reader,
        "{ ideas_ideas { nodes { title repository { name } } } }",
    )
    .await;
    assert_eq!(
        data["ideas_ideas"]["nodes"][1],
        json!({ "title": "Secret", "repository": null })
    );
    assert_eq!(errors.len(), 2);
}

#[tokio::test]
async fn whoever_starts_work_follows_its_own_and_no_other() {
    let api = api();
    let one = add_on("one", &[Permission::WorkStart]);
    let two = add_on("two", &[Permission::WorkStart]);
    let start =
        r#"mutation { startWork(input: { ask: "Mine", may: READ, limitCents: 5 }) { id } }"#;
    fine(&api, &one, start).await;
    let all = "{ allWork { nodes { ask } } }";
    assert_eq!(
        fine(&api, &one, all).await["allWork"]["nodes"],
        json!([{ "ask": "Mine" }])
    );
    assert_eq!(fine(&api, &two, all).await["allWork"]["nodes"], json!([]));
    assert_eq!(
        fine(&api, &two, "{ work(id: 1) { ask } }").await["work"],
        Value::Null
    );
    // It cannot put its work on a repository it does not see.
    let (_, errors) = ask(&api, &two,
        r#"mutation { startWork(input: { ask: "x", may: CHANGE, limitCents: 5, repository: 1 }) { id } }"#).await;
    assert_eq!(errors, ["there is no Repository 1"]);
}

#[tokio::test]
async fn only_an_add_on_changes_what_it_stores() {
    let api = api();
    let id = keep(&api, "Mine", "").await;
    let everything: BTreeSet<_> =
        [Permission::Stored("ideas".into()), Permission::WorkSteer].into();
    for other in [
        add_on("other", &[Permission::Stored("ideas".into())]),
        Caller::Program {
            name: "ideas".into(),
            allowed: everything,
        },
        Caller::Person(1),
    ] {
        for change in [
            format!(
                r#"mutation {{ ideas_putIdea(id: {id}, input: {{ title: "x", putAway: true, like: [] }}) {{ id }} }}"#
            ),
            format!("mutation {{ ideas_removeIdea(id: {id}) }}"),
        ] {
            let (_, errors) = ask(&api, &other, &change).await;
            assert!(errors[0].contains("may not change"), "{errors:?}");
        }
    }
    let ideas = add_on("ideas", &[]);
    let title = format!("{{ ideas_idea(id: {id}) {{ title }} }}");
    assert_eq!(
        fine(&api, &ideas, &title).await["ideas_idea"]["title"],
        "Mine"
    );
    fine(
        &api,
        &ideas,
        &format!("mutation {{ ideas_removeIdea(id: {id}) }}"),
    )
    .await;
    assert_eq!(fine(&api, &ideas, &title).await["ideas_idea"], Value::Null);
}

#[tokio::test]
async fn add_ons_come_and_go_while_it_runs() {
    let api = api();
    keep(&api, "Kept", "").await;
    let person = Caller::Person(1);
    let read = "{ ideas_ideas { nodes { title } } }";
    api.renew(&[]).unwrap();
    assert!(!ask(&api, &person, read).await.1.is_empty());
    let more = r#"{ "name": "recipes", "api": 0, "stores": { "Recipe": { "title": "String!" } } }"#;
    api.renew(&[manifest(IDEAS), manifest(more)]).unwrap();
    assert_eq!(
        fine(&api, &person, read).await["ideas_ideas"]["nodes"],
        json!([{ "title": "Kept" }])
    );
    fine(&api, &person, "{ recipes_recipes { nodes { title } } }").await;
    // One that cannot be added leaves the rest as it was.
    assert!(api.renew(&[manifest(IDEAS), manifest(IDEAS)]).is_err());
    fine(&api, &person, read).await;
}

#[tokio::test]
async fn one_request_may_ask_for_only_so_much() {
    let api = api();
    let mut last = String::new();
    for n in 0..30 {
        last = keep(&api, &format!("Idea {n}"), &last).await;
    }
    let ideas = add_on("ideas", &[]);
    let wide: String = (0..25)
        .map(|n| format!("a{n}: ideas_ideas(first: 100) {{ next }} "))
        .collect();
    assert!(ask(&api, &ideas, &format!("{{ {wide} }}")).await.1[0].contains("ask for less"));
    let deep = format!(
        "{{ ideas_idea(id: {last}) {{ {} title {} }} }}",
        "like { ".repeat(20),
        "}".repeat(20)
    );
    assert!(!ask(&api, &ideas, &deep).await.1.is_empty());
    assert!(
        !ask(&api, &ideas, "{ ideas_ideas(first: 101) { next } }")
            .await
            .1
            .is_empty()
    );

    let mut seen = 0;
    let mut after = "null".to_owned();
    loop {
        let page = fine(
            &api,
            &ideas,
            &format!("{{ ideas_ideas(first: 7, after: {after}) {{ nodes {{ id }} next }} }}"),
        )
        .await;
        seen += page["ideas_ideas"]["nodes"].as_array().unwrap().len();
        match page["ideas_ideas"]["next"].as_str() {
            Some(next) => after = next.into(),
            None => break,
        }
    }
    assert_eq!(seen, 30);
}

#[test]
fn a_manifest_that_could_harm_is_refused() {
    let store = |name: &str, stores: &str| {
        format!(r#"{{ "name": "{name}", "api": 0, "stores": {stores} }}"#)
    };
    for bad in [
        store("Ideas", "{}"),
        store("work", "{}"),
        store("a_b", "{}"),
        store("a", r#"{ "idea": { "x": "Int" } }"#),
        store("a", r#"{ "Idea'; DROP TABLE rows; --": { "x": "Int" } }"#),
        store("a", r#"{ "Idea": { "id": "Int" } }"#),
        store("a", r#"{ "Idea": { "__typename": "String" } }"#),
        store("a", r#"{ "Idea": { "x": "Nothing" } }"#),
        store("a", r#"{ "Idea": { "x": "Repository!" } }"#),
        store(
            "a",
            r#"{ "Idea": { "x": "Int" }, "Ideas": { "x": "Int" } }"#,
        ),
        store(
            "a",
            r#"{ "Idea": { "x": "Int" }, "IdeaPage": { "x": "Int" } }"#,
        ),
        r#"{ "name": "a", "api": 1 }"#.into(),
        r#"{ "name": "a", "api": 0, "cards": [{ "name": "b", "title": "B", "page": "b.html", "was": ["b"] }] }"#.into(),
        r#"{ "name": "a", "api": 0, "cards": [{ "name": "b", "title": "B", "page": "b.html", "many": true, "replaces": "chat" }],
            "wants": [{ "permission": "replace", "why": "x" }] }"#
            .into(),
        r#"{ "name": "a", "api": 0, "wants": [{ "permission": "everything", "why": "x" }] }"#
            .into(),
        r#"{ "name": "a", "api": 0, "wants": [{ "permission": "work.read", "why": " " }] }"#.into(),
    ] {
        assert!(Manifest::read(&bad).is_err(), "{bad}");
    }
}

#[tokio::test]
async fn an_add_on_starts_only_the_work_it_was_allowed() {
    let api = api();
    let one = add_on(
        "one",
        &[Permission::WorkStart, Permission::RepositoriesRead],
    );
    for (input, why) in [
        (
            r#"ask: "a", may: READ, limitCents: 0"#,
            "a spending limit above 0",
        ),
        (
            r#"ask: "a", may: CHANGE, limitCents: 9, repository: 1"#,
            "only start work that reads",
        ),
    ] {
        let query = format!("mutation {{ startWork(input: {{ {input} }}) {{ id }} }}");
        let (_, errors) = ask(&api, &one, &query).await;
        assert!(errors[0].contains(why), "{errors:?}");
    }
    let query = r#"mutation { startWork(input: { ask: "a", may: READ, limitCents: 9, once: "x" }) { id } }"#;
    assert_eq!(fine(&api, &one, query).await, fine(&api, &one, query).await);
}

#[tokio::test]
async fn a_rule_holds_for_all_work_about_a_thing() {
    let api = api();
    let ideas = add_on(
        "ideas",
        &[
            Permission::WorkStart,
            Permission::RulesSet,
            Permission::RepositoriesRead,
        ],
    );
    let idea = keep(&api, "Trains", "").await;
    let about = format!(r#"about: {{ type: "ideas_Idea", id: {idea} }}"#);
    fine(
        &api,
        &ideas,
        &format!("mutation {{ setRule({about}, limitCents: 30, atOnce: 1) }}"),
    )
    .await;
    for _ in 0..2 {
        fine(&api, &ideas, &format!(
            r#"mutation {{ startWork(input: {{ ask: "a", may: READ, limitCents: 25, {about} }}) {{ id }} }}"#)).await;
    }
    {
        let mut store = api.store();
        store
            .add_agent(&Caller::Person(1), "opus", 1, "opus", None, 4)
            .unwrap();
        let due = store.due().unwrap().unwrap();
        let first = store.begin(due).unwrap();
        assert!(store.due().unwrap().is_none(), "one at a time");
        assert!(store.spent(first.id, first.work, 20).unwrap());
        store
            .end(&first, None, None, None, &Outcome::Said("Done".into()))
            .unwrap();

        let due = store.due().unwrap().unwrap();
        let second = store.begin(due).unwrap();
        assert_eq!(second.left_cents, 10, "of 30 in all, 20 are spent");
        assert!(!store.spent(second.id, second.work, 10).unwrap());
        store
            .end(&second, None, None, None, &Outcome::Spent)
            .unwrap();
    }
    let query = "{ work(id: 2) { state answer } questions { nodes { id } } }";
    let data = fine(&api, &Caller::Person(1), query).await;
    assert_eq!(data["work"]["state"], "FAILED");
    assert_eq!(
        data["questions"]["nodes"],
        json!([]),
        "nobody can lift a rule by a yes"
    );
}

#[test]
fn the_persons_limits_keep_new_work_from_starting() {
    let me = Caller::Person(1);
    let mut store = Store::in_memory().unwrap();
    store.add_agent(&me, "opus", 1, "opus", None, 4).unwrap();
    store.add_agent(&me, "gpt", 2, "gpt", None, 4).unwrap();
    for _ in 0..3 {
        store
            .delegate(None, "x", "x", false, None, None, None, None)
            .unwrap();
    }
    let due = store.due().unwrap().unwrap();
    let turn = store.begin(due).unwrap();
    store.spent(turn.id, turn.work, 60).unwrap();

    // Leaving a fifth of the week alone, only the other account goes on.
    let later = i64::MAX / 1000;
    let used = |percent: i64| json!({ "week": { "used": percent, "until": later } });
    store.change_setting(&me, "allowance.keep", "20").unwrap();
    store.saw_allowance(1, &used(79)).unwrap();
    assert_eq!(store.waits().unwrap(), None);
    store.saw_allowance(1, &used(80)).unwrap();
    assert_eq!(store.due().unwrap().unwrap().agent.name, "gpt");

    store.change_setting(&me, "limit.day", "60").unwrap();
    assert!(store.due().unwrap().is_none());
    // An answer in the chat still comes.
    store.say(&me, "Why does nothing start?").unwrap();
    assert!(store.due().unwrap().unwrap().work.is_none());

    for (name, value) in [
        ("limit.day", "0"),
        ("allowance.keep", "100"),
        ("allowance.seen.1", "1"),
    ] {
        assert!(store.change_setting(&me, name, value).is_err(), "{name}");
    }
    store
        .change_setting(&me, "note", "Speak like a pirate")
        .unwrap();
    let due = store.due().unwrap().unwrap();
    assert!(
        store
            .begin(due)
            .unwrap()
            .prompt
            .contains("Speak like a pirate")
    );
}

#[tokio::test]
async fn money_is_the_persons_to_limit_and_not_the_add_ons() {
    let me = Caller::Person(1);
    let api = api();
    let one = add_on("one", &[Permission::WorkStart]);
    let start = |more: &str| {
        format!(
            r#"mutation {{ startWork(input: {{ ask: "a", may: READ {more} }}) {{ limitCents }} }}"#
        )
    };
    // Without a limit of its own, or with a larger one, it gets what the person set for any work.
    for more in ["", ", limitCents: 999999"] {
        let work = fine(&api, &one, &start(more)).await;
        assert_eq!(work["startWork"]["limitCents"], 2500);
    }
    // The person can do without a limit. Then only one that it asks for itself holds.
    let limit = |to: &str| api.store().change_setting(&me, "limit.work", to).unwrap();
    limit("0");
    for (more, held) in [("", json!(null)), (", limitCents: 999999", json!(999_999))] {
        let work = fine(&api, &one, &start(more)).await;
        assert_eq!(work["startWork"]["limitCents"], held);
    }
    limit("");
    let mut store = api.store();
    store.add_agent(&me, "opus", 1, "opus", None, 4).unwrap();
    let due = store.due().unwrap().unwrap();
    let turn = store.begin(due).unwrap();
    // A part of its work counts as well, and waits as well.
    let part = store
        .delegate(turn.work, "x", "x", false, None, None, None, None)
        .unwrap();
    store.spent(turn.id, turn.work, 300).unwrap();
    assert_eq!(store.spent_by_add_on("one").unwrap(), 300);

    assert!(store.limit_add_on(&one, "one", None).is_err());
    assert!(store.limit_add_on(&me, "one", Some(0)).is_err());
    store.limit_add_on(&me, "one", Some(300)).unwrap();
    assert!(store.due().unwrap().is_none());
    // The others go on.
    let mine = store
        .delegate(None, "x", "x", false, None, None, None, None)
        .unwrap();
    assert_eq!(store.due().unwrap().unwrap().work, Some(mine));
    let due = store.due().unwrap().unwrap();
    store.begin(due).unwrap();
    store.limit_add_on(&me, "one", None).unwrap();
    assert!(
        store
            .due()
            .unwrap()
            .unwrap()
            .work
            .is_some_and(|work| work < mine)
    );
    assert!(part < mine);
}

#[test]
fn an_older_manifest_that_names_an_amount_still_reads() {
    let text = r#"{ "name": "a", "api": 0, "wants": [{ "permission": "work.start", "may": "READ", "limitCents": 9, "why": "x" }] }"#;
    assert_eq!(Manifest::read(text).unwrap().work(), Some(false));
}

#[test]
fn files_go_with_a_message_and_on_to_work() {
    let me = Caller::Person(1);
    let mut store = Store::in_memory().unwrap();
    store.add_agent(&me, "a", 1, "sonnet", None, 1).unwrap();
    let file = store.add_file(&me, "../my plan (1).png", 3).unwrap();
    let work = |store: &mut Store| store.delegate(None, "x", "x", false, None, None, None, None);
    assert!(store.check_files(None, &[file]).is_err(), "it was not sent");
    assert!(store.say_with(&me, " ", &[], None).is_err());
    store.say_with(&me, "", &[file], None).unwrap();
    assert!(store.say_with(&me, "again", &[file], None).is_err());

    let due = store.due().unwrap().unwrap();
    let turn = store.begin(due).unwrap();
    assert_eq!(turn.files[0].name, format!("{file}-my_plan__1_.png"));
    assert!(turn.prompt.contains(&turn.files[0].path()));

    let id = work(&mut store).unwrap();
    assert!(store.check_files(Some(id), &[file]).is_err(), "it has none");
    store.check_files(None, &[file]).unwrap();
    store.give_files(id, &[file]).unwrap();
    store.check_files(Some(id), &[file]).unwrap();
    let due = store.due().unwrap().unwrap();
    let turn = store.begin(due).unwrap();
    assert!(turn.work == Some(id) && turn.prompt.contains(&turn.files[0].path()));
}

#[test]
fn an_agent_can_use_another_connector() {
    use evoker::connector::Connector;
    use evoker::runtime::Runtime;
    let folder = tempfile::tempdir().unwrap();
    let mut store = Store::open(&folder.path().join("evoker.db")).unwrap();
    let me = Caller::Person(1);
    let new = |name: &str, key: Option<&str>| Connector {
        id: 0,
        name: name.into(),
        runtime: Runtime::Pi,
        service: Some("openrouter".into()),
        url: None,
        key: key.map(Into::into),
    };
    assert!(store.add_connector(&me, &new("Router", None)).is_err());
    let router = store
        .add_connector(&me, &new("Router", Some("k1")))
        .unwrap();
    assert!(
        store
            .add_connector(&me, &new("Router", Some("k2")))
            .is_err()
    );
    assert!(
        store
            .add_connector(&Caller::Agent(None), &new("Other", Some("k")))
            .is_err()
    );

    let agent = store
        .add_agent(&me, "one", 1, "opus", Some("max"), 1)
        .unwrap();
    store.say(&me, "Hello").unwrap();
    let due = store.due().unwrap().unwrap();
    assert_eq!((due.agent.connector, due.agent.model.as_str()), (1, "opus"));
    store
        .change_agent(
            &me,
            agent,
            "one",
            Some(router),
            "some/model",
            Some("high"),
            1,
            true,
            false,
        )
        .unwrap();
    let due = store.due().unwrap().unwrap();
    assert_eq!(due.agent.connector, router);
    assert_eq!(
        store.connector(router).unwrap().secret(),
        Some(("OPENROUTER_API_KEY", "k1"))
    );

    // One in use stays. Without it, a retired agent gets another of its kind, or does not come back.
    assert!(store.remove_connector(&me, router).is_err());
    store
        .change_agent(&me, agent, "one", None, "some/model", None, 1, false, true)
        .unwrap();
    store.remove_connector(&me, router).unwrap();
    let back =
        |store: &mut Store| store.change_agent(&me, agent, "one", None, "m", None, 1, true, false);
    assert!(back(&mut store).is_err());
    let other = store
        .add_connector(&me, &new("Another", Some("k3")))
        .unwrap();
    back(&mut store).unwrap();
    assert_eq!(store.due().unwrap().unwrap().agent.connector, other);
}

#[tokio::test]
async fn an_add_on_says_what_waits_in_it() {
    let api = api();
    let ideas = add_on("ideas", &[Permission::Notify]);
    let me = Caller::Person(1);
    let set = |needs: &str| format!("mutation {{ setNeeds(needs: [{needs}]) }}");
    let (one, two) = (
        r#"{ key: "a", title: "Trains", text: "The money is used up", page: "/idea/1", does: "Raise it" }"#,
        r#"{ key: "b", title: "Walks", page: "/idea/2", tell: false }"#,
    );
    api.store().news().unwrap();
    let both = set(&format!("{one}, {two}"));
    assert_eq!(fine(&api, &ideas, &both).await["setNeeds"], true);
    assert_eq!(
        fine(&api, &ideas, &both).await["setNeeds"],
        false,
        "said again, it is the same"
    );
    let query = "{ needs { title text page does addOn work { id } } }";
    assert_eq!(
        fine(&api, &me, query).await["needs"][1],
        json!({ "title": "Trains", "text": "The money is used up", "page": "/add-on/ideas/idea/1",
            "does": "Raise it", "addOn": "ideas", "work": null })
    );
    // The person is told of what is new, and only of what is to be told.
    let news = api.store().news().unwrap();
    assert_eq!(news.len(), 1);
    assert_eq!((news[0].kind, news[0].title.as_str()), ("needs", "Trains"));

    // It is a list: what is left out waits no more.
    fine(&api, &ideas, &set(two)).await;
    let left = fine(&api, &me, "{ needs { title does } }").await;
    assert_eq!(left["needs"], json!([{ "title": "Walks", "does": "Open" }]));

    // Nobody says it for another, or without being allowed to.
    for (caller, why) in [
        (add_on("ideas", &[]), "needs the permission notify"),
        (me.clone(), "only an add-on"),
    ] {
        let (_, errors) = ask(&api, &caller, &both).await;
        assert!(errors[0].contains(why), "{errors:?}");
    }
    let (_, errors) = ask(&api, &ideas, &set(&format!("{one}, {one}"))).await;
    assert!(errors[0].contains("two things"), "{errors:?}");
    let (data, errors) = ask(&api, &ideas, "{ needs { title } }").await;
    assert!(errors[0].contains("work.read") && data["needs"].is_null());

    api.store().uninstall(&me, "ideas", false).unwrap();
    assert_eq!(api.store().all_needs(&me).unwrap(), []);
}

#[tokio::test]
async fn home_shows_what_goes_on_as_it_is() {
    let api = api();
    api.store()
        .add_agent(&Caller::Person(1), "opus", 1, "opus", None, 4)
        .unwrap();
    let may = [Permission::Notify, Permission::WorkStart];
    let (ideas, me) = (add_on("ideas", &may), Caller::Person(1));
    let set = |going: &str| format!("mutation {{ setGoing(going: [{going}]) }}");
    let one = r#"{ key: "a", title: "Trains", text: "Tickets", page: "/idea/1", done: 1, of: 3,
        about: [{ type: "ideas_Idea", id: 1 }] }"#;
    let two = r#"{ key: "b", title: "Walks", page: "/idea/2", needs: true }"#;
    let both = set(&format!("{one}, {two}"));
    assert_eq!(fine(&api, &ideas, &both).await["setGoing"], true);
    assert_eq!(fine(&api, &ideas, &both).await["setGoing"], false);

    // The add-on says what it is and how far. How it stands comes from the work about it.
    let all = "{ going { title text state done of atWork spentCents page addOn work { id } } }";
    let trains = |state: &str, at_work: i64, spent: i64| {
        json!({ "title": "Trains", "text": "Tickets", "state": state, "done": 1, "of": 3, "atWork": at_work,
            "spentCents": spent, "page": "/add-on/ideas/idea/1", "addOn": "ideas", "work": null })
    };
    let read = fine(&api, &me, all).await;
    assert_eq!(read["going"][0], trains("WAITING", 0, 0));
    assert_eq!(read["going"][1]["state"], "NEEDS_YOU");
    assert_eq!(read["going"][1]["done"], Value::Null);
    let start = async |id: i64| -> i64 {
        let query = format!(
            r#"mutation {{ startWork(input: {{ title: "Look", ask: "Look", may: READ, about: {{ type: "ideas_Idea", id: {id} }} }}) {{ id }} }}"#
        );
        let made = fine(&api, &ideas, &query).await;
        made["startWork"]["id"].as_str().unwrap().parse().unwrap()
    };
    let (mine, that) = (keep(&api, "Trains", "").await, keep(&api, "More", "").await);
    assert_eq!((mine.as_str(), that.as_str()), ("1", "2"));
    let (its, other) = (start(1).await, start(2).await);
    for _ in 0..2 {
        let mut store = api.store();
        let due = store.due().unwrap().unwrap();
        store.begin(due).unwrap();
    }
    let read = fine(&api, &me, all).await;
    assert_eq!(read["going"][0], trains("WORKING", 1, 0));
    // Work that belongs to none of it is there as itself.
    assert_eq!(read["going"][2]["work"]["id"], other.to_string());
    assert_eq!(read["going"][2]["state"], "WORKING");
    assert_eq!(read["going"].as_array().unwrap().len(), 3);
    api.store().stop_work(&me, other).unwrap();
    api.store().stop_work(&me, its).unwrap();
    assert_eq!(
        fine(&api, &me, all).await["going"][0],
        trains("WAITING", 0, 0)
    );

    // Nobody says it for another, claims more than there is, or without being allowed to.
    for (caller, going, why) in [
        (&add_on("ideas", &[]), one, "needs the permission notify"),
        (&me, one, "only an add-on"),
        (
            &ideas,
            r#"{ key: "a", title: "T", page: "/", done: 4, of: 3 }"#,
            "how far",
        ),
        (
            &ideas,
            r#"{ key: "a", title: "T", page: "/", done: 4 }"#,
            "how far",
        ),
        (
            &ideas,
            r#"{ key: "a", title: "T", page: "/", about: [{ type: "other_X", id: 1 }] }"#,
            "own",
        ),
        (
            &ideas,
            r#"{ key: "a", title: "T", page: "x" }"#,
            "must begin with /",
        ),
        (&ideas, &format!("{one}, {one}"), "two things"),
    ] {
        let (_, errors) = ask(&api, caller, &set(going)).await;
        assert!(errors[0].contains(why), "{errors:?}");
    }
    let (data, errors) = ask(&api, &ideas, all).await;
    assert!(errors[0].contains("work.read") && data["going"].is_null());

    assert_eq!(fine(&api, &ideas, &set("")).await["setGoing"], true);
    assert_eq!(api.store().all_going(&me).unwrap(), []);
}

#[tokio::test]
async fn all_work_on_a_thing_draws_from_one_limit_and_asks_once() {
    let me = Caller::Person(1);
    let api = api();
    let may = [
        Permission::WorkStart,
        Permission::RulesSet,
        Permission::RepositoriesRead,
    ];
    let page = add_on("ideas", &may);
    let program = Caller::AddOn {
        program: true,
        name: "ideas".into(),
        allowed: may.iter().cloned().collect(),
    };
    let idea = keep(&api, "Trains", "").await;
    let of = format!(r#"{{ type: "ideas_Idea", id: {idea} }}"#);
    let start = format!(
        r#"mutation {{ startWork(input: {{ ask: "a", may: READ, paidBy: {of} }}) {{ limitCents }} }}"#
    );
    let (_, wrong) = ask(&api, &program, &start).await;
    assert!(wrong[0].contains("setLimit"), "{wrong:?}");
    let set = |more: &str| format!("mutation {{ setLimit(of: {of} {more}) }}");
    let of_all = async || {
        fine(&api, &page, "{ limits { type id limitCents spentCents } }").await["limits"][0].clone()
    };
    fine(&api, &program, &set("limitCents: 100, beforeCents: 40")).await;
    // What a program chose does not lift what the person lets one piece of work cost.
    for _ in 0..3 {
        let work = fine(&api, &program, &start).await;
        assert_eq!(work["startWork"]["limitCents"], 2500);
    }
    let begin = || {
        let mut store = api.store();
        let due = store.due().unwrap().expect("something is due");
        store.begin(due).unwrap()
    };
    let spend = |turn: &evoker::store::Turn, cents: i64| {
        api.store().spent(turn.id, turn.work, cents).unwrap()
    };
    let end = |turn: &evoker::store::Turn, outcome: &Outcome| {
        api.store().end(turn, None, None, None, outcome).unwrap();
    };
    api.store()
        .add_agent(&me, "opus", 1, "opus", None, 4)
        .unwrap();
    let (one, two, three) = (begin(), begin(), begin());
    assert_eq!(one.left_cents, 60, "of 100, 40 were spent before");
    assert!(spend(&one, 30));
    assert!(!spend(&two, 30), "together they reach it");
    end(&two, &Outcome::Spent);
    assert!(!spend(&one, 31));
    end(&one, &Outcome::Spent);
    let asked = "{ questions { nodes { id text limitCents spentCents } } }";
    let all = fine(&api, &me, asked).await["questions"]["nodes"].clone();
    assert_eq!(all.as_array().unwrap().len(), 1, "one limit, one question");
    assert_eq!(all[0]["limitCents"], 100);
    assert_eq!(all[0]["spentCents"], 101);
    let text = all[0]["text"].as_str().unwrap();
    assert!(
        text.ends_with("limit of $1.00. May it spend $1.00 more?"),
        "{text}"
    );
    let question = |all: &Value| all[0]["id"].as_str().unwrap().parse::<i64>().unwrap();

    // The answer holds for all of them, also for the one that was not told of any limit yet.
    api.store().answer(&me, question(&all), "3").unwrap();
    assert_eq!(of_all().await["limitCents"], 300);
    assert!(spend(&three, 100));
    let (one, two) = (begin(), begin());
    assert_eq!((one.left_cents, two.left_cents), (99, 99));

    // Its program does not change what the person chose. They do, on its page, and then nothing waits for an answer.
    assert!(!spend(&three, 199));
    end(&three, &Outcome::Spent);
    fine(&api, &program, &set("limitCents: 100")).await;
    assert_eq!(of_all().await["limitCents"], 300);
    fine(&api, &page, &set("")).await;
    assert_eq!(of_all().await["limitCents"], json!(null));
    let waiting = fine(&api, &me, "{ needs { id } }").await;
    assert_eq!(waiting["needs"], json!([]));
    // Without a limit, what one piece of work may cost does not hold either.
    let three = begin();
    assert!(spend(&three, 1_000_000));
    let work = fine(&api, &program, &start).await;
    assert_eq!(work["startWork"]["limitCents"], json!(null));

    // What comes back begins to count anew, and keeps what the person chose.
    for turn in [&one, &two, &three] {
        end(turn, &Outcome::Said("Done".into()));
    }
    let last = begin();
    end(&last, &Outcome::Said("Done".into()));
    fine(&api, &page, &set("limitCents: 50")).await;
    fine(&api, &program, &set("anew: true")).await;
    let now = of_all().await;
    assert_eq!(
        (&now["limitCents"], &now["spentCents"]),
        (&json!(50), &json!(0))
    );

    // No ends all of it.
    for _ in 0..2 {
        fine(&api, &program, &start).await;
    }
    let turn = begin();
    assert!(!spend(&turn, 50));
    end(&turn, &Outcome::Spent);
    let all = fine(&api, &me, asked).await["questions"]["nodes"].clone();
    api.store().answer(&me, question(&all), "No").unwrap();
    let open = fine(&api, &me, "{ allWork(first: 2) { nodes { state } } }").await;
    assert_eq!(
        open["allWork"]["nodes"],
        json!([{ "state": "STOPPED" }, { "state": "STOPPED" }])
    );

    // Another add-on has nothing to say about it.
    let other = add_on("one", &may);
    let (_, wrong) = ask(&api, &other, &set("limitCents: 1")).await;
    assert!(!wrong.is_empty());
}

#[tokio::test]
async fn no_limit_in_settings_lifts_all_that_the_person_did_not_choose() {
    let me = Caller::Person(1);
    let api = api();
    let may = [
        Permission::WorkStart,
        Permission::RulesSet,
        Permission::RepositoriesRead,
    ];
    let page = add_on("ideas", &may);
    let program = Caller::AddOn {
        program: true,
        name: "ideas".into(),
        allowed: may.iter().cloned().collect(),
    };
    api.store()
        .add_agent(&me, "opus", 1, "opus", None, 4)
        .unwrap();
    let mut things = Vec::new();
    for (caller, name) in [(&program, "Trains"), (&page, "Ships")] {
        let of = format!(
            r#"{{ type: "ideas_Idea", id: {} }}"#,
            keep(&api, name, "").await
        );
        fine(
            &api,
            caller,
            &format!("mutation {{ setLimit(of: {of}, limitCents: 100) }}"),
        )
        .await;
        things.push(format!(
            r#"mutation {{ startWork(input: {{ ask: "a", may: READ, paidBy: {of} }}) {{ limitCents }} }}"#
        ));
        fine(&api, &program, things.last().unwrap()).await;
    }
    for _ in 0..2 {
        let mut store = api.store();
        let due = store.due().unwrap().unwrap();
        let turn = store.begin(due).unwrap();
        assert!(!store.spent(turn.id, turn.work, 100).unwrap());
        store.end(&turn, None, None, None, &Outcome::Spent).unwrap();
    }
    let open = async || {
        fine(&api, &me, "{ needs { id } }").await["needs"]
            .as_array()
            .unwrap()
            .len()
    };
    let limits = async || {
        let all = fine(&api, &page, "{ usualLimitCents limits { limitCents } }").await;
        (
            all["usualLimitCents"].clone(),
            all["limits"][0]["limitCents"].clone(),
            all["limits"][1]["limitCents"].clone(),
        )
    };
    assert_eq!(open().await, 2);
    assert_eq!(limits().await, (json!(2500), json!(100), json!(100)));

    api.store().change_setting(&me, "limit.work", "0").unwrap();
    assert_eq!(limits().await, (json!(null), json!(null), json!(100)));
    assert_eq!(open().await, 1, "the one they chose still asks");
    let mut store = api.store();
    let due = store.due().unwrap().expect("the other goes on");
    let turn = store.begin(due).unwrap();
    assert!(store.spent(turn.id, turn.work, 1_000_000).unwrap());
}
