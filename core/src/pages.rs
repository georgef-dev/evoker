//! The pages a person makes: blank screens like the first one, each with a name, cards of its own, and a
//! place in the menu beside the pages of add-ons.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::caller::Caller;
use crate::error::{Error, Result, refused};
use crate::store::Store;

const DEVICES: [&str; 2] = ["phone", "wide"];
const MOST: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Page {
    pub id: String,
    pub title: String,
}

fn kept(by: &Caller, name: &str) -> String {
    format!("{}/{name}", by.key())
}

/// Where the cards of a page are kept. Without a page, those of the first screen.
fn canvas(by: &Caller, device: &str, page: Option<&str>) -> String {
    match page {
        Some(page) => kept(by, &format!("canvas.{device}.{page}")),
        None => kept(by, &format!("canvas.{device}")),
    }
}

fn read<T: serde::de::DeserializeOwned + Default>(store: &Store, name: &str) -> Result<T> {
    let text = store.setting(name)?;
    Ok(text
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default())
}

pub fn all(store: &Store, by: &Caller) -> Result<Vec<Page>> {
    read(store, &kept(by, "pages"))
}

fn keep(store: &mut Store, by: &Caller, pages: &[Page]) -> Result<()> {
    store.set(by, &kept(by, "pages"), &json!(pages).to_string())
}

fn title(text: &str) -> Result<String> {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match text.chars().count() {
        0 => refused("a page needs a name"),
        1..=40 => Ok(text),
        _ => refused("that name is too long"),
    }
}

/// The screen chooses the id, as it goes there at once.
pub fn add(store: &mut Store, by: &Caller, id: &str, name: &str) -> Result<()> {
    let mut pages = all(store, by)?;
    let good = (1..=32).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric());
    if !good || id == HOME || pages.iter().any(|page| page.id == id) {
        return refused("that page cannot be made");
    }
    if pages.len() >= MOST {
        return refused("there are too many pages");
    }
    pages.push(Page {
        id: id.into(),
        title: title(name)?,
    });
    keep(store, by, &pages)
}

pub fn rename(store: &mut Store, by: &Caller, id: &str, name: &str) -> Result<()> {
    let name = title(name)?;
    let mut pages = all(store, by)?;
    let page = pages.iter_mut().find(|page| page.id == id);
    page.ok_or_else(|| Error::Missing("that page".into()))?
        .title = name;
    keep(store, by, &pages)
}

/// Its cards are only places for things that are kept elsewhere, so nothing else goes with it.
pub fn remove(store: &mut Store, by: &Caller, id: &str) -> Result<()> {
    let mut pages = all(store, by)?;
    let before = pages.len();
    pages.retain(|page| page.id != id);
    if pages.len() == before {
        return Err(Error::Missing("that page".into()));
    }
    keep(store, by, &pages)?;
    for device in DEVICES {
        store.forget(by, &canvas(by, device, Some(id)))?;
    }
    Ok(())
}

/// The order of the menu, as `page:…` and `add-on:…`. What is not in it comes at its end.
pub fn order(store: &mut Store, by: &Caller, menu: &[String]) -> Result<()> {
    if menu.len() > 1000 || menu.iter().any(|one| one.len() > 200) {
        return refused("that cannot be kept");
    }
    store.set(by, &kept(by, "menu"), &json!(menu).to_string())
}

pub fn menu(store: &Store, by: &Caller) -> Result<Vec<String>> {
    read(store, &kept(by, "menu"))
}

/// The home, when a person arranged it their own way. No page of theirs can have this id.
pub const HOME: &str = "home";

/// Without cards, the page is as it was before it was arranged.
pub fn arrange(
    store: &mut Store,
    by: &Caller,
    device: &str,
    page: Option<&str>,
    cards: Option<Vec<Value>>,
) -> Result<()> {
    if !DEVICES.contains(&device) || cards.as_ref().is_some_and(|cards| cards.len() > 100) {
        return refused("that cannot be kept");
    }
    if let Some(id) = page
        && id != HOME
        && !all(store, by)?.iter().any(|page| page.id == id)
    {
        return Err(Error::Missing("that page".into()));
    }
    let name = canvas(by, device, page);
    match cards {
        Some(cards) => store.set(by, &name, &Value::Array(cards).to_string()),
        None => store.forget(by, &name),
    }
}

/// The cards of a page, for each kind of device.
pub fn cards(store: &Store, by: &Caller, page: Option<&str>) -> Result<Value> {
    let of = |device| read::<Value>(store, &canvas(by, device, page));
    Ok(json!({ "phone": of("phone")?, "wide": of("wide")? }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_has_its_own_cards_and_takes_them_with_it() {
        let mut store = Store::in_memory().unwrap();
        let (ann, ben) = (Caller::Person(1), Caller::Person(2));
        let chat = || Some(vec![json!({ "piece": "chat" })]);

        add(&mut store, &ann, "m1", "  Money \n matters ").unwrap();
        assert_eq!(all(&store, &ann).unwrap()[0].title, "Money matters");
        assert_eq!(all(&store, &ben).unwrap(), []);
        for (id, name) in [
            ("m1", "Again"),
            ("../x", "Away"),
            ("m2", "  "),
            ("", "None"),
            (HOME, "Home"),
        ] {
            assert!(add(&mut store, &ann, id, name).is_err());
        }

        arrange(&mut store, &ann, "wide", Some("m1"), chat()).unwrap();
        assert_eq!(
            cards(&store, &ann, Some("m1")).unwrap()["wide"],
            json!(chat())
        );
        assert_eq!(cards(&store, &ann, None).unwrap()["wide"], Value::Null);
        assert!(arrange(&mut store, &ben, "wide", Some("m1"), chat()).is_err());
        assert!(arrange(&mut store, &ann, "watch", None, chat()).is_err());

        // The home is there without being made, and goes back to how it was.
        arrange(&mut store, &ann, "phone", Some(HOME), chat()).unwrap();
        let home = |store: &Store| cards(store, &ann, Some(HOME)).unwrap()["phone"].clone();
        assert_eq!(home(&store), json!(chat()));
        arrange(&mut store, &ann, "phone", Some(HOME), None).unwrap();
        assert_eq!(home(&store), Value::Null);

        rename(&mut store, &ann, "m1", "Money").unwrap();
        order(&mut store, &ann, &["page:m1".into(), "add-on:x".into()]).unwrap();
        assert_eq!(menu(&store, &ann).unwrap(), ["page:m1", "add-on:x"]);
        assert!(remove(&mut store, &ben, "m1").is_err());
        remove(&mut store, &ann, "m1").unwrap();
        assert_eq!(all(&store, &ann).unwrap(), []);
        assert_eq!(
            cards(&store, &ann, Some("m1")).unwrap()["wide"],
            Value::Null
        );
        assert!(add(&mut store, &Caller::Agent(None), "m3", "Mine").is_err());
    }
}
