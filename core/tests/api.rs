//! The door, as add-ons and programs meet it.

use std::collections::BTreeSet;

use evoker::add_on::Manifest;
use evoker::api::Api;
use evoker::caller::{Caller, Permission};
use evoker::store::Store;
use serde_json::{Value, json};

const IDEAS: &str = r#"{ "name": "ideas", "api": 0, "stores": { "Idea": {
    "title": "String!", "putAway": "Boolean!", "like": "[Idea!]!", "repository": "Repository" } } }"#;

fn manifest(text: &str) -> Manifest {
    Manifest::read(text).unwrap()
}

fn add_on(name: &str, allowed: &[Permission]) -> Caller {
    Caller::AddOn {
        name: name.into(),
        allowed: allowed.iter().cloned().collect(),
    }
}

fn api() -> Api {
    let mut store = Store::in_memory().unwrap();
    store
        .add_repository(&Caller::Person(1), "trains", "When the next one leaves")
        .unwrap();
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
    let mut api = api();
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
        r#"{ "name": "a", "api": 0, "wants": [{ "permission": "everything", "why": "x" }] }"#
            .into(),
        r#"{ "name": "a", "api": 0, "wants": [{ "permission": "work.read", "why": " " }] }"#.into(),
    ] {
        assert!(Manifest::read(&bad).is_err(), "{bad}");
    }
}
