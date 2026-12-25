//! The server: the API for everyone, and beside it the few things only a person who is signed in
//! can do, on the core's own screens.

use std::convert::Infallible;
use std::sync::Arc;

use async_graphql::futures_util::StreamExt;
use axum::Router;
use axum::extract::{Json, Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use serde::Deserialize;
use serde_json::json;

use crate::api::Api;
use crate::caller::Caller;
use crate::error::{Error, Result};

const COOKIE: &str = "evoker";
/// A page of another site cannot send it.
const HEADER: &str = "x-evoker";

#[derive(Clone)]
struct Server {
    api: Arc<Api>,
    data: Arc<std::path::PathBuf>,
}

pub fn router(api: Arc<Api>, data: &std::path::Path) -> Router {
    Router::new()
        .route("/graphql", post(graphql))
        .route("/own", post(own))
        .route("/artifacts/{id}", get(artifact))
        .route("/sign-in/{code}", get(ask_sign_in).post(sign_in))
        .with_state(Server {
            api,
            data: Arc::new(data.into()),
        })
}

fn secret(headers: &HeaderMap) -> Option<&str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .find_map(|cookie| cookie.trim().strip_prefix(COOKIE)?.strip_prefix('='))
}

impl Server {
    fn person(&self, headers: &HeaderMap) -> std::result::Result<Caller, Response> {
        let person = secret(headers)
            .and_then(|secret| self.api.store().signed_in(secret).ok())
            .flatten();
        person.map(Caller::Person).ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "sign in first" })),
            )
                .into_response()
        })
    }

    /// The person, of a request that this Evoker's own page made.
    fn own_page(&self, headers: &HeaderMap) -> std::result::Result<Caller, Response> {
        if !headers.contains_key(HEADER) {
            return Err((StatusCode::FORBIDDEN, "not from a page of Evoker").into_response());
        }
        self.person(headers)
    }
}

async fn graphql(
    State(server): State<Server>,
    headers: HeaderMap,
    Json(request): Json<async_graphql::Request>,
) -> Response {
    let caller = match server.own_page(&headers) {
        Ok(caller) => caller,
        Err(refused) => return refused,
    };
    let streams = headers
        .get(header::ACCEPT)
        .and_then(|accept| accept.to_str().ok())
        .is_some_and(|accept| accept.contains("text/event-stream"));
    if streams {
        let events = server.api.listen(caller, request).map(|response| {
            let data = serde_json::to_string(&response).unwrap_or_default();
            Ok::<_, Infallible>(Event::default().event("next").data(data))
        });
        return Sse::new(events)
            .keep_alive(KeepAlive::default())
            .into_response();
    }
    Json(server.api.ask(caller, request).await).into_response()
}

/// What no key can do, and the API does not have.
#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Own {
    Answer {
        question: i64,
        answer: String,
    },
    StopWork {
        id: i64,
    },
    AddAgent {
        name: String,
        runtime: String,
        model: String,
        effort: Option<String>,
        at_once: i64,
    },
    ChangeAgent {
        id: i64,
        model: String,
        effort: Option<String>,
        at_once: i64,
        leads: bool,
        retired: bool,
    },
    SetLimit {
        cents: i64,
    },
    SignOut,
}

async fn own(State(server): State<Server>, headers: HeaderMap, Json(own): Json<Own>) -> Response {
    let by = match server.own_page(&headers) {
        Ok(by) => by,
        Err(refused) => return refused,
    };
    let mut store = server.api.store();
    let done = match own {
        Own::Answer { question, answer } => store.answer(&by, question, &answer),
        Own::StopWork { id } => store.stop_work(&by, id),
        Own::AddAgent {
            name,
            runtime,
            model,
            effort,
            at_once,
        } => store
            .add_agent(&by, &name, &runtime, &model, effort.as_deref(), at_once)
            .map(|_| ()),
        Own::ChangeAgent {
            id,
            model,
            effort,
            at_once,
            leads,
            retired,
        } => store.change_agent(&by, id, &model, effort.as_deref(), at_once, leads, retired),
        Own::SetLimit { cents } if cents > 0 => store.set(&by, "limit.work", &cents.to_string()),
        Own::SetLimit { .. } => Err(Error::Refused("the limit is above 0".into())),
        Own::SignOut => store.sign_out(secret(&headers).unwrap_or_default()),
    };
    answer(done)
}

fn answer(done: Result<()>) -> Response {
    match done {
        Ok(()) => Json(json!({})).into_response(),
        Err(error) => {
            let status = match error {
                Error::Missing(_) => StatusCode::NOT_FOUND,
                Error::Refused(_) => StatusCode::UNPROCESSABLE_ENTITY,
                _ => StatusCode::INTERNAL_SERVER_ERROR,
            };
            (status, Json(json!({ "error": error.to_string() }))).into_response()
        }
    }
}

async fn artifact(
    State(server): State<Server>,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Response {
    if let Err(refused) = server.person(&headers) {
        return refused;
    }
    match std::fs::read(server.data.join("artifacts").join(id.to_string())) {
        // An agent made it, so it is never shown as a page of Evoker's.
        Ok(content) => (
            [
                (header::CONTENT_TYPE, "application/octet-stream"),
                (header::CONTENT_DISPOSITION, "attachment"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            content,
        )
            .into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

/// A preview of a link would use it up, so it takes a press.
async fn ask_sign_in() -> Response {
    axum::response::Html(
        "<!doctype html><meta name=viewport content='width=device-width'><title>Evoker</title>\
         <style>body{background:#0b0d10;color:#e8ebee;font:18px system-ui;display:grid;\
         place-items:center;height:90vh}button{font:inherit;padding:14px 28px;border:0;\
         border-radius:10px;background:#c8f542;color:#0b0d10}</style>\
         <form method=post><button>Sign in to Evoker</button></form>",
    )
    .into_response()
}

async fn sign_in(
    State(server): State<Server>,
    headers: HeaderMap,
    Path(code): Path<String>,
) -> Response {
    let secret = match server.api.store().sign_in(&code) {
        Ok(secret) => secret,
        Err(error) => return (StatusCode::FORBIDDEN, error.to_string()).into_response(),
    };
    let secure = headers
        .get("x-forwarded-proto")
        .is_some_and(|proto| proto == "https");
    let cookie = format!(
        "{COOKIE}={secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=5184000{}",
        if secure { "; Secure" } else { "" }
    );
    ([(header::SET_COOKIE, cookie)], Redirect::to("/")).into_response()
}
