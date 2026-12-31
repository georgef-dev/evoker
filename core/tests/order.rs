//! The unlucky orders of events: what the models in `tla/` are about, tried on the real thing.

use evoker::caller::Caller;
use evoker::store::{Outcome, Store, Turn};

const ME: Caller = Caller::Person(1);

fn store() -> Store {
    let mut store = Store::in_memory().unwrap();
    store.add_agent(&ME, "maker", 1, "opus", None, 9).unwrap();
    store
}

fn work(store: &mut Store, from: Option<i64>, limit: i64, continues: Option<i64>) -> i64 {
    store
        .delegate(from, "x", "x", false, None, None, Some(limit), continues)
        .unwrap()
}

fn turn(store: &mut Store) -> Turn {
    let due = store.due().unwrap().expect("something is due");
    store.begin(due).unwrap()
}

fn end(store: &mut Store, turn: &Turn, outcome: &Outcome) {
    store.end(turn, Some("s"), None, None, outcome).unwrap();
}

fn said() -> Outcome {
    Outcome::Said("Done".into())
}

#[test]
fn an_answer_that_comes_while_its_agent_still_works_is_heard() {
    let mut store = store();
    let id = work(&mut store, None, 100, None);
    let first = turn(&mut store);
    let question = store.question(Some(id), "Red or blue?", &[]).unwrap();
    store.answer(&ME, question, "Blue").unwrap();
    end(&mut store, &first, &said());
    let next = turn(&mut store);
    assert_eq!(next.work, Some(id));
    assert!(next.prompt.contains("Blue"), "{}", next.prompt);
    // It heard it, so now it ends.
    end(&mut store, &next, &said());
    assert!(store.due().unwrap().is_none());
}

#[test]
fn what_carries_on_stopped_work_waits_until_its_agent_is_gone() {
    let mut store = store();
    let id = work(&mut store, None, 100, None);
    let first = turn(&mut store);
    store.stop_work(&ME, id).unwrap();
    let next = work(&mut store, None, 100, Some(id));
    assert!(store.due().unwrap().is_none(), "two in one folder");
    end(&mut store, &first, &Outcome::Stopped);
    assert_eq!(turn(&mut store).work, Some(next));
}

#[test]
fn stopped_work_starts_nothing_and_asks_nothing() {
    let mut store = store();
    let id = work(&mut store, None, 100, None);
    let _first = turn(&mut store);
    store.stop_work(&ME, id).unwrap();
    let part = store.delegate(Some(id), "x", "x", false, None, None, Some(10), None);
    assert!(part.is_err(), "it goes on after it was stopped");
    assert!(store.question(Some(id), "Red or blue?", &[]).is_err());
}

#[test]
fn what_stopped_work_asked_needs_no_answer() {
    let mut store = store();
    let id = work(&mut store, None, 100, None);
    let first = turn(&mut store);
    let question = store.question(Some(id), "Red or blue?", &[]).unwrap();
    end(&mut store, &first, &said());
    assert!(store.is_open(question).unwrap());
    store.stop_work(&ME, id).unwrap();
    assert!(!store.is_open(question).unwrap());
}

#[test]
fn the_lead_hears_what_it_asked_in_the_chat() {
    let mut store = store();
    store.say(&ME, "Make me something").unwrap();
    let first = turn(&mut store);
    let question = store.question(None, "Red or blue?", &[]).unwrap();
    store.answer(&ME, question, "Blue").unwrap();
    end(&mut store, &first, &said());
    let next = turn(&mut store);
    assert_eq!(next.work, None);
    assert!(
        next.prompt.contains("> Red or blue?\n\nBlue"),
        "{}",
        next.prompt
    );
}

