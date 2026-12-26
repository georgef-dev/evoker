//! Backups, and going back, with real files.

use std::path::Path;
use std::process::Command;
use std::sync::Arc;

use evoker::api::Api;
use evoker::backup::{self, Why};
use evoker::caller::Caller;
use evoker::host::Host;
use evoker::store::Store;

const ME: Caller = Caller::Person(1);

fn host(data: &Path) -> Host {
    let store = Store::open(&data.join("evoker.db")).unwrap();
    Host::new(Arc::new(Api::new(store, &[]).unwrap()), data, None).unwrap()
}

/// Puts a file in a repository, as an agent's work does.
fn version(data: &Path, id: i64, file: &str, content: &str) -> String {
    let folder = tempfile::tempdir().unwrap();
    let to = folder.path().join("folder");
    evoker::git::clone(data, id, None, &to).unwrap();
    std::fs::write(to.join(file), content).unwrap();
    let git = |args: &[&str]| {
        let done = Command::new("git")
            .arg("-C")
            .arg(&to)
            .args(args)
            .output()
            .unwrap();
        assert!(done.status.success(), "{done:?}");
        done.stdout
    };
    git(&["add", "."]);
    git(&[
        "-c",
        "user.name=a",
        "-c",
        "user.email=a@example.com",
        "commit",
        "-qm",
        "x",
    ]);
    let bundle = git(&["bundle", "create", "-q", "-", "HEAD", "^origin/HEAD"]);
    evoker::git::submit(data, id, None, &bundle).unwrap()
}

#[test]
fn a_person_goes_back_and_forth() {
    let data = tempfile::tempdir().unwrap();
    let data = data.path();
    let host = host(data);
    let (code, repository) = {
        let mut store = host.api.store();
        let code = store.invite("ann").unwrap();
        store.say(&ME, "before").unwrap();
        (
            code,
            store.add_repository(&ME, "core", "trains", "x").unwrap(),
        )
    };
    let first = version(data, repository, "a.txt", "one");
    let made = backup::make(data, Why::Asked).unwrap();

    // Things go on, and somebody signs in.
    version(data, repository, "a.txt", "two");
    let (secret, said, other) = {
        let mut store = host.api.store();
        (
            store.sign_in(&code).unwrap(),
            store.say(&ME, "after").unwrap(),
            store.add_repository(&ME, "core", "later", "x").unwrap(),
        )
    };
    evoker::git::create(data, other).unwrap();
    let last = host.api.store().last_event().unwrap();

    backup::restore(&host, &ME, &made.id).unwrap();
    assert_eq!(evoker::git::newest(data, repository).unwrap(), first);
    assert!(!evoker::git::path(data, other).exists());
    {
        let mut store = host.api.store();
        assert!(
            store.signed_in(&secret).unwrap().is_some(),
            "still signed in"
        );
        assert!(
            store.say(&ME, "again").unwrap() > said,
            "no id is used twice"
        );
        assert!(store.last_event().unwrap() > last);
    }
    // It can be changed from here on, and that changes no backup.
    version(data, repository, "a.txt", "three");
    let before = backup::list(data).unwrap();
    let before = before.iter().find(|one| one.why == Why::GoingBack).unwrap();
    backup::restore(&host, &ME, &before.id).unwrap();
    let text = evoker::git::newest(data, repository)
        .and_then(|commit| evoker::git::read(data, repository, &commit, "a.txt"));
    assert_eq!(text.unwrap(), "two");
    assert!(evoker::git::path(data, other).exists());
    assert!(backup::restore(&host, &Caller::Agent(None), &made.id).is_err());
}

#[test]
fn a_backup_is_kept_elsewhere_and_brought_back() {
    let data = tempfile::tempdir().unwrap();
    let here = host(data.path());
    let repository = here
        .api
        .store()
        .add_repository(&ME, "core", "trains", "x")
        .unwrap();
    let commit = version(data.path(), repository, "a.txt", "one");
    // Somebody may have put these in the file.
    let hook = evoker::git::path(data.path(), repository).join("hooks");
    std::fs::create_dir_all(&hook).unwrap();
    std::fs::write(hook.join("reference-transaction"), "#!/bin/sh\nexit 1").unwrap();
    let made = backup::make(data.path(), Why::Asked).unwrap();
    let file = backup::pack(data.path(), &ME, &made.id).unwrap();

    let elsewhere = tempfile::tempdir().unwrap();
    let there = host(elsewhere.path());
    let brought = backup::unpack(elsewhere.path(), &ME, file).unwrap();
    backup::restore(&there, &ME, &brought.id).unwrap();
    assert_eq!(
        evoker::git::newest(elsewhere.path(), repository).unwrap(),
        commit
    );
    assert!(
        !evoker::git::path(elsewhere.path(), repository)
            .join("hooks")
            .exists()
    );

    assert!(backup::unpack(elsewhere.path(), &ME, &b"nothing"[..]).is_err());
    let left: Vec<_> = std::fs::read_dir(elsewhere.path().join("backups"))
        .unwrap()
        .collect();
    assert_eq!(
        left.len(),
        backup::list(elsewhere.path()).unwrap().len(),
        "nothing is left over"
    );
}

