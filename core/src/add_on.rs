//! What an add-on says about itself, in the `evoker.json` at the top of its repository.
//!
//! It is written by strangers. Nothing of it is used before [`Manifest::read`] has accepted it.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::caller::{Permission, TAKEN};
use crate::error::{Result, refused};
use crate::shape::{ENUMS, Field, SCALARS, Shape, THING, TypeOf, core};

const MAX_MANIFEST: usize = 64 * 1024;
const MAX_TYPES: usize = 30;
const MAX_FIELDS: usize = 60;
const MAX_NAME: usize = 40;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub name: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub version: String,
    /// The version of the API it was written for.
    pub api: u32,
    #[serde(default)]
    pub stores: BTreeMap<String, BTreeMap<String, String>>,
    #[serde(default)]
    pub cards: Vec<Card>,
    #[serde(default)]
    pub pages: Vec<Page>,
    #[serde(default)]
    pub abilities: Vec<Ability>,
    #[serde(default)]
    pub program: Option<Program>,
    #[serde(default)]
    pub wants: Vec<Want>,
    #[serde(default)]
    pub keys: Vec<KeyFor>,
}

/// A key for a service outside, which the person gives in the settings. The add-on never sees it.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KeyFor {
    pub name: String,
    pub title: String,
    /// The only site it goes to.
    pub site: String,
    /// Where the person gets one.
    #[serde(default)]
    pub help: String,
}

/// A piece for the canvas: a web page in the add-on's folder.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Card {
    pub name: String,
    pub title: String,
    pub page: String,
    /// In columns of 24 and rows of 16 pixels.
    #[serde(default)]
    pub size: Option<[u32; 2]>,
    /// A card of the core whose place it can take.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replaces: Option<String>,
    /// The person can put it on their screens as often as they like. Each then has an id of its own.
    #[serde(default)]
    pub many: bool,
    /// Names of cards that this one stands for now: of an earlier version, or, like `notes/list`, of another add-on
    /// (`evoker/work`: of the core) once that one is not there.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub was: Vec<String>,
}

/// The cards of the core, and its page, that something of an add-on can stand in for. What needs the
/// person's yes, Settings and the top of the screen are always the core's.
pub const CARDS: [&str; 2] = ["chat", "repositories"];
/// The core had this card once. What could stand in for it is a card of its own now.
const CARD_ONCE: &str = "work";
pub const HOME: &str = "home";

/// A whole page, at its path under the add-on's own.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Page {
    pub path: String,
    pub title: String,
    pub page: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replaces: Option<String>,
    /// The type of the things that have a chat beside this page. The path ends with the thing's id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread: Option<String>,
}

/// Something the lead can do because the add-on is there.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Ability {
    pub name: String,
    pub does: String,
    #[serde(default)]
    pub input: BTreeMap<String, String>,
}

/// What runs when no screen is open.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Program {
    pub run: Vec<String>,
    #[serde(default)]
    pub wakes_on: Vec<String>,
}

/// Something it asks a person for, and why.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Want {
    pub permission: String,
    pub why: String,
    #[serde(default)]
    pub may: Option<String>,
    /// Once a part of this. Money is the person's to limit, in Settings, so it says nothing now.
    #[serde(default, rename = "limitCents")]
    _limit: serde::de::IgnoredAny,
    #[serde(default)]
    pub sites: Vec<String>,
}

/// Lowercase letters and digits, starting with a letter. With no `_` in it, no two add-ons can
/// make the same name in the schema.
pub fn is_name(name: &str) -> bool {
    name.len() <= MAX_NAME
        && name.starts_with(|c: char| c.is_ascii_lowercase())
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}

fn is_word(name: &str, starts: impl Fn(char) -> bool) -> bool {
    name.len() <= MAX_NAME
        && name.starts_with(starts)
        && name.chars().all(|c| c.is_ascii_alphanumeric())
}

impl Manifest {
    pub fn read(text: &str) -> Result<Manifest> {
        if text.len() > MAX_MANIFEST {
            return refused("evoker.json is too long");
        }
        let mut manifest: Manifest = serde_json::from_str(text)?;
        if !is_name(&manifest.name) {
            return refused("an add-on's name has only small letters and digits");
        }
        if TAKEN.contains(&manifest.name.as_str()) {
            return refused(format!("no add-on may be called {}", manifest.name));
        }
        if manifest.api != 0 {
            return refused(format!("this Evoker has API 0, not {}", manifest.api));
        }
        manifest.shapes()?;
        manifest.permissions()?;
        manifest.check_parts()?;
        for card in &mut manifest.cards {
            card.replaces.take_if(|place| place == CARD_ONCE);
        }
        Ok(manifest)
    }

