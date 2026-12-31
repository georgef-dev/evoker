//! Reading. Whatever way a query takes, a thing is loaded by [`load`] or [`page`] only.

use async_graphql::dynamic::{
    Field, FieldFuture, FieldValue, InputValue, Object, ResolverContext, TypeRef,
};
use async_graphql::parser::types::Selection;
use async_graphql::{Error as GraphError, Name, PathSegment, ServerError, Value};

use super::{Asking, Core, given, root_name, type_ref};
use crate::add_on::{many, one};
use crate::caller::Permission;
use crate::error::{Error, Result, refused};
use crate::owners::Owner;
use crate::shape::{self, Shape, THING, TypeOf};
use crate::store::{Approval, Going, Limit, Need, Row};

const PAGE: usize = 20;
const MAX_PAGE: usize = 100;

/// A thing on its way through a query.
pub struct Thing {
    pub id: i64,
    pub row: Row,
}

pub struct Page {
    nodes: Vec<(i64, Row)>,
    next: Option<i64>,
}

pub fn object(core: &Core, shape: &Shape) -> Result<Object> {
    let mut object =
        Object::new(&shape.name).field(Field::new("id", TypeRef::named_nn(TypeRef::ID), |ctx| {
            FieldFuture::new(async move {
                let thing = ctx.parent_value.try_downcast_ref::<Thing>()?;
                Ok(Some(Value::from(thing.id.to_string())))
            })
        }));
    for (name, field) in &shape.fields {
        object = object.field(match field {
            shape::Field::Kept(ty) => kept(core, name, ty),
            shape::Field::Leading { of, field } => leading(core, name, of, field),
        });
    }
    Ok(object)
}

pub fn page_object(shape: &Shape) -> Object {
    let of = shape.name.clone();
    Object::new(format!("{of}Page"))
        .field(Field::new("nodes", TypeRef::named_nn_list_nn(&of), |ctx| {
            FieldFuture::new(async move {
                let page = ctx.parent_value.try_downcast_ref::<Page>()?;
                Ok(Some(FieldValue::list(page.nodes.iter().map(
                    |(id, row)| {
                        FieldValue::owned_any(Thing {
                            id: *id,
                            row: row.clone(),
                        })
                    },
                ))))
            })
        }))
        .field(Field::new("next", TypeRef::named(TypeRef::ID), |ctx| {
            FieldFuture::new(async move {
                let page = ctx.parent_value.try_downcast_ref::<Page>()?;
                Ok(page.next.map(|next| Value::from(next.to_string())))
            })
        }))
}

/// One by its id, and pages of them.
pub fn roots(query: Object, core: &Core, shape: &Shape) -> Object {
    let (core_of_one, of_one) = (core.clone(), shape.name.clone());
    let (core_of_many, of_many) = (core.clone(), shape.name.clone());
    query
        .field(
            Field::new(
                root_name(shape, one),
                TypeRef::named(&shape.name),
                move |ctx| {
                    let (core, of) = (core_of_one.clone(), of_one.clone());
                    FieldFuture::new(async move {
                        let id = given(&ctx.args.try_get("id")?)?;
                        let thing = load(&core, asking(&ctx)?, &of, id);
                        Ok(or_empty(&ctx, thing.map_err(GraphError::from))?
                            .map(FieldValue::owned_any))
                    })
                },
            )
            .argument(InputValue::new("id", TypeRef::named_nn(TypeRef::ID))),
        )
        .field(paged(root_name(shape, many), &shape.name, move |ctx| {
            page(&core_of_many, ctx, &of_many, None)
        }))
}

pub fn owner() -> Object {
    let one = |ctx: &ResolverContext| -> std::result::Result<Owner, GraphError> {
        Ok(ctx.parent_value.try_downcast_ref::<Owner>()?.clone())
    };
    Object::new("Owner")
        .field(Field::new(
            "name",
            TypeRef::named_nn(TypeRef::STRING),
            move |ctx| FieldFuture::new(async move { Ok(Some(Value::from(one(&ctx)?.name))) }),
        ))
        .field(Field::new(
            "own",
            TypeRef::named_nn(TypeRef::BOOLEAN),
            move |ctx| FieldFuture::new(async move { Ok(Some(Value::from(one(&ctx)?.own))) }),
        ))
}