#[test]
fn an_add_on_is_let_in_after_a_backup_if_the_person_wants() {
    let data = tempfile::tempdir().unwrap();
    let host = host(data.path());
    let repository = host
        .api
        .store()
        .add_repository(&ME, "core", "notes", "x")
        .unwrap();
    let manifest = r#"{ "name": "notes", "api": 0 }"#;
    let commit = version(data.path(), repository, "evoker.json", manifest);
    let made = || {
        let all = backup::list(data.path()).unwrap();
        assert!(all.iter().all(|one| one.why == Why::AddOn));
        all.len()
    };
    host.install(&ME, repository, &commit).unwrap();
    assert_eq!(made(), 1);
    host.switch(&ME, "notes", false).unwrap();
    assert_eq!(made(), 1, "switching off lets nothing in");
    host.switch(&ME, "notes", true).unwrap();
    assert_eq!(made(), 2);
    host.api
        .store()
        .change_setting(&ME, "backup.addOns", "0")
        .unwrap();
    host.switch(&ME, "notes", true).unwrap();
    assert_eq!(made(), 2);

    // Its files come again after going back.
    let id = backup::make(data.path(), Why::Asked).unwrap().id;
    host.api.store().uninstall(&ME, "notes", true).unwrap();
    std::fs::remove_dir_all(data.path().join("add-ons")).unwrap();
    backup::restore(&host, &ME, &id).unwrap();
    let there = host.api.store().add_on("notes").unwrap().unwrap();
    assert!(host.folder(&there).join("evoker.json").exists());
}

#[test]
fn backups_are_made_on_time() {
    let data = tempfile::tempdir().unwrap();
    let host = host(data.path());
    let made = || backup::list(data.path()).unwrap().len();
    host.api
        .store()
        .change_setting(&ME, "backup.hours", "0")
        .unwrap();
    backup::make_if_due(&host).unwrap();
    assert_eq!(made(), 0);
    host.api
        .store()
        .change_setting(&ME, "backup.hours", "6")
        .unwrap();
    backup::make_if_due(&host).unwrap();
    backup::make_if_due(&host).unwrap();
    assert_eq!(made(), 1);
}

#[test]
fn as_many_backups_stay_as_the_person_says() {
    let data = tempfile::tempdir().unwrap();
    let host = host(data.path());
    let set = |name: &str, value: &str| host.api.store().change_setting(&ME, name, value);
    let made = || backup::list(data.path()).unwrap().len();
    set("backup.newest", "2").unwrap();
    set("backup.weeks", "0").unwrap();
    backup::make(data.path(), Why::Asked).unwrap();
    for _ in 0..4 {
        backup::make(data.path(), Why::AddOn).unwrap();
    }
    assert_eq!(made(), 3, "two of its own, and the person's");
    set("backup.newest", "3").unwrap();
    for _ in 0..4 {
        backup::make(data.path(), Why::AddOn).unwrap();
    }
    assert_eq!(made(), 4);
    assert!(set("backup.newest", "0").is_err());

    // What Evoker still has takes no more room in a backup, and what only backups have counts once.
    let files = data.path().join("files");
    std::fs::create_dir_all(&files).unwrap();
    let before = backup::room(data.path()).unwrap();
    std::fs::write(files.join("large"), vec![1; 5_000_000]).unwrap();
    for _ in 0..2 {
        backup::make(data.path(), Why::Asked).unwrap();
    }
    assert!(backup::room(data.path()).unwrap() < before + 2_000_000);
    std::fs::remove_file(files.join("large")).unwrap();
    let after = backup::room(data.path()).unwrap();
    assert!((before + 5_000_000..before + 7_000_000).contains(&after));
}