#[test]
fn the_person_sets_the_limit_that_was_reached() {
    let mut store = store();
    let whole = work(&mut store, None, 100, None);
    let _above = turn(&mut store);
    let part = work(&mut store, Some(whole), 50, None);
    let reach = |store: &mut Store, cents: i64| {
        let next = turn(store);
        assert_eq!(next.work, Some(part));
        store.spent(next.id, next.work, cents).unwrap();
        end(store, &next, &Outcome::Spent);
        let need = store.all_needs(&ME).unwrap().remove(0);
        (next.left_cents, need.question.unwrap(), need.text)
    };
    let (_, question, text) = reach(&mut store, 60);
    // As much again would pay for little but reading everything once more.
    assert!(
        text.ends_with("limit of $0.50. May it spend $1.00 more?"),
        "{text}"
    );
    // Words are no amount, and one that is spent already changes nothing. Neither stops the work.
    for wrong in ["more please", "$0.60", "-5", "0", "NaN", "inf", "1e300"] {
        assert!(store.answer(&ME, question, wrong).is_err(), "{wrong}");
        assert!(store.is_open(question).unwrap(), "{wrong}");
    }
    store.answer(&ME, question, " $5 ").unwrap();
    // What it is a part of has room for it.
    let (left, question, text) = reach(&mut store, 440);
    assert_eq!(left, 440);
    assert!(
        text.ends_with("limit of $5.00. May it spend $5.00 more?"),
        "{text}"
    );
    store.answer(&ME, question, "Yes").unwrap();
    let (left, question, _) = reach(&mut store, 500);
    assert_eq!(left, 500);
    store.answer(&ME, question, "No limit").unwrap();
    // Nor has what it is a part of, or it would stop there.
    let (left, question, _) = reach(&mut store, 2_000_000_000_000);
    assert!(left > 100_000_000_000, "{left}");
    store.answer(&ME, question, "no").unwrap();
    assert!(store.due().unwrap().is_none());
    assert!(store.is_stopped(Some(part)).unwrap());
}

#[test]
fn work_says_until_when_its_account_is_at_its_limit() {
    let mut store = store();
    let shapes = evoker::shape::core();
    let shape = shapes.iter().find(|one| one.name == "Work").unwrap();
    let until = |store: &Store, id: i64| {
        let rows = store.page(&ME, shape, None, None, 50).unwrap();
        let (_, row) = rows.into_iter().find(|(one, _)| *one == id).unwrap();
        row["pausedUntil"].as_i64()
    };
    let id = work(&mut store, None, 100, None);
    let first = turn(&mut store);
    assert_eq!(store.paused().unwrap(), None);
    let later = i64::MAX / 1000;
    end(&mut store, &first, &Outcome::Limited(Some(later)));
    assert_eq!(until(&store, id), Some(later));
    // What waits only for a part that is paused is paused as well.
    let above = work(&mut store, None, 100, None);
    let part = work(&mut store, Some(above), 100, None);
    assert_eq!(until(&store, part), Some(later));
    let by = store.connector(first.agent.connector).unwrap().name;
    assert_eq!(store.paused().unwrap(), Some((by, later)));
    assert!(store.due().unwrap().is_none());

    // Somebody on another account takes it up, so nothing is paused.
    store.add_agent(&ME, "gpt", 2, "gpt", None, 4).unwrap();
    assert_eq!(until(&store, id), None);
    assert_eq!(store.paused().unwrap(), None);
    assert_eq!(turn(&mut store).work, Some(id));
}

