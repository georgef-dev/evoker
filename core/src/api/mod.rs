//! The GraphQL door (`docs/api.md`). The schema is made from shapes ([`crate::shape`]) while Evoker
//! runs, and made again when an add-on comes, changes or goes.

mod listen;
mod read;
mod write;

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError, RwLock};
use std::time::{Duration, Instant};

use async_graphql::dynamic::{Enum, Object, Scalar, Schema, TypeRef, Union, ValueAccessor};
use async_graphql::futures_util::Stream;
use async_graphql::{Request, Response};

use crate::add_on::Manifest;
use crate::caller::{Caller, Permission};
use crate::error::{Error, Result, refused};
use crate::owners::Owner;
use crate::shape::{self, ENUMS, Shape, THING, TypeOf};
use crate::store::Store;

/// How much one request may ask for.
const MAX_DEPTH: usize = 15;
const MAX_FIELDS: usize = 400;
const MAX_THINGS: usize = 2000;
const MAX_TIME: Duration = Duration::from_secs(5);

/// What is outside of what is stored: GitHub, with the person's sign-in.
pub trait Elsewhere: Send + Sync {
    /// Under whom repositories can be made there. None when the person did not sign in.
    fn owners(&self) -> Result<Option<Vec<Owner>>>;
    /// Makes one there and here, and gives its id here.
    fn make(&self, by: &Caller, owner: &str, name: &str, about: &str) -> Result<i64>;
    /// Asks the person to put one that is only here there too.
    fn ask_to_put(&self, by: &Caller, repository: i64, owner: &str, name: &str) -> Result<()>;
}

type Reach = Arc<OnceLock<Box<dyn Elsewhere>>>;
type Shapes = Arc<BTreeMap<String, Shape>>;

/// What every resolver works with.
#[derive(Clone)]
struct Core {
    store: Arc<Mutex<Store>>,
    shapes: Shapes,
    reach: Reach,
}

impl Core {
    /// Does something elsewhere, which can take long, without holding others up.
    async fn elsewhere<T: Send + 'static>(
        &self,
        does: impl FnOnce(&dyn Elsewhere) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let reach = self.reach.clone();
        tokio::task::spawn_blocking(move || match reach.get() {
            Some(there) => does(there.as_ref()),
            None => refused("GitHub is only within reach while Evoker runs"),
        })
        .await
        .unwrap_or_else(|_| refused("something went wrong"))
    }

    fn store(&self) -> MutexGuard<'_, Store> {
        // A write that panicked was rolled back.
        self.store.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Only what it may read, and of a type there still is.
    fn may_see(&self, caller: &Caller, event: &crate::store::Event) -> bool {
        if event.of == "AddOn" {
            return matches!(caller, Caller::Person(_));
        }
        if ["Need", "Going"].contains(&event.of.as_str()) {
            return caller.may(&Permission::WorkRead);
        }
        self.shape(&event.of).is_ok_and(|shape| {
            caller.may(&shape.need)
                || self
                    .store()
                    .read(caller, shape, event.thing)
                    .is_ok_and(|row| row.is_some())
        })
    }

    fn shape(&self, name: &str) -> Result<&Shape> {
        self.shapes
            .get(name)
            .ok_or_else(|| Error::Missing(format!("type {name}")))
    }
}

/// Who asks in one request, and how much more it may load.
/// The person whose words these are, when they typed them where an add-on stands in for the chat.
pub struct Typed(pub Caller);

struct Asking {
    caller: Caller,
    left: AtomicUsize,
    until: Instant,
}

impl Asking {
    fn new(caller: Caller, time: Duration) -> Asking {
        Asking {
            caller,
            left: AtomicUsize::new(MAX_THINGS),
            until: Instant::now() + time,
        }
    }

    /// Counts things about to be loaded.
    fn take(&self, things: usize) -> Result<()> {
        if Instant::now() > self.until {
            return refused("this took too long: ask for less at once");
        }
        self.left
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |left| {
                left.checked_sub(things)
            })
            .map(|_| ())
            .or_else(|_| {
                refused(format!(
                    "one request may load at most {MAX_THINGS} things: ask for less"
                ))
            })
    }
}

pub struct Api {
    store: Arc<Mutex<Store>>,
    reach: Reach,
    made: RwLock<(Schema, Core)>,
}

impl Api {
    pub fn new(store: Store, add_ons: &[Manifest]) -> Result<Api> {
        let store = Arc::new(Mutex::new(store));
        let reach = Reach::default();
        let made = RwLock::new(build(&store, &reach, add_ons)?);
        Ok(Api { store, reach, made })
    }

    /// Says how to reach GitHub. Only the first counts.
    pub fn reach(&self, there: Box<dyn Elsewhere>) {
        let _ = self.reach.set(there);
    }

