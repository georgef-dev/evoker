//! Chats about one thing: what the person says there, or in the main chat about it, and who hears it.

use evoker::caller::{Caller, Permission};
use evoker::store::{Before, OpenThread, Outcome, Store, Turn};
use serde_json::{Value, json};

const ME: Caller = Caller::Person(1);

fn notes() -> Caller {
    Caller::AddOn {
        name: "notes".into(),
        allowed: [Permission::Threads].into(),
        program: true,
    }
}

fn store() -> Store {
    let mut store = Store::in_memory().unwrap();
    store.add_agent(&ME, "maker", 1, "opus", None, 9).unwrap();
    store
}

fn about(thing: i64) -> OpenThread {
    OpenThread {
        about: ("notes_Note".into(), thing),
        title: format!("Note {thing}"),
        page: format!("/note/{thing}"),
        agent: None,
        knows: "It is about the garden.".into(),
        from_chat: false,
        before: Vec::new(),
    }
}

fn open(store: &mut Store, thing: i64) -> i64 {
    store.open_thread(&notes(), &about(thing)).unwrap()
}

fn turn(store: &mut Store) -> Turn {
    let due = store.due().unwrap().expect("something is due");
    store.begin(due).unwrap()
}

fn say(store: &mut Store, thread: Option<i64>, text: &str) -> i64 {
    store.say_with(&ME, text, &[], thread).unwrap()
}

fn answer(store: &mut Store, turn: &Turn, text: &str) {
    let said = Outcome::Said(text.into());
    store.end(turn, None, None, None, &said).unwrap();
}

/// What is said in a thread, or the chat, oldest first.
fn said(store: &Store, thread: Option<i64>) -> Vec<Value> {
    let shapes = evoker::shape::core();
    let shape = shapes.iter().find(|one| one.name == "Message").unwrap();
    let leading = thread.map(|id| ("thread", id));
    let mut all = store.page(&ME, shape, leading, None, 50).unwrap();
    all.reverse();
    all.into_iter().map(|(_, row)| Value::Object(row)).collect()
}

