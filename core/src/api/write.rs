//! Changing. What an add-on stores is changed by that add-on only.

use async_graphql::Value;
use async_graphql::dynamic::{
    Field, FieldFuture, FieldValue, InputObject, InputValue, Object, TypeRef,
};

use super::read::{asking, load};
use super::{Asking, Core, Typed, given, number, own_name, root_name, type_ref};
use crate::caller::Permission;
use crate::error::{Error, Result, refused};
use crate::shape::{self, Shape};
use crate::store::{Before, Needs, OpenThread, Put, Row, Rule, StartWork, UnderWay};

/// What `putIdea` takes. A link is given as an id.
pub fn input(shape: &Shape) -> Result<InputObject> {
    let mut input = InputObject::new(format!("{}Input", shape.name));
    for (name, field) in &shape.fields {
        if let shape::Field::Kept(ty) = field {
            let of = if ty.is_scalar() {
                ty.name.as_str()
            } else {
                TypeRef::ID
            };
            input = input.field(InputValue::new(name, type_ref(ty, of)));
        }
    }
    Ok(input)
}

pub fn stored(mutation: Object, core: &Core, shape: &Shape) -> Object {
    let put = root_name(shape, |name| format!("put{name}"));
    let remove = root_name(shape, |name| format!("remove{name}"));
    debug_assert!(!own_name(shape).is_empty());
    let (core_of_put, of_put) = (core.clone(), shape.name.clone());
    let (core_of_remove, of_remove) = (core.clone(), shape.name.clone());
    mutation
        .field(
            Field::new(put, TypeRef::named_nn(&shape.name), move |ctx| {
                let (core, of) = (core_of_put.clone(), of_put.clone());
                FieldFuture::new(async move {
                    let asking = asking(&ctx)?;
                    let id = match ctx.args.get("id").filter(|id| !id.is_null()) {
                        Some(id) => Some(given(&id)?),
                        None => None,
                    };
                    let input = ctx.args.try_get("input")?.as_value().clone().into_json()?;
                    let row = links(&core, asking, core.shape(&of)?, input)?;
                    let id = core
                        .store()
                        .put(&asking.caller, core.shape(&of)?, id, &row)?;
                    Ok(load(&core, asking, &of, id)?.map(FieldValue::owned_any))
                })
            })
            .argument(InputValue::new("id", TypeRef::named(TypeRef::ID)))
            .argument(InputValue::new(
                "input",
                TypeRef::named_nn(format!("{}Input", shape.name)),
            )),
        )
        .field(
            Field::new(remove, TypeRef::named_nn(TypeRef::BOOLEAN), move |ctx| {
                let (core, of) = (core_of_remove.clone(), of_remove.clone());
                FieldFuture::new(async move {
                    let id = given(&ctx.args.try_get("id")?)?;
                    let asking = asking(&ctx)?;
                    let gone = core.store().remove(&asking.caller, core.shape(&of)?, id)?;
                    Ok(Some(Value::from(gone)))
                })
            })
            .argument(InputValue::new("id", TypeRef::named_nn(TypeRef::ID))),
        )
}

/// The row to keep: the ids of links as numbers, each of something the caller can see.
fn links(core: &Core, asking: &Asking, shape: &Shape, given: serde_json::Value) -> Result<Row> {
    let serde_json::Value::Object(mut row) = given else {
        return refused("the input is not an object");
    };
    for (name, field) in &shape.fields {
        let shape::Field::Kept(ty) = field else {
            continue;
        };
        let Some(value) = row.get_mut(name).filter(|value| !value.is_null()) else {
            continue;
        };
        if ty.is_scalar() {
            continue;
        }
        match value {
            serde_json::Value::Array(all) => {
                for one in all {
                    *one = link(core, asking, &ty.name, one)?;
                }
            }
            one => *one = link(core, asking, &ty.name, one)?,
        }
    }
    Ok(row)
}

fn link(
    core: &Core,
    asking: &Asking,
    of: &str,
    id: &serde_json::Value,
) -> Result<serde_json::Value> {
    let id = match id {
        serde_json::Value::String(id) => number(id)?,
        id => number(&id.to_string())?,
    };
    match load(core, asking, of, id)? {
        Some(_) => Ok(id.into()),
        None => Err(Error::Missing(format!("{of} {id}"))),
    }
}