/// The thread about a thing of an add-on, if it has one.
pub fn thread_about(core: &Core) -> Field {
    let core = core.clone();
    Field::new("threadAbout", TypeRef::named("Thread"), move |ctx| {
        let core = core.clone();
        FieldFuture::new(async move {
            let about = ctx.args.try_get("about")?.object()?;
            let of = about.try_get("type")?.string()?.to_owned();
            let thing = given(&about.try_get("id")?)?;
            let id = core.store().thread_about(&of, thing)?;
            let thread = match id {
                Some(id) => load(&core, asking(&ctx)?, "Thread", id).map_err(GraphError::from),
                None => Ok(None),
            };
            Ok(or_empty(&ctx, thread)?.map(FieldValue::owned_any))
        })
    })
    .argument(InputValue::new("about", TypeRef::named_nn("ThingInput")))
}

/// What the person sees beside the button that lets a change go in.
pub fn approval(core: &Core) -> Field {
    let core = core.clone();
    Field::new("approval", TypeRef::named("Approval"), move |ctx| {
        let core = core.clone();
        FieldFuture::new(async move {
            let work = ctx.parent_value.try_downcast_ref::<Thing>()?.id;
            asking(&ctx)?.take(1)?;
            let found = core.store().approval(work).map_err(GraphError::from);
            Ok(or_empty(&ctx, found)?.map(FieldValue::owned_any))
        })
    })
}

pub fn approval_object() -> Object {
    let text = |name: &str, get: fn(&Approval) -> &str| {
        Field::new(name, TypeRef::named_nn(TypeRef::STRING), move |ctx| {
            FieldFuture::new(async move {
                let one = ctx.parent_value.try_downcast_ref::<Approval>()?;
                Ok(Some(Value::from(get(one))))
            })
        })
    };
    Object::new("Approval")
        .field(text("changes", |one| &one.changes))
        .field(text("checked", |one| &one.checked))
        .field(Field::new(
            "unchecked",
            TypeRef::named_nn(TypeRef::BOOLEAN),
            |ctx| {
                FieldFuture::new(async move {
                    let one = ctx.parent_value.try_downcast_ref::<Approval>()?;
                    Ok(Some(Value::from(one.unchecked)))
                })
            },
        ))
        .field(text("goes", |one| &one.goes))
}

/// Whether the person has put formal checks off.
pub fn checks_later(core: &Core) -> Field {
    let core = core.clone();
    Field::new(
        "checksLater",
        TypeRef::named_nn(TypeRef::BOOLEAN),
        move |ctx| {
            let core = core.clone();
            FieldFuture::new(async move {
                let later = asking(&ctx)?
                    .caller
                    .check(&Permission::RepositoriesRead)
                    .and_then(|()| core.store().models_later());
                Ok(Some(Value::from(later?)))
            })
        },
    )
}

/// What the person lets one piece of work cost.
pub fn usual_limit(core: &Core) -> Field {
    let core = core.clone();
    Field::new(
        "usualLimitCents",
        TypeRef::named(TypeRef::INT),
        move |ctx| {
            let core = core.clone();
            FieldFuture::new(async move {
                let caller = asking(&ctx)?.caller.clone();
                Ok(core.store().usual_limit(&caller)?.map(Value::from))
            })
        },
    )
}

/// What the things of the add-on that asks may cost.
pub fn limits(core: &Core) -> Field {
    let core = core.clone();
    Field::new("limits", TypeRef::named_nn_list("Limit"), move |ctx| {
        let core = core.clone();
        FieldFuture::new(async move {
            let asking = asking(&ctx)?;
            let all = core.store().limits(&asking.caller).map(Some);
            let all = or_empty(&ctx, all.map_err(GraphError::from))?;
            asking.take(all.as_ref().map_or(0, Vec::len))?;
            Ok(all.map(|all| FieldValue::list(all.into_iter().map(FieldValue::owned_any))))
        })
    })
}

pub fn limit_object() -> Object {
    let field = |name: &str, ty: TypeRef, get: fn(&Limit) -> Value| {
        Field::new(name, ty, move |ctx| {
            FieldFuture::new(async move {
                let one = ctx.parent_value.try_downcast_ref::<Limit>()?;
                Ok(Some(get(one)).filter(|value| *value != Value::Null))
            })
        })
    };
    Object::new("Limit")
        .field(field("type", TypeRef::named_nn(TypeRef::STRING), |one| {
            one.of.as_str().into()
        }))
        .field(field("id", TypeRef::named_nn(TypeRef::ID), |one| {
            one.thing.to_string().into()
        }))
        .field(field("limitCents", TypeRef::named(TypeRef::INT), |one| {
            one.limit_cents.into()
        }))
        .field(field(
            "spentCents",
            TypeRef::named_nn(TypeRef::INT),
            |one| one.spent_cents.into(),
        ))
}