fn texts(store: &Store, thread: Option<i64>) -> Vec<String> {
    let all = said(store, thread);
    all.iter()
        .map(|one| one["text"].as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn what_is_said_in_the_chat_about_a_thing_is_in_its_thread_word_for_word() {
    let mut store = store();
    let thread = open(&mut store, 1);
    say(&mut store, None, "The roses should be white,  not RED!");
    let lead = turn(&mut store);
    assert_eq!((lead.work, lead.thread), (None, None));
    assert!(lead.prompt.contains(&format!("{thread}: Note 1")));
    store
        .pass_on(lead.id, thread, &[], Some("They mean the bed by the gate."))
        .unwrap();
    // A second time it is there already.
    assert!(store.pass_on(lead.id, thread, &[], None).is_err());
    answer(&mut store, &lead, "I passed it on.");

    // The person sees where it went.
    let chat = said(&store, None);
    assert_eq!(chat.len(), 2);
    assert_eq!(
        chat[1]["did"],
        json!([{ "text": "Passed on to “Note 1”", "open": "/add-on/notes/note/1" }])
    );

    // The one who leads the thread hears their words, and answers there.
    let there = turn(&mut store);
    assert_eq!((there.work, there.thread), (None, Some(thread)));
    for words in [
        "It is about the garden.",
        "The roses should be white,  not RED!",
        "They mean the bed by the gate.",
    ] {
        assert!(there.prompt.contains(words), "{}", there.prompt);
    }
    answer(&mut store, &there, "White it is.");
    assert!(store.due().unwrap().is_none(), "all is answered");
    let kept = said(&store, Some(thread));
    assert_eq!(kept[1]["text"], "The roses should be white,  not RED!");
    assert_eq!(kept[1]["by"], "person:1");
    assert_eq!(kept[1]["fromChat"], true);
    assert_eq!(kept[2]["text"], "White it is.");
    assert_eq!(texts(&store, None).len(), 2, "the chat has only its own");
}

#[test]
fn a_thread_and_the_chat_are_answered_apart_and_at_the_same_time() {
    let mut store = store();
    let (one, two) = (open(&mut store, 1), open(&mut store, 2));
    say(&mut store, Some(one), "First");
    say(&mut store, Some(two), "Second");
    say(&mut store, None, "Third");
    let turns = [turn(&mut store), turn(&mut store), turn(&mut store)];
    assert_eq!(
        turns.each_ref().map(|t| t.thread),
        [None, Some(one), Some(two)]
    );
    assert!(store.due().unwrap().is_none());
    assert!(turns[1].prompt.contains("First") && !turns[1].prompt.contains("Second"));
    assert!(!turns[0].prompt.contains("] First"));

    // What comes while it answers is answered after, and what was cut off is answered again.
    say(&mut store, Some(one), "And this");
    answer(&mut store, &turns[1], "One");
    let next = turn(&mut store);
    assert_eq!(next.thread, Some(one));
    store.recover().unwrap();
    assert_eq!(turn(&mut store).thread, None);
    let again = [turn(&mut store).thread, turn(&mut store).thread];
    assert_eq!(again, [Some(one), Some(two)]);
}

#[test]
fn a_new_thread_begins_with_what_was_said_and_waits_for_the_next_word() {
    let mut store = store();
    say(&mut store, None, "Make me a pond");
    let lead = turn(&mut store);
    let new = OpenThread {
        from_chat: true,
        before: vec![Before {
            mine: true,
            text: "A garden".into(),
            at: "2026-01-01T00:00:00.000Z".into(),
        }],
        ..about(1)
    };
    let thread = store.open_thread(&notes(), &new).unwrap();
    answer(&mut store, &lead, "It has begun.");
    assert_eq!(texts(&store, Some(thread)), ["A garden", "Make me a pond"]);
    assert!(store.due().unwrap().is_none());
    // Opened again, it is the same one, and nothing is said twice.
    assert_eq!(store.open_thread(&notes(), &new).unwrap(), thread);
    assert_eq!(texts(&store, Some(thread)).len(), 2);

    store.close_thread(&notes(), thread).unwrap();
    assert!(store.say_with(&ME, "x", &[], Some(thread)).is_err());
    assert_eq!(
        texts(&store, Some(thread)).len(),
        2,
        "what was said is kept"
    );
}

#[test]
fn only_the_person_speaks_as_the_person() {
    let mut store = store();
    let thread = open(&mut store, 1);
    assert!(
        store
            .say_with(&notes(), "I said so", &[], Some(thread))
            .is_err()
    );
    let lead = Caller::Agent(None);
    assert!(
        store
            .say_with(&lead, "They said so", &[], Some(thread))
            .is_err()
    );
    // What the lead said is not the person's, so it cannot be passed on as theirs.
    say(&mut store, None, "Hello");
    let first = turn(&mut store);
    answer(&mut store, &first, "Hello yourself");
    let last = say(&mut store, None, "Go on") - 1;
    let second = turn(&mut store);
    assert!(store.pass_on(second.id, thread, &[last], None).is_err());

    // Another add-on neither opens it nor sees it.
    let other = Caller::AddOn {
        name: "other".into(),
        allowed: [Permission::Threads, Permission::ChatRead].into(),
        program: true,
    };
    assert!(store.open_thread(&other, &about(1)).is_err());
    assert!(store.close_thread(&other, thread).is_err());
    say(&mut store, Some(thread), "Just between us");
    let shapes = evoker::shape::core();
    let shape = |name: &str| shapes.iter().find(|one| one.name == name).unwrap();
    let seen = |by: &Caller, of: &str, leading| {
        store.page(by, shape(of), leading, None, 50).unwrap().len()
    };
    let leads = Some(("thread", thread));
    assert_eq!(seen(&other, "Message", leads), 0);
    assert_eq!(seen(&other, "Thread", None), 0);
    assert_eq!(seen(&other, "Message", None), 3);
    assert_eq!(seen(&notes(), "Message", leads), 1);
    assert_eq!(seen(&notes(), "Thread", None), 1);
    assert_eq!(seen(&notes(), "Message", None), 0, "nor the chat");
}

#[test]
fn a_question_in_a_thread_is_answered_there() {
    let mut store = store();
    let thread = open(&mut store, 1);
    say(&mut store, Some(thread), "Plant something");
    let lead = turn(&mut store);
    let question = store.question_in(thread, "Roses or tulips?", &[]).unwrap();
    answer(&mut store, &lead, "I asked you.");
    store.answer(&ME, question, "Tulips").unwrap();
    let next = turn(&mut store);
    assert_eq!(next.thread, Some(thread));
    assert!(next.prompt.contains("> Roses or tulips?\n\nTulips"));
    assert!(texts(&store, None).is_empty());
}

#[test]
fn an_agent_at_work_hears_what_it_is_told_in_the_persons_words() {
    let mut store = store();
    let start = |store: &mut Store| {
        store
            .delegate(
                None,
                "Dig",
                "Dig a hole",
                false,
                None,
                None,
                Some(100),
                None,
            )
            .unwrap()
    };
    let work = start(&mut store);
    let dig = turn(&mut store);
    say(&mut store, None, "Deeper please");
    let lead = turn(&mut store);
    store
        .tell_from_chat(lead.id, None, work, Some("At least a metre."))
        .unwrap();
    // It is heard once, between two steps.
    let heard = store.hears(work).unwrap().unwrap();
    assert!(heard.contains("Deeper please") && heard.contains("At least a metre."));
    assert_eq!(store.hears(work).unwrap(), None);
    // Cut off, it hears it again.
    let broke = Outcome::Broke("x".into());
    store.end(&dig, None, None, None, &broke).unwrap();
    let dig = turn(&mut store);
    assert!(dig.prompt.contains("Deeper please"));
    // What it did not hear before it ended is not lost.
    store.tell_work(&ME, work, "And wider").unwrap();
    answer(&mut store, &dig, "Dug");
    let more = turn(&mut store);
    assert!(more.work == Some(work) && more.prompt.contains("And wider"));
    answer(&mut store, &more, "Wider");
    assert!(store.tell_work(&ME, work, "Too late").is_err());

    // A thread tells and stops only what belongs to it.
    let (thread, other) = (open(&mut store, 1), start(&mut store));
    say(&mut store, Some(thread), "Stop it");
    answer(&mut store, &lead, "Told");
    let there = turn(&mut store);
    assert_eq!(there.thread, Some(thread));
    let told = store.tell_from_chat(there.id, Some(thread), other, None);
    assert!(told.is_err());
    assert!(store.stop_in_thread(there.id, thread, other).is_err());
}

#[test]
fn a_long_chat_is_read_briefly_and_the_persons_words_whole() {
    for in_thread in [false, true] {
        let mut store = store();
        let thread = in_thread.then(|| open(&mut store, 1));
        let long = |what: &str| format!("{what} {} end-of-{what}", "x".repeat(2000));
        for n in 0..30 {
            say(&mut store, thread, &long(&format!("asked-{n}.")));
            let lead = turn(&mut store);
            answer(&mut store, &lead, &long(&format!("answered-{n}.")));
        }
        say(&mut store, thread, "And now?");
        let prompt = turn(&mut store).prompt;
        // Only the newest forty are there: the person's in full, and the lead's newest.
        assert!(!prompt.contains("asked-9.") && prompt.contains("end-of-asked-11."));
        assert!(prompt.contains("answered-11.") && !prompt.contains("end-of-answered-11."));
        assert!(prompt.contains("end-of-answered-29.") && prompt.contains("message(id: 12)"));
        assert_eq!(prompt.contains("{ thread(id: 1) { messages("), in_thread);
    }
}