    fn check_parts(&self) -> Result<()> {
        let mut names = BTreeSet::new();
        for card in &self.cards {
            if !is_word(&card.name, |c| c.is_ascii_lowercase()) || !names.insert(&card.name) {
                return refused(format!(
                    "{:?} cannot be the name of a card, or is there twice",
                    card.name
                ));
            }
            if card.many && card.replaces.is_some() {
                return refused(
                    "a card that takes a place of Evoker's is there once, so not `many`",
                );
            }
            check_file(&card.page)?;
        }
        for was in self.cards.iter().flat_map(|card| &card.was) {
            let (from, name) = was.split_once('/').unwrap_or(("", was));
            let known = from.is_empty() || (is_name(from) && from != self.name);
            let good = is_word(name, |c| c.is_ascii_lowercase()) && !was.starts_with('/');
            if !known || !good || !names.insert(was) {
                return refused(format!(
                    "was: {was:?} cannot be the name of a card, or is there twice"
                ));
            }
        }
        for page in &self.pages {
            if !page.path.starts_with('/') {
                return refused(format!("the path {:?} must begin with /", page.path));
            }
            check_file(&page.page)?;
            if let Some(of) = &page.thread {
                if !self.stores.contains_key(of) {
                    return refused(format!("thread: {of:?} is not something it stores"));
                }
                if !self.wants.iter().any(|want| want.permission == "threads") {
                    return refused("a page with thread needs the permission threads");
                }
            }
        }
        let mut places = BTreeSet::new();
        let cards = self.cards.iter().map(|card| (&card.replaces, true));
        let pages = self.pages.iter().map(|page| (&page.replaces, false));
        for (place, card) in cards.chain(pages) {
            let Some(place) = place else { continue };
            let known = if card {
                CARDS.contains(&place.as_str()) || place == CARD_ONCE
            } else {
                place == HOME
            };
            if !known || !places.insert(place) {
                return refused(format!(
                    "nothing can take the place of {place:?} there, or two do: a card can of {}, and a page of {HOME}",
                    CARDS.join(", ")
                ));
            }
        }
        if places.is_empty() == self.wants.iter().any(|want| want.permission == "replace") {
            return refused(
                "a card or page with `replaces` needs the permission replace, and nothing else does",
            );
        }
        for ability in &self.abilities {
            if !is_word(&ability.name, |c| c.is_ascii_lowercase()) {
                return refused(format!(
                    "{:?} cannot be the name of an ability",
                    ability.name
                ));
            }
            ability.schema()?;
        }
        if self
            .program
            .as_ref()
            .is_some_and(|program| program.run.is_empty())
        {
            return refused("say what the program runs, like [\"node\", \"program.mjs\"]");
        }
        if self.program.is_none() && !self.abilities.is_empty() {
            return refused("abilities need a program to answer them");
        }
        for want in &self.wants {
            let starts = want.permission == "work.start";
            if starts && !matches!(want.may.as_deref(), Some("READ" | "CHANGE")) {
                return refused("work.start needs may: READ or CHANGE");
            }
            if (want.permission == "network") == want.sites.is_empty() {
                return refused("network needs sites, and nothing else has them");
            }
            if let Some(site) = want
                .sites
                .iter()
                .find(|site| !crate::outside::is_site(site))
            {
                return refused(format!(
                    "{site:?} is not a site: write it like api.example.com"
                ));
            }
            if !starts && want.may.is_some() {
                return refused("only work.start has may");
            }
        }
        let sites = self.sites();
        let mut names = BTreeSet::new();
        for key in &self.keys {
            if !is_word(&key.name, |c| c.is_ascii_lowercase()) || !names.insert(&key.name) {
                return refused(format!(
                    "{:?} cannot be the name of a key, or is there twice",
                    key.name
                ));
            }
            if key.site.contains('*') || !sites.contains(&key.site) {
                return refused(format!(
                    "the key {} is for one site, which network names",
                    key.name
                ));
            }
        }
        Ok(())
    }

    /// The sites it may reach.
    pub fn sites(&self) -> Vec<String> {
        self.wants
            .iter()
            .flat_map(|want| want.sites.clone())
            .collect()
    }

    /// Its card or page that can take this place: how the canvas names it.
    pub fn instead_of(&self, place: &str) -> Option<String> {
        let is = |replaces: &Option<String>| replaces.as_deref() == Some(place);
        self.cards
            .iter()
            .find(|card| is(&card.replaces))
            .map(|card| format!("{}/{}", self.name, card.name))
            .or_else(|| {
                let page = self.pages.iter().find(|page| is(&page.replaces))?;
                Some(format!("{}{}", self.name, page.path))
            })
    }

    /// What a person allowed about starting work, if they did: whether it may change things.
    pub fn work(&self) -> Option<bool> {
        let want = self
            .wants
            .iter()
            .find(|want| want.permission == "work.start")?;
        Some(want.may.as_deref() == Some("CHANGE"))
    }

