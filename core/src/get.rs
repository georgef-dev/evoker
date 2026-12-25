//! Getting an add-on from where somebody put it. It is read and offered, like one from a folder: nothing of
//! it runs before the person says yes.

use std::path::Path;

use crate::error::{Error, Result, refused};
use crate::git;
use crate::host::Host;
use crate::landing;

/// Evoker's own, which are known by their name alone.
const OURS: &str = "https://github.com/georgef-dev/evoker";
const GITHUB: &str = "https://github.com/";

/// Where an add-on is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct From {
    pub url: String,
    /// Without one, the main one there.
    pub branch: Option<String>,
    /// The folder it is in, or nothing when it is all there is.
    pub folder: String,
}

impl From {
    /// `talk` is one of ours. `who/what` is on GitHub, and `who/what/a/folder` in a folder there. An address
    /// works as well, also that of a folder as the browser shows it.
    pub fn read(text: &str) -> Result<From> {
        let text = text.trim().trim_end_matches('/');
        let place = text
            .strip_prefix(GITHUB)
            .or_else(|| text.strip_prefix("github.com/"));
        if place.is_none() && (text.contains("://") || text.starts_with("git@")) {
            return Ok(From {
                url: landing::address(text)?,
                branch: None,
                folder: String::new(),
            });
        }
        let parts: Vec<&str> = place.unwrap_or(text).split('/').collect();
        let plain = |part: &&str| {
            !part.is_empty()
                && !part.starts_with(['-', '.'])
                && part
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        };
        if !parts.iter().all(plain) {
            return refused(
                "say which, like who/what on GitHub, or the name of one of Evoker's own, like talk",
            );
        }
        let github =
            |who: &str, what: &str| format!("{GITHUB}{who}/{}", what.trim_end_matches(".git"));
        Ok(match parts[..] {
            [name] => From {
                url: OURS.into(),
                branch: None,
                folder: format!("addons/{name}"),
            },
            [who, what, "tree", branch, ref folder @ ..] => From {
                url: github(who, what),
                branch: Some(branch.into()),
                folder: folder.join("/"),
            },
            [who, what, ref folder @ ..] => From {
                url: github(who, what),
                branch: None,
                folder: folder.join("/"),
            },
            [] => return refused("say which"),
        })
    }

    fn is_ours(&self) -> bool {
        self.url.eq_ignore_ascii_case(OURS) && self.folder.starts_with("addons/")
    }

    /// As the person reads it, and as it is kept.
    fn name(&self) -> String {
        let url = self.url.trim_start_matches("https://");
        if self.folder.is_empty() {
            url.into()
        } else {
            format!("{url}/{}", self.folder)
        }
    }
}

impl Host {
    /// Gets an add-on, or a newer version of it, and asks the person about it. Gives its title.
    pub fn get(&self, from: &str) -> Result<String> {
        self.get_from(&From::read(from)?)
    }

    pub fn get_from(&self, from: &From) -> Result<String> {
        if self.is_trying() {
            return refused("not while an add-on is tried");
        }
        // One that anybody can read needs no sign-in, also when that has run out.
        let login = landing::login(self, &from.url).ok().flatten();
        let folder = tempfile::tempdir_in(&self.data)?;
        let to = folder.path().join("add-on");
        git::get(from, login.as_deref(), &folder.path().join("git"), &to).map_err(|error| {
            let why = error.to_string();
            let gone = [
                "could not read Username",
                "not found",
                "Authentication failed",
            ];
            if gone.iter().any(|said| why.contains(said)) {
                Error::Refused(format!(
                    "there is nothing at {}, or it is private",
                    from.name()
                ))
            } else {
                error
            }
        })?;
        self.offer_from(&to, from)
    }

    /// An add-on takes the place of another only when both are from the same place: what the other stored,
    /// and what it may, would be its own.
    pub(crate) fn may_take(&self, name: &str, from: &From) -> Result<()> {
        let store = self.api.store();
        if !store.has_add_on_or_its_things(name)? {
            return Ok(());
        }
        let same = match store.setting(&kept(name))? {
            Some(known) => known.eq_ignore_ascii_case(&from.name()),
            None => from.is_ours(),
        };
        if same {
            return Ok(());
        }
        refused(format!(
            "you have an add-on called {name} that is not from {}. Remove that one with all it stored first",
            from.name()
        ))
    }

    fn offer_from(&self, folder: &Path, from: &From) -> Result<String> {
        if !folder.join(crate::host::MANIFEST).is_file() {
            return refused(format!(
                "there is no {} at {}, so it is not an add-on",
                crate::host::MANIFEST,
                from.name()
            ));
        }
        let (manifest, id) = self.take_folder(folder, Some(from))?;
        let title = crate::host::title(&manifest);
        let there = self.api.store().add_on(&manifest.name)?;
        if there
            .is_some_and(|there| git::newest(&self.data, id).is_ok_and(|new| new == there.version))
        {
            return refused(format!("you have the newest version of {title}"));
        }
        self.api.store().keep(&kept(&manifest.name), &from.name())?;
        let who = if from.is_ours() {
            "one of Evoker's own"
        } else {
            "made by others, and nobody at Evoker looked at what it does"
        };
        self.ask(
            None,
            id,
            None,
            Some(&format!("From {}, {who}.", from.name())),
        )?;
        Ok(title)
    }
}

fn kept(name: &str) -> String {
    format!("add-on.from.{name}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn where_an_add_on_is_can_be_said_in_a_few_ways() {
        let read = |text: &str| {
            let from = From::read(text).unwrap();
            (from.name(), from.branch)
        };
        let walks = || ("github.com/ann/walks".to_owned(), None);
        for text in [
            "ann/walks",
            " https://github.com/ann/walks.git ",
            "github.com/ann/walks/",
        ] {
            assert_eq!(read(text), walks());
        }
        let ours = "github.com/georgef-dev/evoker/addons/talk";
        assert_eq!(read("talk"), (ours.into(), None));
        let shown = "https://github.com/georgef-dev/evoker/tree/main/addons/talk";
        assert_eq!(read(shown), (ours.into(), Some("main".into())));
        assert_eq!(
            read("ann/all/add-ons/map").0,
            "github.com/ann/all/add-ons/map"
        );
        assert_eq!(
            read("https://git.example.com/ann/walks").0,
            "git.example.com/ann/walks"
        );
        for text in [
            "",
            "/",
            "ann//walks",
            "ann/../etc",
            "--upload-pack=x/y",
            "a b/c",
            "ann/walks:main",
            "http://github.com/ann/walks",
            "file:///etc",
            "ext::sh -c x",
            "/etc/passwd",
        ] {
            assert!(From::read(text).is_err(), "{text}");
        }
    }
}