pub fn inputs() -> [InputObject; 6] {
    [
        InputObject::new("OpenThread")
            .field(InputValue::new("about", TypeRef::named_nn("ThingInput")))
            .field(InputValue::new("title", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("page", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("agent", TypeRef::named(TypeRef::ID)))
            .field(InputValue::new("knows", TypeRef::named(TypeRef::STRING)))
            .field(InputValue::new(
                "fromChat",
                TypeRef::named(TypeRef::BOOLEAN),
            ))
            .field(InputValue::new(
                "before",
                TypeRef::named_nn_list("SaidBefore"),
            )),
        InputObject::new("SaidBefore")
            .field(InputValue::new("mine", TypeRef::named_nn(TypeRef::BOOLEAN)))
            .field(InputValue::new("text", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("at", TypeRef::named_nn("Time"))),
        InputObject::new("NeedInput")
            .field(InputValue::new("key", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("title", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("text", TypeRef::named(TypeRef::STRING)))
            .field(InputValue::new("page", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("does", TypeRef::named(TypeRef::STRING)))
            .field(InputValue::new("tell", TypeRef::named(TypeRef::BOOLEAN))),
        InputObject::new("GoingInput")
            .field(InputValue::new("key", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("title", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("text", TypeRef::named(TypeRef::STRING)))
            .field(InputValue::new("page", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("done", TypeRef::named(TypeRef::INT)))
            .field(InputValue::new("of", TypeRef::named(TypeRef::INT)))
            .field(InputValue::new(
                "about",
                TypeRef::named_nn_list("ThingInput"),
            ))
            .field(InputValue::new("needs", TypeRef::named(TypeRef::BOOLEAN))),
        InputObject::new("ThingInput")
            .field(InputValue::new("type", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("id", TypeRef::named_nn(TypeRef::ID))),
        InputObject::new("StartWork")
            .field(InputValue::new("title", TypeRef::named(TypeRef::STRING)))
            .field(InputValue::new("once", TypeRef::named(TypeRef::STRING)))
            .field(InputValue::new("agent", TypeRef::named(TypeRef::ID)))
            .field(InputValue::new("ask", TypeRef::named_nn(TypeRef::STRING)))
            .field(InputValue::new("may", TypeRef::named_nn("May")))
            .field(InputValue::new("limitCents", TypeRef::named(TypeRef::INT)))
            .field(InputValue::new("repository", TypeRef::named(TypeRef::ID)))
            .field(InputValue::new("about", TypeRef::named("ThingInput")))
            .field(InputValue::new("paidBy", TypeRef::named("ThingInput")))
            .field(InputValue::new("continues", TypeRef::named(TypeRef::ID)))
            .field(InputValue::new("thread", TypeRef::named(TypeRef::ID)))
            .field(InputValue::new("says", TypeRef::named(TypeRef::BOOLEAN))),
    ]
}

/// The changes to the core's own things. Each checks its permission in the store.
pub fn core(mutation: Object, core: &Core) -> Object {
    let (core_of_say, core_of_start) = (core.clone(), core.clone());
    threads(managing(mutation, core), core)
        .field(
            Field::new("say", TypeRef::named_nn(TypeRef::ID), move |ctx| {
                let core = core_of_say.clone();
                FieldFuture::new(async move {
                    let text = ctx.args.try_get("text")?.string()?;
                    let files = match ctx.args.get("files").filter(|v| !v.is_null()) {
                        Some(files) => files
                            .list()?
                            .iter()
                            .map(|id| given(&id))
                            .collect::<Result<Vec<_>>>()?,
                        None => Vec::new(),
                    };
                    let caller = &asking(&ctx)?.caller;
                    caller.check(&Permission::ChatSpeak)?;
                    let by = ctx.data_opt::<Typed>().map_or(caller, |typed| &typed.0);
                    let thread = match ctx.args.get("thread").filter(|v| !v.is_null()) {
                        Some(id) => Some(given(&id)?),
                        None => None,
                    };
                    let id = core.store().say_with(by, text, &files, thread)?;
                    Ok(Some(Value::from(id.to_string())))
                })
            })
            .argument(InputValue::new("text", TypeRef::named_nn(TypeRef::STRING)))
            .argument(InputValue::new(
                "files",
                TypeRef::named_nn_list(TypeRef::ID),
            ))
            .argument(InputValue::new("thread", TypeRef::named(TypeRef::ID))),
        )
        .field(
            Field::new("startWork", TypeRef::named_nn("Work"), move |ctx| {
                let core = core_of_start.clone();
                FieldFuture::new(async move {
                    let asking = asking(&ctx)?;
                    let input = ctx.args.try_get("input")?.object()?;
                    let seen = |of: &str, id: i64| -> Result<i64> {
                        match load(&core, asking, of, id)? {
                            Some(_) => Ok(id),
                            None => Err(Error::Missing(format!("{of} {id}"))),
                        }
                    };
                    let repository = match input.get("repository").filter(|v| !v.is_null()) {
                        Some(id) => Some(seen("Repository", given(&id)?)?),
                        None => None,
                    };
                    let thing = |name: &str| -> std::result::Result<
                        Option<(String, i64)>,
                        async_graphql::Error,
                    > {
                        let Some(about) = input.get(name).filter(|v| !v.is_null()) else {
                            return Ok(None);
                        };
                        let about = about.object()?;
                        let of = about.try_get("type")?.string()?;
                        Ok(Some((
                            of.to_owned(),
                            seen(of, given(&about.try_get("id")?)?)?,
                        )))
                    };
                    let about = thing("about")?;
                    let agent = match input.get("agent").filter(|v| !v.is_null()) {
                        Some(id) => Some(seen("Agent", given(&id)?)?),
                        None => None,
                    };
                    let continues = match input.get("continues").filter(|v| !v.is_null()) {
                        Some(id) => Some(seen("Work", given(&id)?)?),
                        None => None,
                    };
                    let text = |name: &str| -> Result<Option<String>> {
                        match input.get(name).filter(|v| !v.is_null()) {
                            Some(text) => Ok(Some(
                                text.string()
                                    .map_err(|error| Error::Refused(error.message))?
                                    .into(),
                            )),
                            None => Ok(None),
                        }
                    };
                    let work = StartWork {
                        title: text("title")?,
                        once: text("once")?,
                        agent,
                        ask: input.try_get("ask")?.string()?.into(),
                        may: input.try_get("may")?.enum_name()?.into(),
                        limit_cents: match input.get("limitCents").filter(|v| !v.is_null()) {
                            Some(limit) => Some(limit.i64()?),
                            None => None,
                        },
                        repository,
                        about,
                        paid_by: thing("paidBy")?,
                        continues,
                        thread: match input.get("thread").filter(|v| !v.is_null()) {
                            Some(id) => Some(given(&id)?),
                            None => None,
                        },
                        says: match input.get("says").filter(|v| !v.is_null()) {
                            Some(says) => says.boolean()?,
                            None => false,
                        },
                    };
                    let id = core.store().start_work(&asking.caller, &work)?;
                    Ok(load(&core, asking, "Work", id)?.map(FieldValue::owned_any))
                })
            })
            .argument(InputValue::new("input", TypeRef::named_nn("StartWork"))),
        )
}

/// Chats beside the pages of an add-on, and a word to an agent at work.
fn threads(mutation: Object, core: &Core) -> Object {
    let (of_open, of_close, of_tell) = (core.clone(), core.clone(), core.clone());
    mutation
        .field(
            Field::new("openThread", TypeRef::named_nn("Thread"), move |ctx| {
                let core = of_open.clone();
                FieldFuture::new(async move {
                    let asking = asking(&ctx)?;
                    let input = ctx.args.try_get("input")?.object()?;
                    let there = |name: &str| input.get(name).filter(|v| !v.is_null());
                    let about = input.try_get("about")?.object()?;
                    let of = about.try_get("type")?.string()?.to_owned();
                    let thing = given(&about.try_get("id")?)?;
                    if load(&core, asking, &of, thing)?.is_none() {
                        return Err(Error::Missing(format!("{of} {thing}")).into());
                    }
                    let mut before = Vec::new();
                    if let Some(all) = there("before") {
                        for one in all.list()?.iter() {
                            let one = one.object()?;
                            before.push(Before {
                                mine: one.try_get("mine")?.boolean()?,
                                text: one.try_get("text")?.string()?.into(),
                                at: one.try_get("at")?.string()?.into(),
                            });
                        }
                    }
                    let open = OpenThread {
                        about: (of, thing),
                        title: input.try_get("title")?.string()?.into(),
                        page: input.try_get("page")?.string()?.into(),
                        agent: match there("agent") {
                            Some(id) => Some(given(&id)?),
                            None => None,
                        },
                        knows: match there("knows") {
                            Some(knows) => knows.string()?.into(),
                            None => String::new(),
                        },
                        from_chat: match there("fromChat") {
                            Some(from) => from.boolean()?,
                            None => false,
                        },
                        before,
                    };
                    let id = core.store().open_thread(&asking.caller, &open)?;
                    Ok(load(&core, asking, "Thread", id)?.map(FieldValue::owned_any))
                })
            })
            .argument(InputValue::new("input", TypeRef::named_nn("OpenThread"))),
        )
        .field(
            Field::new(
                "closeThread",
                TypeRef::named_nn(TypeRef::BOOLEAN),
                move |ctx| {
                    let core = of_close.clone();
                    FieldFuture::new(async move {
                        let id = given(&ctx.args.try_get("id")?)?;
                        core.store().close_thread(&asking(&ctx)?.caller, id)?;
                        Ok(Some(Value::from(true)))
                    })
                },
            )
            .argument(InputValue::new("id", TypeRef::named_nn(TypeRef::ID))),
        )
        .field(
            Field::new("tellWork", TypeRef::named_nn("Work"), move |ctx| {
                let core = of_tell.clone();
                FieldFuture::new(async move {
                    let asking = asking(&ctx)?;
                    let id = given(&ctx.args.try_get("id")?)?;
                    let text = ctx.args.try_get("text")?;
                    core.store().tell_work(&asking.caller, id, text.string()?)?;
                    Ok(load(&core, asking, "Work", id)?.map(FieldValue::owned_any))
                })
            })
            .argument(InputValue::new("id", TypeRef::named_nn(TypeRef::ID)))
            .argument(InputValue::new("text", TypeRef::named_nn(TypeRef::STRING))),
        )
}

/// Managing work, and waking later.
fn managing(mutation: Object, core: &Core) -> Object {
    let (of_stop, of_rule, of_wake, of_new, of_put) = (
        core.clone(),
        core.clone(),
        core.clone(),
        core.clone(),
        core.clone(),
    );
    let (of_notify, of_needs, of_going) = (core.clone(), core.clone(), core.clone());
    let (of_release, of_back, of_checks) = (core.clone(), core.clone(), core.clone());
    let of_limit = core.clone();
    mutation
        .field(
            Field::new(
                "setLimit",
                TypeRef::named_nn(TypeRef::BOOLEAN),
                move |ctx| {
                    let core = of_limit.clone();
                    FieldFuture::new(async move {
                        let of = ctx.args.try_get("of")?.object()?;
                        let there = |name: &str| ctx.args.get(name).filter(|v| !v.is_null());
                        core.store().set_limit(
                            &asking(&ctx)?.caller,
                            of.try_get("type")?.string()?,
                            given(&of.try_get("id")?)?,
                            there("limitCents").map(|cents| cents.i64()).transpose()?,
                            there("beforeCents").map(|cents| cents.i64()).transpose()?,
                            there("anew")
                                .map(|anew| anew.boolean())
                                .transpose()?
                                .unwrap_or(false),
                        )?;
                        Ok(Some(Value::from(true)))
                    })
                },
            )
            .argument(InputValue::new("of", TypeRef::named_nn("ThingInput")))
            .argument(InputValue::new("limitCents", TypeRef::named(TypeRef::INT)))
            .argument(InputValue::new("beforeCents", TypeRef::named(TypeRef::INT)))
            .argument(InputValue::new("anew", TypeRef::named(TypeRef::BOOLEAN))),
        )
        .field(
            Field::new(
                "setChecksLater",
                TypeRef::named_nn(TypeRef::BOOLEAN),
                move |ctx| {
                    let core = of_checks.clone();
                    FieldFuture::new(async move {
                        let later = ctx.args.try_get("later")?.boolean()?;
                        core.store().put_models_off(&asking(&ctx)?.caller, later)?;
                        Ok(Some(Value::from(true)))
                    })
                },
            )
            .argument(InputValue::new(
                "later",
                TypeRef::named_nn(TypeRef::BOOLEAN),
            )),
        )
        .field(
            Field::new("notify", TypeRef::named_nn(TypeRef::BOOLEAN), move |ctx| {
                let core = of_notify.clone();
                FieldFuture::new(async move {
                    let text = |name: &str| -> std::result::Result<String, async_graphql::Error> {
                        match ctx.args.get(name).filter(|v| !v.is_null()) {
                            Some(text) => Ok(text.string()?.into()),
                            None => Ok(String::new()),
                        }
                    };
                    let caller = &asking(&ctx)?.caller;
                    let sent = core.store().notify(
                        caller,
                        &text("title")?,
                        &text("text")?,
                        &text("open")?,
                    )?;
                    Ok(Some(Value::from(sent)))
                })
            })
            .argument(InputValue::new("title", TypeRef::named_nn(TypeRef::STRING)))
            .argument(InputValue::new("text", TypeRef::named(TypeRef::STRING)))
            .argument(InputValue::new("open", TypeRef::named(TypeRef::STRING))),
        )
        .field(
            Field::new(
                "setNeeds",
                TypeRef::named_nn(TypeRef::BOOLEAN),
                move |ctx| {
                    let core = of_needs.clone();
                    FieldFuture::new(async move {
                        let mut all = Vec::new();
                        for one in ctx.args.try_get("needs")?.list()?.iter() {
                            let one = one.object()?;
                            let text = |name: &str, usual: &str| match one
                                .get(name)
                                .filter(|v| !v.is_null())
                            {
                                Some(text) => text.string().map(|text| text.trim().to_owned()),
                                None => Ok(usual.to_owned()),
                            };
                            all.push(Put {
                                key: text("key", "")?,
                                title: text("title", "")?,
                                text: text("text", "")?,
                                page: text("page", "")?,
                                does: text("does", "Open")?,
                                tell: match one.get("tell").filter(|v| !v.is_null()) {
                                    Some(tell) => tell.boolean()?,
                                    None => true,
                                },
                            });
                        }
                        let caller = &asking(&ctx)?.caller;
                        Ok(Some(Value::from(core.store().set_needs(caller, &all)?)))
                    })
                },
            )
            .argument(InputValue::new(
                "needs",
                TypeRef::named_nn_list_nn("NeedInput"),
            )),
        )
        .field(
            Field::new(
                "setGoing",
                TypeRef::named_nn(TypeRef::BOOLEAN),
                move |ctx| {
                    let core = of_going.clone();
                    FieldFuture::new(async move {
                        let mut all = Vec::new();
                        for one in ctx.args.try_get("going")?.list()?.iter() {
                            let one = one.object()?;
                            let there = |name: &str| one.get(name).filter(|v| !v.is_null());
                            let text = |name: &str| match there(name) {
                                Some(text) => text.string().map(|text| text.trim().to_owned()),
                                None => Ok(String::new()),
                            };
                            let number = |name: &str| there(name).map(|n| n.i64()).transpose();
                            let mut about = Vec::new();
                            if let Some(things) = there("about") {
                                for thing in things.list()?.iter() {
                                    let thing = thing.object()?;
                                    about.push((
                                        thing.try_get("type")?.string()?.to_owned(),
                                        given(&thing.try_get("id")?)?,
                                    ));
                                }
                            }
                            all.push(UnderWay {
                                key: text("key")?,
                                title: text("title")?,
                                text: text("text")?,
                                page: text("page")?,
                                far: match (number("done")?, number("of")?) {
                                    (None, None) => None,
                                    // Half of it says nothing, which is refused.
                                    (done, of) => Some((done.unwrap_or(-1), of.unwrap_or(-1))),
                                },
                                about,
                                needs: match there("needs") {
                                    Some(needs) => needs.boolean()?,
                                    None => false,
                                },
                            });
                        }
                        let caller = &asking(&ctx)?.caller;
                        Ok(Some(Value::from(core.store().set_going(caller, &all)?)))
                    })
                },
            )
            .argument(InputValue::new(
                "going",
                TypeRef::named_nn_list_nn("GoingInput"),
            )),
        )
        .field(
            Field::new("stopWork", TypeRef::named_nn("Work"), move |ctx| {
                let core = of_stop.clone();
                FieldFuture::new(async move {
                    let asking = asking(&ctx)?;
                    let id = given(&ctx.args.try_get("id")?)?;
                    core.store().stop_work(&asking.caller, id)?;
                    Ok(load(&core, asking, "Work", id)?.map(FieldValue::owned_any))
                })
            })
            .argument(InputValue::new("id", TypeRef::named_nn(TypeRef::ID))),
        )
        .field(
            Field::new("setRule", TypeRef::named_nn(TypeRef::BOOLEAN), move |ctx| {
                let core = of_rule.clone();
                FieldFuture::new(async move {
                    let about = ctx.args.try_get("about")?.object()?;
                    let number = |name: &str| match ctx.args.get(name).filter(|v| !v.is_null()) {
                        Some(number) => number.i64().map(Some),
                        None => Ok(None),
                    };
                    let list =
                        |name: &str| -> std::result::Result<Vec<String>, async_graphql::Error> {
                            let Some(all) = ctx.args.get(name).filter(|v| !v.is_null()) else {
                                return Ok(Vec::new());
                            };
                            all.list()?
                                .iter()
                                .map(|one| match one.as_value() {
                                    Value::Enum(name) => Ok(name.to_string()),
                                    Value::Number(number) => Ok(number.to_string()),
                                    _ => Ok(one.string()?.to_owned()),
                                })
                                .collect()
                        };
                    let rule = Rule {
                        of: about.try_get("type")?.string()?.into(),
                        thing: given(&about.try_get("id")?)?,
                        limit_cents: number("limitCents")?,
                        at_once: number("atOnce")?,
                        look_at: match ctx.args.get("lookAt").filter(|v| !v.is_null()) {
                            Some(text) => Some(text.string()?.into()),
                            None => None,
                        },
                        before: Needs {
                            reviewers: list("reviewers")?
                                .iter()
                                .map(|id| super::number(id))
                                .collect::<Result<_>>()?,
                            proof: list("needs")?,
                            hold: match ctx.args.get("hold").filter(|v| !v.is_null()) {
                                Some(hold) => hold.boolean()?,
                                None => false,
                            },
                        },
                    };
                    for id in &rule.before.reviewers {
                        if load(&core, asking(&ctx)?, "Agent", *id)?.is_none() {
                            return Err(Error::Missing(format!("Agent {id}")).into());
                        }
                    }
                    core.store().set_rule(&asking(&ctx)?.caller, &rule)?;
                    Ok(Some(Value::from(true)))
                })
            })
            .argument(InputValue::new("about", TypeRef::named_nn("ThingInput")))
            .argument(InputValue::new("limitCents", TypeRef::named(TypeRef::INT)))
            .argument(InputValue::new("atOnce", TypeRef::named(TypeRef::INT)))
            .argument(InputValue::new(
                "reviewers",
                TypeRef::named_nn_list(TypeRef::ID),
            ))
            .argument(InputValue::new("needs", TypeRef::named_nn_list("Check")))
            .argument(InputValue::new("hold", TypeRef::named(TypeRef::BOOLEAN)))
            .argument(InputValue::new("lookAt", TypeRef::named(TypeRef::STRING))),
        )
        .field(
            Field::new("release", TypeRef::named_nn("Work"), move |ctx| {
                let core = of_release.clone();
                FieldFuture::new(async move {
                    let asking = asking(&ctx)?;
                    let id = given(&ctx.args.try_get("id")?)?;
                    core.store().release(&asking.caller, id)?;
                    Ok(load(&core, asking, "Work", id)?.map(FieldValue::owned_any))
                })
            })
            .argument(InputValue::new("id", TypeRef::named_nn(TypeRef::ID))),
        )
        .field(
            Field::new("sendBack", TypeRef::named_nn("Work"), move |ctx| {
                let core = of_back.clone();
                FieldFuture::new(async move {
                    let asking = asking(&ctx)?;
                    let id = given(&ctx.args.try_get("id")?)?;
                    let why = ctx.args.try_get("why")?;
                    core.store()
                        .send_back_by(&asking.caller, id, why.string()?)?;
                    Ok(load(&core, asking, "Work", id)?.map(FieldValue::owned_any))
                })
            })
            .argument(InputValue::new("id", TypeRef::named_nn(TypeRef::ID)))
            .argument(InputValue::new("why", TypeRef::named_nn(TypeRef::STRING))),
        )
        .field(
            Field::new("wakeAt", TypeRef::named_nn(TypeRef::BOOLEAN), move |ctx| {
                let core = of_wake.clone();
                FieldFuture::new(async move {
                    let at = ctx.args.get("at").filter(|v| !v.is_null());
                    let at = at.as_ref().map(|at| at.string()).transpose()?;
                    let name = ctx.args.try_get("name")?;
                    core.store()
                        .wake_at(&asking(&ctx)?.caller, name.string()?, at)?;
                    Ok(Some(Value::from(true)))
                })
            })
            .argument(InputValue::new("name", TypeRef::named_nn(TypeRef::STRING)))
            .argument(InputValue::new("at", TypeRef::named("Time"))),
        )
        .field(
            Field::new(
                "newRepository",
                TypeRef::named_nn(TypeRef::ID),
                move |ctx| {
                    let core = of_new.clone();
                    FieldFuture::new(async move {
                        let (name, about) = (ctx.args.try_get("name")?, ctx.args.try_get("about")?);
                        let caller = asking(&ctx)?.caller.clone();
                        let (name, about) = (name.string()?, about.string()?);
                        let id = match ctx.args.get("owner").filter(|v| !v.is_null()) {
                            None => core.store().new_repository(&caller, name, about)?,
                            Some(owner) => {
                                let owner = owner.string()?.to_owned();
                                let (name, about) = (name.to_owned(), about.to_owned());
                                core.elsewhere(move |there| {
                                    there.make(&caller, &owner, &name, &about)
                                })
                                .await?
                            }
                        };
                        Ok(Some(Value::from(id.to_string())))
                    })
                },
            )
            .argument(InputValue::new("name", TypeRef::named_nn(TypeRef::STRING)))
            .argument(InputValue::new("about", TypeRef::named_nn(TypeRef::STRING)))
            .argument(InputValue::new("owner", TypeRef::named(TypeRef::STRING))),
        )
        .field(
            Field::new(
                "putOnGithub",
                TypeRef::named_nn(TypeRef::BOOLEAN),
                move |ctx| {
                    let core = of_put.clone();
                    FieldFuture::new(async move {
                        let caller = asking(&ctx)?.caller.clone();
                        let repository = given(&ctx.args.try_get("repository")?)?;
                        let owner = ctx.args.try_get("owner")?.string()?.to_owned();
                        let name = ctx.args.try_get("name")?.string()?.to_owned();
                        core.elsewhere(move |there| {
                            there.ask_to_put(&caller, repository, &owner, &name)
                        })
                        .await?;
                        Ok(Some(Value::from(true)))
                    })
                },
            )
            .argument(InputValue::new(
                "repository",
                TypeRef::named_nn(TypeRef::ID),
            ))
            .argument(InputValue::new("owner", TypeRef::named_nn(TypeRef::STRING)))
            .argument(InputValue::new("name", TypeRef::named_nn(TypeRef::STRING))),
        )
}