#[test]
fn a_part_draws_from_what_it_is_a_part_of_and_the_question_is_about_that() {
    let mut store = store();
    let whole = work(&mut store, None, 100, None);
    let above = turn(&mut store);
    assert!(store.spent(above.id, above.work, 90).unwrap());
    let part = store
        .delegate(Some(whole), "x", "x", false, None, None, None, None)
        .unwrap();
    let next = turn(&mut store);
    assert_eq!((next.work, next.left_cents), (Some(part), 10));
    assert!(!store.spent(next.id, next.work, 10).unwrap());
    end(&mut store, &next, &Outcome::Spent);
    let need = store.all_needs(&ME).unwrap().remove(0);
    let about = format!("Work {whole}, with what belongs to it, reached its limit of $1.00.");
    assert!(need.text.starts_with(&about), "{}", need.text);
    // Whoever it is a part of reaches it as well, and waits for the same answer.
    end(&mut store, &above, &Outcome::Spent);
    assert_eq!(store.all_needs(&ME).unwrap().len(), 1);
    store.answer(&ME, need.question.unwrap(), "6").unwrap();
    let all = [turn(&mut store), turn(&mut store)];
    assert!(all.iter().all(|turn| turn.left_cents == 500));
}

#[test]
fn work_that_ends_while_its_tests_still_run_goes_on() {
    let mut store = store();
    let id = work(&mut store, None, 100, None);
    let unfinished = Outcome::Unfinished {
        said: "Waiting for the tests".into(),
        ran: "sh test.sh".into(),
    };
    for _ in 0..2 {
        let next = turn(&mut store);
        assert_eq!(next.work, Some(id));
        end(&mut store, &next, &unfinished);
    }
    let next = turn(&mut store);
    assert!(next.prompt.contains("sh test.sh"), "{}", next.prompt);
    // But not forever.
    end(&mut store, &next, &unfinished);
    assert!(store.due().unwrap().is_none());
}

#[test]
fn an_answer_in_the_chat_can_go_without_a_limit() {
    let mut store = store();
    store.change_setting(&ME, "limit.chat", "0").unwrap();
    store.say(&ME, "Look at everything").unwrap();
    assert!(turn(&mut store).left_cents > 100_000_000_000);
}

#[test]
fn only_a_folder_where_all_work_is_over_is_cleared() {
    let homes = |store: &Store| -> Vec<i64> {
        let all = store.homes_over(7).unwrap();
        all.iter().map(|one| one.home).collect()
    };
    let mut store = store();
    let first = work(&mut store, None, 100, None);
    assert!(homes(&store).is_empty(), "it did not begin yet");
    let one = turn(&mut store);
    assert!(!store.is_over(first).unwrap());
    end(&mut store, &one, &said());
    assert_eq!(homes(&store), [first]);
    assert!(store.is_over(first).unwrap());
    // Other work goes on in the same folder.
    work(&mut store, None, 100, Some(first));
    assert!(homes(&store).is_empty());
    assert!(!store.is_over(first).unwrap());
    let two = turn(&mut store);
    end(&mut store, &two, &said());
    assert_eq!(homes(&store), [first]);
}

#[test]
fn on_a_full_disk_new_work_waits_and_the_chat_does_not() {
    let mut store = store();
    store.invite("ann").unwrap();
    store.news().unwrap();
    work(&mut store, None, 100, None);
    store.disk_is_low(Some(("4 GB".into(), false))).unwrap();
    assert!(store.due().unwrap().is_some(), "low is not full");
    let told = store.news().unwrap();
    assert_eq!(told.iter().filter(|note| note.name == "disk").count(), 1);
    store.disk_is_low(Some(("3 GB".into(), false))).unwrap();
    assert_eq!(store.news().unwrap(), [], "a little less is no news");
    store.disk_is_low(Some(("1 GB".into(), true))).unwrap();
    assert_eq!(store.news().unwrap().len(), 1, "that work waits is");
    assert!(store.due().unwrap().is_none());
    let needs = store.all_needs(&ME).unwrap();
    assert_eq!((needs[0].id.as_str(), &*needs[0].text), ("disk-1", "1 GB"));
    store.say(&ME, "hello").unwrap();
    let chat = turn(&mut store);
    assert_eq!(chat.work, None);
    end(&mut store, &chat, &said());
    store.disk_is_low(None).unwrap();
    assert!(store.all_needs(&ME).unwrap().is_empty());
    assert!(store.due().unwrap().is_some());
}
