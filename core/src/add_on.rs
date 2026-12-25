//! What an add-on says about itself, in the `evoker.json` at the top of its repository.
//!
//! It is written by strangers. Nothing of it is used before [`Manifest::read`] has accepted it.

use std::collections::{BTreeMap, BTreeSet};

use serde::Deserialize;
use serde_json::Value;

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
    pub cards: Vec<Value>,
    #[serde(default)]
    pub pages: Vec<Value>,
    #[serde(default)]
    pub abilities: Vec<Value>,
    #[serde(default)]
    pub program: Option<Value>,
    #[serde(default)]
    pub wants: Vec<Want>,
}

/// Something it asks a person for, and why.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Want {
    pub permission: String,
    pub why: String,
    #[serde(default)]
    pub may: Option<String>,
    #[serde(default)]
    pub limit_cents: Option<i64>,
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
        let manifest: Manifest = serde_json::from_str(text)?;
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
        Ok(manifest)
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