/// All that waits for the person.
pub fn needs(core: &Core) -> Field {
    let core = core.clone();
    Field::new("needs", TypeRef::named_nn_list("Need"), move |ctx| {
        let core = core.clone();
        FieldFuture::new(async move {
            let asking = asking(&ctx)?;
            let all = core.store().all_needs(&asking.caller).map(Some);
            let all = or_empty(&ctx, all.map_err(GraphError::from))?;
            asking.take(all.as_ref().map_or(0, Vec::len))?;
            Ok(all.map(|all| FieldValue::list(all.into_iter().map(FieldValue::owned_any))))
        })
    })
}

pub fn need_object(core: &Core) -> Object {
    let text = |name: &str, ty, get: fn(&Need) -> &str| {
        Field::new(name, TypeRef::named_nn(ty), move |ctx| {
            FieldFuture::new(async move {
                let one = ctx.parent_value.try_downcast_ref::<Need>()?;
                Ok(Some(Value::from(get(one))))
            })
        })
    };
    let maybe = |name: &str, get: fn(&Need) -> Option<&String>| {
        Field::new(name, TypeRef::named(TypeRef::STRING), move |ctx| {
            FieldFuture::new(async move {
                let one = ctx.parent_value.try_downcast_ref::<Need>()?;
                Ok(get(one).map(|text| Value::from(text.as_str())))
            })
        })
    };
    let link = |name: &str, of: &'static str, get: fn(&Need) -> Option<i64>| {
        let core = core.clone();
        Field::new(name, TypeRef::named(of), move |ctx| {
            let core = core.clone();
            FieldFuture::new(async move {
                let Some(id) = get(ctx.parent_value.try_downcast_ref::<Need>()?) else {
                    return Ok(None);
                };
                let thing = load(&core, asking(&ctx)?, of, id);
                Ok(or_empty(&ctx, thing.map_err(GraphError::from))?.map(FieldValue::owned_any))
            })
        })
    };
    Object::new("Need")
        .field(text("id", TypeRef::ID, |one| &one.id))
        .field(text("title", TypeRef::STRING, |one| &one.title))
        .field(text("text", TypeRef::STRING, |one| &one.text))
        .field(text("since", "Time", |one| &one.since))
        .field(link("question", "Question", |one| one.question))
        .field(link("work", "Work", |one| one.work))
        .field(link("repository", "Repository", |one| one.repository))
        .field(maybe("addOn", |one| one.add_on.as_ref()))
        .field(maybe("page", |one| one.page.as_ref()))
        .field(maybe("does", |one| one.does.as_ref()))
}

/// All that goes on, for the person's home.
pub fn going(core: &Core) -> Field {
    let core = core.clone();
    Field::new("going", TypeRef::named_nn_list("Going"), move |ctx| {
        let core = core.clone();
        FieldFuture::new(async move {
            let asking = asking(&ctx)?;
            let all = core.store().all_going(&asking.caller).map(Some);
            let all = or_empty(&ctx, all.map_err(GraphError::from))?;
            asking.take(all.as_ref().map_or(0, Vec::len))?;
            Ok(all.map(|all| FieldValue::list(all.into_iter().map(FieldValue::owned_any))))
        })
    })
}