    pub fn store(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn made(&self) -> (Schema, Core) {
        self.made
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn schema(&self) -> Schema {
        self.made().0
    }

    /// Makes the schema again, for the add-ons there are now. If it cannot, the old one stays.
    pub fn renew(&self, add_ons: &[Manifest]) -> Result<()> {
        let made = build(&self.store, &self.reach, add_ons)?;
        *self.made.write().unwrap_or_else(PoisonError::into_inner) = made;
        Ok(())
    }

    /// Makes it again for the add-ons that are on.
    pub fn reload(&self) -> Result<()> {
        let mut add_ons = self.store().add_ons()?;
        add_ons.retain(|add_on| add_on.on);
        let add_ons: Vec<Manifest> = add_ons.into_iter().map(|add_on| add_on.manifest).collect();
        self.renew(&add_ons)
    }

    /// Whether these fit together.
    pub fn check(&self, add_ons: &[Manifest]) -> Result<()> {
        build(&self.store, &self.reach, add_ons).map(drop)
    }

    pub fn may_see(&self, caller: &Caller, event: &crate::store::Event) -> bool {
        self.made().1.may_see(caller, event)
    }

    pub async fn ask(&self, caller: Caller, request: impl Into<Request>) -> Response {
        self.schema()
            .execute(request.into().data(Asking::new(caller, MAX_TIME)))
            .await
    }

    /// Answers a subscription, for as long as it is listened to.
    pub fn listen(
        &self,
        caller: Caller,
        request: Request,
    ) -> impl Stream<Item = Response> + Send + use<> {
        // It goes on for long, and loads nothing but events.
        let asking = Asking::new(caller, Duration::from_secs(24 * 60 * 60));
        self.schema().execute_stream(request.data(asking))
    }

    /// The schema as text.
    pub fn describe(&self) -> String {
        self.schema().sdl()
    }
}

fn build(store: &Arc<Mutex<Store>>, reach: &Reach, add_ons: &[Manifest]) -> Result<(Schema, Core)> {
    let mut shapes = BTreeMap::new();
    let mut all = shape::core();
    for add_on in add_ons {
        all.extend(add_on.shapes()?);
    }
    for shape in all {
        if let Some(twice) = shapes.insert(shape.name.clone(), shape) {
            return refused(format!("two add-ons have a type {}", twice.name));
        }
    }
    let core = Core {
        store: store.clone(),
        shapes: Arc::new(shapes),
        reach: reach.clone(),
    };

    let mut query = Object::new("Query");
    let mut mutation = Object::new("Mutation");
    let mut thing = Union::new(THING);
    let mut builder = Schema::build("Query", Some("Mutation"), Some("Subscription"))
        .limit_depth(MAX_DEPTH)
        .limit_complexity(MAX_FIELDS)
        .register(Scalar::new("Time"))
        .register(Scalar::new("JSON"));
    for (name, items) in ENUMS {
        builder = builder.register(Enum::new(name).items(items.iter().copied()));
    }
    for shape in core.shapes.values() {
        thing = thing.possible_type(&shape.name);
        let mut object = read::object(&core, shape)?;
        if shape.name == "Work" {
            object = object.field(read::approval(&core));
        }
        builder = builder.register(object).register(read::page_object(shape));
        query = read::roots(query, &core, shape);
        if shape.add_on.is_some() {
            builder = builder.register(write::input(shape)?);
            mutation = write::stored(mutation, &core, shape);
        }
    }
    for input in write::inputs() {
        builder = builder.register(input);
    }
    builder
        .register(thing)
        .register(read::owner())
        .register(read::approval_object())
        .register(read::need_object(&core))
        .register(read::going_object(&core))
        .register(read::limit_object())
        .register(listen::event())
        .register(listen::subscription(&core))
        .register(
            query
                .field(read::owners(&core))
                .field(read::needs(&core))
                .field(read::going(&core))
                .field(read::checks_later(&core))
                .field(read::limits(&core))
                .field(read::usual_limit(&core))
                .field(read::thread_about(&core)),
        )
        .register(write::core(mutation, &core))
        .finish()
        .map(|schema| (schema, core))
        .map_err(|error| Error::Refused(format!("the schema: {error}")))
}

/// How a field's type is written in the schema, with `name` for the type itself.
fn type_ref(ty: &TypeOf, name: &str) -> TypeRef {
    match (ty.list, ty.required) {
        (false, false) => TypeRef::named(name),
        (false, true) => TypeRef::named_nn(name),
        (true, false) => TypeRef::named_nn_list(name),
        (true, true) => TypeRef::named_nn_list_nn(name),
    }
}

/// The name of a type in the schema's roots: `ideas_idea` for `ideas_Idea`.
fn root_name(shape: &Shape, name: impl Fn(&str) -> String) -> String {
    match &shape.add_on {
        Some(add_on) => format!("{add_on}_{}", name(own_name(shape))),
        None => name(&shape.name),
    }
}

/// The name an add-on gave its type.
fn own_name(shape: &Shape) -> &str {
    shape.name.rsplit('_').next().unwrap_or(&shape.name)
}

fn number(id: &str) -> Result<i64> {
    id.parse()
        .map_err(|_| Error::Refused(format!("{id:?} is not an id")))
}

/// The id a caller gave, which GraphQL lets them write as a number or as text.
fn given(id: &ValueAccessor) -> Result<i64> {
    match id.as_value() {
        async_graphql::Value::String(id) => number(id),
        async_graphql::Value::Number(id) => number(&id.to_string()),
        _ => refused("that is not an id"),
    }
}
