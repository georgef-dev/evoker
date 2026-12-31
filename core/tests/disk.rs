//! Clearing up after work, with real folders.

use std::path::Path;
use std::sync::Arc;

use evoker::api::Api;
use evoker::caller::Caller;
use evoker::disk;
use evoker::host::Host;
use evoker::store::{Outcome, Store};

const ME: Caller = Caller::Person(1);
const TAG: &str = "Signature: 8a477f597d28d172789f06886806bc55\n";

fn put(path: &Path) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, TAG).unwrap();
}

#[test]
fn what_building_left_goes_when_the_work_is_over() {
    let data = tempfile::tempdir().unwrap();
    let data = data.path();
    let mut store = Store::open(&data.join("evoker.db")).unwrap();
    store.add_agent(&ME, "maker", 1, "opus", None, 9).unwrap();
    let mut start = || {
        store
            .delegate(None, "x", "x", false, None, None, Some(100), None)
            .unwrap()
    };
    let (over, open) = (start(), start());
    let turn = store.due().unwrap().unwrap();
    let turn = store.begin(turn).unwrap();
    assert_eq!(turn.work, Some(over));
    store
        .end(&turn, Some("s"), None, None, &Outcome::Said("Done".into()))
        .unwrap();
    let host = Host::new(Arc::new(Api::new(store, &[]).unwrap()), data, None).unwrap();

    let at = |work: i64, path: &str| data.join(format!("agents/work-{work}")).join(path);
    let (built, wrote, cache) = (
        "folder/server/target/CACHEDIR.TAG",
        "folder/server/main.rs",
        "state/cache/cargo/a",
    );
    let (session, tmp) = ("state/claude/session", "state/tmp/a");
    for work in [over, open] {
        for path in [built, wrote, cache, session, tmp] {
            put(&at(work, path));
        }
    }
    let left = |work| [built, wrote, cache, session, tmp].map(|path| at(work, path).exists());
    disk::clear(&host, false).unwrap();
    assert_eq!(left(over), [false, true, true, true, false]);
    assert_eq!(left(open), [true; 5], "what is not over keeps all");
    // With little room, what was downloaded goes too.
    disk::clear(&host, true).unwrap();
    assert_eq!(left(over), [false, true, false, true, false]);
    assert_eq!(left(open), [true; 5]);
    let homes: Vec<_> = std::fs::read_dir(at(over, ""))
        .unwrap()
        .map(|one| one.unwrap().file_name())
        .collect();
    assert_eq!(homes.len(), 2, "nothing stays on its way out: {homes:?}");
}