pub fn going_object(core: &Core) -> Object {
    let field = |name: &str, ty: TypeRef, get: fn(&Going) -> Value| {
        Field::new(name, ty, move |ctx| {
            FieldFuture::new(async move {
                let one = ctx.parent_value.try_downcast_ref::<Going>()?;
                Ok(Some(get(one)).filter(|value| *value != Value::Null))
            })
        })
    };
    let (must, may) = (
        |ty: &str| TypeRef::named_nn(ty),
        |ty: &str| TypeRef::named(ty),
    );
    let core = core.clone();
    Object::new("Going")
        .field(field("id", must(TypeRef::ID), |one| one.id.as_str().into()))
        .field(field("title", must(TypeRef::STRING), |one| {
            one.title.as_str().into()
        }))
        .field(field("text", must(TypeRef::STRING), |one| {
            one.text.as_str().into()
        }))
        .field(field("state", must("Standing"), |one| {
            Value::Enum(Name::new(one.state()))
        }))
        .field(field("done", may(TypeRef::INT), |one| {
            one.far.map(|(done, _)| done).into()
        }))
        .field(field("of", may(TypeRef::INT), |one| {
            one.far.map(|(_, of)| of).into()
        }))
        .field(field("atWork", must(TypeRef::INT), |one| {
            one.at_work.into()
        }))
        .field(field("spentCents", must(TypeRef::INT), |one| {
            one.spent_cents.into()
        }))
        .field(field("pausedUntil", may(TypeRef::INT), |one| {
            one.until.into()
        }))
        .field(field("since", must("Time"), |one| {
            one.since.as_str().into()
        }))
        .field(field("page", may(TypeRef::STRING), |one| {
            one.page.clone().into()
        }))
        .field(field("addOn", may(TypeRef::STRING), |one| {
            one.add_on.clone().into()
        }))
        .field(Field::new("work", TypeRef::named("Work"), move |ctx| {
            let core = core.clone();
            FieldFuture::new(async move {
                let Some(id) = ctx.parent_value.try_downcast_ref::<Going>()?.work else {
                    return Ok(None);
                };
                let work = load(&core, asking(&ctx)?, "Work", id);
                Ok(or_empty(&ctx, work.map_err(GraphError::from))?.map(FieldValue::owned_any))
            })
        }))
}

/// Under whom a repository can be made on GitHub.
pub fn owners(core: &Core) -> Field {
    let core = core.clone();
    Field::new("owners", TypeRef::named_nn_list("Owner"), move |ctx| {
        let core = core.clone();
        FieldFuture::new(async move {
            let all = match asking(&ctx)?.caller.check(&Permission::RepositoriesMake) {
                Ok(()) => core.elsewhere(|there| there.owners()).await,
                Err(error) => Err(error),
            };
            let all = or_empty(&ctx, all.map_err(GraphError::from))?;
            Ok(all.map(|all| FieldValue::list(all.into_iter().map(FieldValue::owned_any))))
        })
    })
}

fn leading(core: &Core, name: &str, of: &'static str, field: &'static str) -> Field {
    let core = core.clone();
    paged(name.into(), of, move |ctx| {
        let to = ctx.parent_value.try_downcast_ref::<Thing>()?.id;
        page(&core, ctx, of, Some((field, to)))
    })
}

fn paged(
    name: String,
    of: &str,
    page: impl Fn(&ResolverContext) -> std::result::Result<Page, GraphError> + Send + Sync + 'static,
) -> Field {
    // It may be empty, so that what may not be seen takes nothing else with it.
    Field::new(name, TypeRef::named(format!("{of}Page")), move |ctx| {
        let page = page(&ctx);
        FieldFuture::new(
            async move { Ok(or_empty(&ctx, page.map(Some))?.map(FieldValue::owned_any)) },
        )
    })
    .argument(InputValue::new("first", TypeRef::named(TypeRef::INT)))
    .argument(InputValue::new("after", TypeRef::named(TypeRef::ID)))
}

/// A field kept in the row. A link leads on to the thing itself.
fn kept(core: &Core, name: &str, ty: &TypeOf) -> Field {
    let plain = !core.shapes.contains_key(&ty.name) && ty.name != THING;
    let (core, field, of) = (core.clone(), name.to_owned(), ty.clone());
    Field::new(name, type_ref(ty, &ty.name), move |ctx| {
        let (core, field, of) = (core.clone(), field.clone(), of.clone());
        FieldFuture::new(async move {
            let thing = ctx.parent_value.try_downcast_ref::<Thing>()?;
            let value = thing.row.get(&field).unwrap_or(&serde_json::Value::Null);
            // A list added to a type later is empty in what was kept before.
            if of.list && value.is_null() {
                return Ok(of
                    .required
                    .then(|| FieldValue::list(Vec::<FieldValue>::new())));
            }
            if value.is_null() {
                return Ok(None);
            }
            if plain {
                return Ok(Some(FieldValue::value(Value::from_json(value.clone())?)));
            }
            let asking = asking(&ctx)?;
            if of.name == THING && passes_by(&core, asking, &ctx, value) {
                return Ok(None);
            }
            if let Some(links) = value.as_array() {
                let mut things = Vec::new();
                for link in links {
                    match follow(&core, asking, &of.name, link) {
                        Ok(Some(thing)) => things.push(thing),
                        Ok(None) => {}
                        Err(error) => {
                            say(&ctx, error.to_string());
                            break;
                        }
                    }
                }
                return Ok(Some(FieldValue::list(things)));
            }
            or_empty(
                &ctx,
                follow(&core, asking, &of.name, value).map_err(GraphError::from),
            )
        })
    })
}

