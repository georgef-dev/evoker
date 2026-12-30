//! Who asks, and what a person allowed them.

use std::collections::BTreeSet;
use std::fmt;

use crate::error::{Error, refused};

/// Something a person can allow. Each has one spelling, which the person reads and an error names.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Permission {
    ChatRead,
    ChatSpeak,
    /// Have chats of its own beside its pages.
    Threads,
    WorkRead,
    WorkStart,
    WorkSteer,
    RepositoriesRead,
    /// Make new ones on GitHub, under the person's accounts there.
    RepositoriesMake,
    AgentsRead,
    RulesSet,
    /// Put formal checks off for everything, and back on.
    ChecksSet,
    /// Reach the sites its manifest names.
    Network,
    /// Have the person's devices tell them something.
    Notify,
    /// Take the place of a screen of the core, once the person chooses that.
    Replace,
    /// Read what the add-on of this name stores.
    Stored(String),
}

const FIXED: [(&str, Permission); 14] = [
    ("chat.read", Permission::ChatRead),
    ("chat.speak", Permission::ChatSpeak),
    ("threads", Permission::Threads),
    ("work.read", Permission::WorkRead),
    ("work.start", Permission::WorkStart),
    ("work.steer", Permission::WorkSteer),
    ("repositories.read", Permission::RepositoriesRead),
    ("repositories.make", Permission::RepositoriesMake),
    ("agents.read", Permission::AgentsRead),
    ("rules.set", Permission::RulesSet),
    ("checks.set", Permission::ChecksSet),
    ("network", Permission::Network),
    ("notify", Permission::Notify),
    ("replace", Permission::Replace),
];
/// What no add-on may be called: the first words of the permissions, and of what the core keeps.
pub const TAKEN: [&str; 13] = [
    "agents",
    "chat",
    "checks",
    "core",
    "evoker",
    "network",
    "notify",
    "replace",
    "repositories",
    "rules",
    "threads",
    "themes",
    "work",
];

impl fmt::Display for Permission {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Permission::Stored(add_on) => write!(f, "{add_on}.read"),
            fixed => f.write_str(
                FIXED
                    .iter()
                    .find_map(|(name, permission)| (permission == fixed).then_some(*name))
                    .unwrap_or("nothing"),
            ),
        }
    }
}

impl std::str::FromStr for Permission {
    type Err = Error;

    fn from_str(name: &str) -> Result<Self, Error> {
        if let Some((_, permission)) = FIXED.iter().find(|(known, _)| *known == name) {
            return Ok(permission.clone());
        }
        match name.strip_suffix(".read") {
            Some(add_on) if crate::add_on::is_name(add_on) => Ok(Permission::Stored(add_on.into())),
            _ => refused(format!("there is no permission called {name:?}")),
        }
    }
}

/// Whoever is behind a request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Caller {
    /// A person, signed in, on the core's own screens.
    Person(i64),
    AddOn {
        name: String,
        allowed: BTreeSet<Permission>,
        /// Its program, and not its cards and pages.
        program: bool,
    },
    /// An agent at work, or, without work, the lead answering in the chat. It reads through the API,
    /// and acts through its tools.
    Agent(Option<i64>),
    /// A program outside, by the name of its key.
    Program {
        name: String,
        allowed: BTreeSet<Permission>,
    },
}

impl Caller {
    pub fn may(&self, permission: &Permission) -> bool {
        match self {
            Caller::Person(_) => true,
            Caller::AddOn { name, allowed, .. } => {
                matches!(permission, Permission::Stored(owner) if owner == name)
                    || allowed.contains(permission)
            }
            Caller::Agent(work) => match permission {
                Permission::WorkRead | Permission::RepositoriesRead | Permission::AgentsRead => {
                    true
                }
                Permission::ChatRead | Permission::Stored(_) => work.is_none(),
                _ => false,
            },
            Caller::Program { allowed, .. } => allowed.contains(permission),
        }
    }

    pub fn check(&self, permission: &Permission) -> Result<(), Error> {
        if self.may(permission) {
            return Ok(());
        }
        refused(format!("{self} needs the permission {permission}"))
    }

    /// Whether what `add_on` stores is this caller's to change.
    pub fn owns(&self, add_on: &str) -> bool {
        matches!(self, Caller::AddOn { name, .. } if name == add_on)
    }

    /// How an event names it. A program is woken by what the add-on's own cards change, and not by
    /// what it changed itself.
    pub fn mark(&self) -> String {
        match self {
            Caller::AddOn { program: true, .. } => format!("{}/program", self.key()),
            _ => self.key(),
        }
    }

    /// How the record names it. Two callers never share one.
    pub fn key(&self) -> String {
        match self {
            Caller::Person(id) => format!("person:{id}"),
            Caller::AddOn { name, .. } => format!("add-on:{name}"),
            Caller::Agent(None) => "lead".into(),
            Caller::Agent(Some(work)) => format!("work:{work}"),
            Caller::Program { name, .. } => format!("program:{name}"),
        }
    }
}

impl fmt::Display for Caller {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Caller::Person(_) => f.write_str("the person"),
            Caller::AddOn { name, .. } => write!(f, "the add-on {name}"),
            Caller::Agent(None) => f.write_str("the lead"),
            Caller::Agent(Some(work)) => write!(f, "work {work}"),
            Caller::Program { name, .. } => write!(f, "the program {name}"),
        }
    }
}
