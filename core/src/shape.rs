//! The shape of the things in the API. The core's types and those of add-ons are described the
//! same way, so there is one way to read them, and one place where a permission is checked.

use crate::caller::Permission;
use crate::error::{Error, refused};

pub const SCALARS: [&str; 6] = ["String", "Int", "Float", "Boolean", "Time", "JSON"];
/// What `about` leads to: a thing of any type.
pub const THING: &str = "Thing";

/// A type as written in a field: `String!`, `Idea`, or `[Idea!]!`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TypeOf {
    pub name: String,
    pub list: bool,
    pub required: bool,
}

impl std::str::FromStr for TypeOf {
    type Err = Error;

    fn from_str(text: &str) -> Result<Self, Error> {
        let (inner, required) = match text.strip_suffix('!') {
            Some(inner) => (inner, true),
            None => (text, false),
        };
        let (name, list) = match inner.strip_prefix('[') {
            Some(inner) => match inner.strip_suffix("!]") {
                Some(name) => (name, true),
                None => return refused(format!("write a list as [Name!], not {text:?}")),
            },
            None => (inner, false),
        };
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return refused(format!("{text:?} is not a type"));
        }
        Ok(TypeOf {
            name: name.into(),
            list,
            required,
        })
    }
}

impl TypeOf {
    pub fn is_scalar(&self) -> bool {
        SCALARS.contains(&self.name.as_str())
    }
}

#[derive(Debug, Clone)]
pub enum Field {
    /// Kept in the row under the field's name. A link keeps the id of what it leads to.
    Kept(TypeOf),
    /// The things of a type whose `field` leads here.
    Leading {
        of: &'static str,
        field: &'static str,
    },
}

/// One type.
#[derive(Debug, Clone)]
pub struct Shape {
    /// As in the schema: `Work`, or `ideas_Idea`.
    pub name: String,
    /// Whose it is. None is the core.
    pub add_on: Option<String>,
    /// What a caller needs to read one. There is no shape without.
    pub need: Permission,
    pub fields: Vec<(String, Field)>,
}