/// Whether a link leads to something the caller may not read, of a type it did not ask for. A list has
/// things of other add-ons in it, and that is no mistake of whoever reads it for its own.
fn passes_by(
    core: &Core,
    asking: &Asking,
    ctx: &ResolverContext,
    link: &serde_json::Value,
) -> bool {
    let Some((ty, shape)) = link["type"]
        .as_str()
        .and_then(|ty| Some((ty, core.shapes.get(ty)?)))
    else {
        return false;
    };
    let asked = &ctx.item.node.selection_set.node.items;
    let named = asked.iter().any(|one| match &one.node {
        Selection::Field(_) => false,
        Selection::FragmentSpread(_) => true,
        Selection::InlineFragment(part) => part
            .node
            .type_condition
            .as_ref()
            .is_none_or(|on| on.node.on.node == ty),
    });
    !named && !asking.caller.may(&shape.need)
}

/// Loads what a link leads to. One that leads to what is gone is empty.
fn follow(
    core: &Core,
    asking: &Asking,
    of: &str,
    link: &serde_json::Value,
) -> Result<Option<FieldValue<'static>>> {
    if of == THING {
        let (Some(ty), Some(id)) = (link["type"].as_str(), link["id"].as_i64()) else {
            return refused("a link leads nowhere");
        };
        // The type goes when its add-on does.
        if !core.shapes.contains_key(ty) {
            return Ok(None);
        }
        return Ok(load(core, asking, ty, id)?
            .map(|thing| FieldValue::owned_any(thing).with_type(ty.to_owned())));
    }
    let Some(id) = link.as_i64() else {
        return refused("a link leads nowhere");
    };
    Ok(load(core, asking, of, id)?.map(FieldValue::owned_any))
}

pub fn load(core: &Core, asking: &Asking, of: &str, id: i64) -> Result<Option<Thing>> {
    asking.take(1)?;
    let row = core.store().read(&asking.caller, core.shape(of)?, id)?;
    Ok(row.map(|row| Thing { id, row }))
}

fn page(
    core: &Core,
    ctx: &ResolverContext,
    of: &str,
    leading: Option<(&str, i64)>,
) -> std::result::Result<Page, GraphError> {
    let first = match ctx.args.get("first").filter(|first| !first.is_null()) {
        Some(first) => first.i64()?,
        None => PAGE as i64,
    };
    let first = usize::try_from(first)
        .ok()
        .filter(|first| (1..=MAX_PAGE).contains(first))
        .ok_or_else(|| Error::Refused(format!("first is between 1 and {MAX_PAGE}")))?;
    let after = match ctx.args.get("after").filter(|after| !after.is_null()) {
        Some(after) => Some(given(&after)?),
        None => None,
    };
    let asking = asking(ctx)?;
    // What it may load counts, not what is there, so that asking wide is never free.
    asking.take(first)?;
    // One more tells whether there is a next page.
    let mut nodes =
        core.store()
            .page(&asking.caller, core.shape(of)?, leading, after, first + 1)?;
    let more = nodes.len() > first;
    nodes.truncate(first);
    let next = nodes.last().filter(|_| more).map(|(id, _)| *id);
    Ok(Page { nodes, next })
}

pub fn asking<'a>(ctx: &'a ResolverContext) -> std::result::Result<&'a Asking, GraphError> {
    ctx.data::<Asking>()
}

/// Makes a field that may be empty empty when it cannot be read, and says why. The library would
/// leave it out of the answer.
fn or_empty<T>(
    ctx: &ResolverContext,
    read: std::result::Result<Option<T>, GraphError>,
) -> std::result::Result<Option<T>, GraphError> {
    Ok(read.unwrap_or_else(|error| {
        say(ctx, error.message);
        None
    }))
}

/// Says what went wrong beside an answer that has the rest.
fn say(ctx: &ResolverContext, why: String) {
    let mut error = ServerError::new(why, Some(ctx.item.pos));
    error.path = ctx
        .path_node
        .map(|node| {
            node.to_string_vec()
                .into_iter()
                .map(PathSegment::Field)
                .collect()
        })
        .unwrap_or_default();
    ctx.add_error(error);
}
