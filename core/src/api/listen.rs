//! Listening: one stream of what happens, from after any event on.

use std::time::Duration;

use async_graphql::Value;
use async_graphql::dynamic::{
    Field, FieldFuture, FieldValue, InputValue, Object, Subscription, SubscriptionField,
    SubscriptionFieldFuture, TypeRef,
};
use async_graphql::futures_util::stream;

use super::{Asking, Core, given};
use crate::store::Event;

const LOOK_EVERY: Duration = Duration::from_millis(300);

pub fn event() -> Object {
    let text = |name: &str, ty, get: fn(&Event) -> String| {
        Field::new(name, TypeRef::named_nn(ty), move |ctx| {
            FieldFuture::new(async move {
                let event = ctx.parent_value.try_downcast_ref::<Event>()?;
                Ok(Some(Value::from(get(event))))
            })
        })
    };
    Object::new("Event")
        .field(text("id", TypeRef::ID, |event| event.id.to_string()))
        .field(text("at", "Time", |event| event.at.clone()))
        .field(text("by", TypeRef::STRING, |event| event.by.clone()))
        .field(text("what", TypeRef::STRING, |event| event.what.clone()))
        .field(text("type", TypeRef::STRING, |event| event.of.clone()))
        .field(text("thing", TypeRef::ID, |event| event.thing.to_string()))
}

pub fn subscription(core: &Core) -> Subscription {
    let core = core.clone();
    Subscription::new("Subscription").field(
        SubscriptionField::new("events", TypeRef::named_nn("Event"), move |ctx| {
            let core = core.clone();
            SubscriptionFieldFuture::new(async move {
                let caller = ctx.data::<Asking>()?.caller.clone();
                let after = match ctx.args.get("after").filter(|after| !after.is_null()) {
                    Some(after) => given(&after)?,
                    None => core.store().last_event()?,
                };
                Ok(stream::unfold(after, move |mut after| {
                    let (core, caller) = (core.clone(), caller.clone());
                    async move {
                        loop {
                            let next = core.store().next_event(after);
                            match next {
                                Ok(Some(event)) => {
                                    after = event.id;
                                    // Only what it may read, and of a type there still is.
                                    let seen = core.shape(&event.of).is_ok_and(|shape| {
                                        caller.may(&shape.need)
                                            || core
                                                .store()
                                                .read(&caller, shape, event.thing)
                                                .is_ok_and(|row| row.is_some())
                                    });
                                    if seen {
                                        return Some((Ok(FieldValue::owned_any(event)), after));
                                    }
                                }
                                Ok(None) => tokio::time::sleep(LOOK_EVERY).await,
                                Err(error) => return Some((Err(error.into()), after)),
                            }
                        }
                    }
                }))
            })
        })
        .argument(InputValue::new("after", TypeRef::named(TypeRef::ID))),
    )
}