    /// Why this may not take the place of `old`: what is stored would not fit it.
    pub fn check_follows(&self, old: &Manifest) -> Result<()> {
        for (name, fields) in &self.stores {
            let Some(before) = old.stores.get(name) else {
                continue;
            };
            for (field, ty) in fields {
                match before.get(field) {
                    Some(old) if old == ty || *old == format!("{ty}!") => {}
                    Some(old) => {
                        return refused(format!(
                            "{name}.{field} was {old} and cannot become {ty}: use a new field"
                        ));
                    }
                    None if ty.ends_with('!') && !ty.starts_with('[') => {
                        return refused(format!(
                            "{name}.{field} is new, and what is stored has none: write {} without the !",
                            ty
                        ));
                    }
                    None => {}
                }
            }
        }
        Ok(())
    }

    /// The permissions it asks for. A person sees each with its reason.
    pub fn permissions(&self) -> Result<BTreeSet<Permission>> {
        self.wants
            .iter()
            .map(|want| {
                if want.why.trim().is_empty() {
                    return refused(format!("say why it needs {}", want.permission));
                }
                want.permission.parse()
            })
            .collect()
    }

    /// The types it adds to the API.
    pub fn shapes(&self) -> Result<Vec<Shape>> {
        if self.stores.len() > MAX_TYPES {
            return refused(format!("an add-on may store at most {MAX_TYPES} types"));
        }
        let of_core: Vec<String> = core().into_iter().map(|shape| shape.name).collect();
        let mut roots = BTreeSet::new();
        let mut names = BTreeSet::new();
        let mut shapes = Vec::new();
        for (name, fields) in &self.stores {
            if !is_word(name, |c| c.is_ascii_uppercase()) {
                return refused(format!("{name:?} cannot be a type: write it like Idea"));
            }
            for word in [name.clone(), format!("{name}Input"), format!("{name}Page")] {
                if !names.insert(word.clone()) {
                    return refused(format!("two types would be called {word}"));
                }
            }
            for root in [one(name), many(name)] {
                if !roots.insert(root.clone()) {
                    return refused(format!("two types would be read as {root}"));
                }
            }
            if fields.is_empty() || fields.len() > MAX_FIELDS {
                return refused(format!("{name} needs between 1 and {MAX_FIELDS} fields"));
            }
            let mut kept = Vec::new();
            for (field, ty) in fields {
                if field == "id" || !is_word(field, |c| c.is_ascii_lowercase()) {
                    return refused(format!("{name} cannot have a field called {field:?}"));
                }
                let mut ty: TypeOf = ty.parse()?;
                if self.stores.contains_key(&ty.name) {
                    ty.name = format!("{}_{}", self.name, ty.name);
                } else if !of_core.contains(&ty.name) && !SCALARS.contains(&ty.name.as_str()) {
                    return refused(format!("{name}.{field}: there is no type {}", ty.name));
                }
                // What it leads to may be deleted, or not be the reader's to see.
                if ty.required && !ty.list && !ty.is_scalar() {
                    return refused(format!(
                        "{name}.{field} may be empty: write it without the !"
                    ));
                }
                kept.push((field.clone(), Field::Kept(ty)));
            }
            shapes.push(Shape {
                name: format!("{}_{name}", self.name),
                add_on: Some(self.name.clone()),
                need: Permission::Stored(self.name.clone()),
                fields: kept,
            });
        }
        debug_assert!(ENUMS.iter().all(|(name, _)| *name != THING));
        Ok(shapes)
    }
}

impl Ability {
    /// What it takes, as an MCP tool says it.
    pub fn schema(&self) -> Result<Value> {
        let mut properties = serde_json::Map::new();
        let mut needed = Vec::new();
        for (name, ty) in &self.input {
            let ty: TypeOf = ty.parse()?;
            let one = match ty.name.as_str() {
                "String" | "Time" | "ID" => json!({ "type": "string" }),
                "Int" => json!({ "type": "integer" }),
                "Float" => json!({ "type": "number" }),
                "Boolean" => json!({ "type": "boolean" }),
                "JSON" => json!({}),
                other => return refused(format!("{}: {other} cannot be given", self.name)),
            };
            if ty.required {
                needed.push(name.clone());
            }
            let one = if ty.list {
                json!({ "type": "array", "items": one })
            } else {
                one
            };
            properties.insert(name.clone(), one);
        }
        Ok(json!({ "type": "object", "properties": properties, "required": needed }))
    }
}

/// A file in the add-on's own folder.
fn check_file(path: &str) -> Result<()> {
    let plain = !path.is_empty()
        && !path.starts_with('/')
        && path
            .split('/')
            .all(|part| !part.is_empty() && !part.starts_with('.'));
    if plain {
        Ok(())
    } else {
        refused(format!("{path:?} is not a file of the add-on"))
    }
}

/// How one thing of a type is read: `Idea` as `idea`.
pub fn one(name: &str) -> String {
    let mut chars = name.chars();
    chars.next().map_or_else(String::new, |first| {
        first.to_ascii_lowercase().to_string() + chars.as_str()
    })
}

/// How a page of them is read: `Idea` as `ideas`.
pub fn many(name: &str) -> String {
    match name {
        "Repository" => "repositories".into(),
        "Work" => "allWork".into(),
        "Proof" => "allProof".into(),
        _ => one(name) + "s",
    }
}