/// The core's own types.
pub fn core() -> Vec<Shape> {
    let kept = |ty: &str| Field::Kept(ty.parse().expect("the core's own types are well written"));
    let shape = |name: &str, need, fields: Vec<(&str, Field)>| Shape {
        name: name.into(),
        add_on: None,
        need,
        fields: fields
            .into_iter()
            .map(|(name, field)| (name.into(), field))
            .collect(),
    };
    vec![
        shape(
            "Work",
            Permission::WorkRead,
            vec![
                ("title", kept("String!")),
                ("ask", kept("String!")),
                ("state", kept("WorkState!")),
                ("may", kept("May!")),
                ("by", kept("String!")),
                ("agent", kept("Agent")),
                ("repository", kept("Repository")),
                ("about", kept("Thing")),
                ("partOf", kept("Work")),
                (
                    "parts",
                    Field::Leading {
                        of: "Work",
                        field: "partOf",
                    },
                ),
                ("limitCents", kept("Int")),
                ("spentCents", kept("Int!")),
                ("answer", kept("String")),
                (
                    "proof",
                    Field::Leading {
                        of: "Proof",
                        field: "work",
                    },
                ),
                (
                    "artifacts",
                    Field::Leading {
                        of: "Artifact",
                        field: "work",
                    },
                ),
                (
                    "questions",
                    Field::Leading {
                        of: "Question",
                        field: "work",
                    },
                ),
                ("createdAt", kept("Time!")),
                ("startedAt", kept("Time")),
                ("endedAt", kept("Time")),
                ("link", kept("String")),
                ("reviews", kept("Work")),
                ("continues", kept("Work")),
                ("thread", kept("Thread")),
                ("says", kept("Boolean!")),
                ("waitsFor", kept("String")),
                ("pausedUntil", kept("Int")),
            ],
        ),
        shape(
            "Repository",
            Permission::RepositoriesRead,
            vec![
                ("owner", kept("String!")),
                ("name", kept("String!")),
                ("about", kept("String!")),
                ("createdAt", kept("Time!")),
                ("url", kept("String")),
                ("sends", kept("String")),
                ("problem", kept("String")),
                (
                    "work",
                    Field::Leading {
                        of: "Work",
                        field: "repository",
                    },
                ),
            ],
        ),
        shape(
            "Agent",
            Permission::AgentsRead,
            vec![
                ("name", kept("String!")),
                ("runtime", kept("String!")),
                ("connector", kept("String")),
                ("model", kept("String!")),
                ("effort", kept("String")),
                ("atOnce", kept("Int!")),
                ("leads", kept("Boolean!")),
                ("retired", kept("Boolean!")),
                ("pausedUntil", kept("Int")),
                ("spentWeekCents", kept("Int!")),
            ],
        ),
        shape(
            "Question",
            Permission::WorkRead,
            vec![
                ("work", kept("Work")),
                ("by", kept("String!")),
                ("text", kept("String!")),
                ("choices", kept("[String!]!")),
                ("needsYes", kept("Boolean!")),
                ("limitCents", kept("Int")),
                ("spentCents", kept("Int")),
                ("answer", kept("String")),
                ("createdAt", kept("Time!")),
                ("answeredAt", kept("Time")),
                ("thread", kept("Thread")),
            ],
        ),
        shape(
            "Proof",
            Permission::WorkRead,
            vec![
                ("work", kept("Work")),
                ("claim", kept("String!")),
                ("how", kept("Check!")),
                ("held", kept("Boolean")),
                ("evidence", kept("String")),
                ("createdAt", kept("Time!")),
            ],
        ),
        shape(
            "FormalModel",
            Permission::RepositoriesRead,
            vec![
                ("name", kept("String!")),
                ("rule", kept("String")),
                ("repository", kept("Repository")),
                ("work", kept("Work")),
                ("inPlace", kept("Boolean!")),
                ("state", kept("ModelState!")),
                ("states", kept("Int")),
                ("seconds", kept("Int")),
                ("found", kept("String")),
                ("checkedAt", kept("Time")),
            ],
        ),
        shape(
            "Artifact",
            Permission::WorkRead,
            vec![
                ("work", kept("Work")),
                ("name", kept("String!")),
                ("bytes", kept("Int!")),
                ("createdAt", kept("Time!")),
            ],
        ),
        shape(
            "Thread",
            Permission::ChatRead,
            vec![
                ("title", kept("String!")),
                ("about", kept("Thing")),
                ("page", kept("String!")),
                ("agent", kept("Agent")),
                ("knows", kept("String!")),
                ("answering", kept("Boolean!")),
                (
                    "messages",
                    Field::Leading {
                        of: "Message",
                        field: "thread",
                    },
                ),
                (
                    "work",
                    Field::Leading {
                        of: "Work",
                        field: "thread",
                    },
                ),
                (
                    "questions",
                    Field::Leading {
                        of: "Question",
                        field: "thread",
                    },
                ),
                ("createdAt", kept("Time!")),
            ],
        ),
        shape(
            "Message",
            Permission::ChatRead,
            vec![
                ("by", kept("String!")),
                ("text", kept("String!")),
                (
                    "files",
                    Field::Leading {
                        of: "File",
                        field: "message",
                    },
                ),
                ("createdAt", kept("Time!")),
                ("thread", kept("Thread")),
                ("fromChat", kept("Boolean!")),
                ("did", kept("JSON!")),
            ],
        ),
        shape(
            "File",
            Permission::ChatRead,
            vec![
                ("message", kept("Message")),
                ("name", kept("String!")),
                ("bytes", kept("Int!")),
                ("createdAt", kept("Time!")),
            ],
        ),
    ]
}

/// The choices of the core's enums.
pub const ENUMS: [(&str, &[&str]); 5] = [
    (
        "WorkState",
        &[
            "WAITING", "WORKING", "ASKING", "HELD", "DONE", "FAILED", "STOPPED",
        ],
    ),
    ("May", &["READ", "CHANGE"]),
    ("Standing", &["NEEDS_YOU", "WORKING", "WAITING"]),
    ("Check", &["TESTS", "REVIEW", "MODEL", "NONE"]),
    (
        "ModelState",
        &["WAITING", "CHECKING", "HOLDS", "FAILS", "UNABLE"],
    ),
];
