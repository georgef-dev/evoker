//! The way to an app that runs ([`crate::apps`]): a port of its own, where only who is signed in to
//! Evoker comes through. The app gets what a browser sends, but for that sign-in, and its own cookies
//! have a name that keeps them apart from those of others. To the app everybody comes from this computer,
//! as many turn away who asks for them by another name.

use std::sync::atomic::Ordering;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use async_graphql::futures_util::{StreamExt, stream};
use axum::Router;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use hyper_util::rt::TokioIo;

use crate::apps::{self, App};
use crate::error::{Result, refused};
use crate::host::Host;
use crate::web::COOKIE;

/// Lets the person point at something in the app. It does nothing until Evoker's page around it asks.
const POINT: &str = include_str!("point.js");
/// Evoker's own addresses at such a port.
const OWN: &str = "/.evoker/";
/// What is between two computers only, and not passed on.
const HOPS: [&str; 7] = [
    "connection",
    "keep-alive",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

#[derive(Clone)]
struct Door {
    host: Arc<Host>,
    app: Arc<App>,
}

/// Opens it, on a thread that knows the server.
pub fn open(host: &Arc<Host>, app: &Arc<App>, port: u16) -> Result<()> {
    let at = host.apps.address();
    let mut tries = 0;
    let listener = loop {
        match std::net::TcpListener::bind((at, port)) {
            Ok(listener) => break listener,
            // The one before it is just closing.
            Err(_) if tries < 40 => tries += 1,
            Err(error) => return refused(format!("port {port}: {error}")),
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    listener.set_nonblocking(true)?;
    let router = Router::new().fallback(pass).with_state(Door {
        host: host.clone(),
        app: app.clone(),
    });
    let Ok(server) = tokio::runtime::Handle::try_current() else {
        return refused("an app can only be opened from Evoker's own page");
    };
    let _in_it = server.enter();
    let listener = tokio::net::TcpListener::from_std(listener)?;
    let serves = server.spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    app.serve(serves.abort_handle());
    Ok(())
}

/// One answer under way. An app is in use while there is one, such as a line that stays open.
struct Under(Arc<App>);

impl Under {
    fn new(app: &Arc<App>) -> Under {
        app.seen();
        app.busy.fetch_add(1, Ordering::Relaxed);
        Under(app.clone())
    }
}

impl Drop for Under {
    fn drop(&mut self) {
        self.0.seen();
        self.0.busy.fetch_sub(1, Ordering::Relaxed);
    }
}

fn say(status: StatusCode, text: &'static str) -> Response {
    (status, text).into_response()
}

async fn pass(State(door): State<Door>, request: Request) -> Response {
    let signed_in = crate::web::secret(request.headers())
        .and_then(|secret| door.host.api.store().signed_in(secret).ok())
        .flatten();
    // Where an add-on is only tried, whoever opens it is the person.
    if signed_in.is_none() && !door.host.is_trying() {
        // Evoker's page asks this to find out whether the device reaches the port at all.
        return say(StatusCode::UNAUTHORIZED, "Sign in to Evoker first.");
    }
    let path = request.uri().path();
    if let Some(own) = path.strip_prefix(OWN) {
        return match own {
            "enter" => enter(&door.app),
            _ => StatusCode::NOT_FOUND.into_response(),
        };
    }
    if door.app.state() != apps::State::Up {
        return say(StatusCode::SERVICE_UNAVAILABLE, "This is not running now.");
    }
    let under = Under::new(&door.app);
    if door.app.pages().is_some() {
        return page(&door.app, request.uri().path());
    }
    match ask(&door.app, request, under).await {
        Ok(answer) => answer,
        Err(_) => say(StatusCode::BAD_GATEWAY, "The app did not answer."),
    }
}

/// The first thing that is opened: what another app left at this port goes away.
fn enter(app: &App) -> Response {
    let mut answer = (StatusCode::SEE_OTHER, [(header::LOCATION, "/")]).into_response();
    answer
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if !app.cleared.swap(true, Ordering::Relaxed) {
        // Not its cookies: a browser would take away Evoker's own with them.
        answer.headers_mut().insert(
            "clear-site-data",
            HeaderValue::from_static("\"cache\", \"storage\""),
        );
    }
    answer
}

/// A file of an app that is only pages.
fn page(app: &App, path: &str) -> Response {
    let read = || -> Option<(std::path::PathBuf, Vec<u8>)> {
        let folder = app.pages()?.canonicalize().ok()?;
        let path = percent(path)?;
        if path.split('/').any(|part| part.starts_with('.')) {
            return None;
        }
        let mut file = folder.join(path.trim_start_matches('/'));
        if file.is_dir() {
            file = file.join("index.html");
        } else if !file.exists() {
            let page = std::path::PathBuf::from(format!("{}.html", file.display()));
            // One page may stand for all addresses. A file that is missing is still missing.
            file = if page.is_file() {
                page
            } else if file.extension().is_none() {
                folder.join("index.html")
            } else {
                return None;
            };
        }
        // A link leads nowhere outside it.
        let file = file.canonicalize().ok()?;
        file.starts_with(&folder)
            .then(|| std::fs::read(&file).ok().map(|content| (file, content)))?
    };
    let Some((file, mut content)) = read() else {
        return say(StatusCode::NOT_FOUND, "There is no such page.");
    };
    let kind = mime_guess::from_path(&file).first_or_octet_stream();
    if kind.essence_str() == "text/html" {
        content.extend_from_slice(script().as_bytes());
    }
    let kind = match kind.type_() == "text" {
        true => format!("{kind}; charset=utf-8"),
        false => kind.to_string(),
    };
    (
        [
            (header::CONTENT_TYPE, kind),
            (header::CACHE_CONTROL, "no-cache".into()),
        ],
        content,
    )
        .into_response()
}

fn percent(path: &str) -> Option<String> {
    let mut out = Vec::new();
    let mut bytes = path.bytes();
    while let Some(one) = bytes.next() {
        out.push(if one == b'%' {
            let digits = [bytes.next()?, bytes.next()?];
            u8::from_str_radix(std::str::from_utf8(&digits).ok()?, 16).ok()?
        } else {
            one
        });
    }
    String::from_utf8(out)
        .ok()
        .filter(|path| !path.contains('\0'))
}

type Failed = Box<dyn std::error::Error + Send + Sync>;

async fn ask(
    app: &App,
    mut request: Request,
    under: Under,
) -> std::result::Result<Response, Failed> {
    let mark = app.mark();
    let asks_page = request.method() == Method::GET
        && request
            .headers()
            .get(header::ACCEPT)
            .and_then(|accept| accept.to_str().ok())
            .is_some_and(|accept| accept.contains("text/html"));
    let upgrades = request.headers().get(header::UPGRADE).cloned();
    let theirs = upgrades.is_some().then(|| hyper::upgrade::on(&mut request));
    let (mut head, body) = request.into_parts();
    let outside = head
        .headers
        .get(header::HOST)
        .and_then(|host| host.to_str().ok())
        .or(head.uri.authority().map(|host| host.as_str()))
        .map(str::to_owned);
    head.version = axum::http::Version::HTTP_11;
    head.extensions.clear();
    let address = head.uri.path_and_query().map_or("/", |path| path.as_str());
    head.uri = address.parse()?;
    without_hops(&mut head.headers);
    from_here(&mut head.headers, outside.as_deref(), app.port);
    if let Some(what) = &upgrades {
        head.headers.insert(header::UPGRADE, what.clone());
        head.headers
            .insert(header::CONNECTION, HeaderValue::from_static("upgrade"));
    }
    own_cookies(&mut head.headers, &mark);
    if asks_page {
        // So that something can be added to it.
        head.headers.insert(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("identity"),
        );
        // And it is asked for anew, as one the browser kept has what an Evoker before this one added.
        for name in [header::IF_NONE_MATCH, header::IF_MODIFIED_SINCE] {
            head.headers.remove(name);
        }
    }
    let stream = tokio::net::TcpStream::connect(("127.0.0.1", app.port)).await?;
    let (mut sender, connection) = hyper::client::conn::http1::Builder::new()
        .handshake::<_, Body>(TokioIo::new(stream))
        .await?;
    tokio::spawn(connection.with_upgrades());
    let mut answer = sender
        .send_request(axum::http::Request::from_parts(head, body))
        .await?;
    if answer.status() == StatusCode::SWITCHING_PROTOCOLS {
        let ours = hyper::upgrade::on(&mut answer);
        if let Some(theirs) = theirs {
            tokio::spawn(async move {
                let _under = under;
                if let (Ok(ours), Ok(theirs)) = (ours.await, theirs.await) {
                    let (mut ours, mut theirs) = (TokioIo::new(ours), TokioIo::new(theirs));
                    let _ = tokio::io::copy_bidirectional(&mut ours, &mut theirs).await;
                }
            });
        }
        let (mut head, _) = answer.into_parts();
        mark_cookies(&mut head.headers, &mark);
        stay_outside(&mut head.headers, app.port);
        return Ok(Response::from_parts(head, Body::empty()));
    }
    let (mut head, body) = answer.into_parts();
    without_hops(&mut head.headers);
    mark_cookies(&mut head.headers, &mark);
    stay_outside(&mut head.headers, app.port);
    let is_page = asks_page
        && !head.headers.contains_key(header::CONTENT_ENCODING)
        && ![StatusCode::NOT_MODIFIED, StatusCode::NO_CONTENT].contains(&head.status)
        && head
            .headers
            .get(header::CONTENT_TYPE)
            .is_some_and(|kind| kind.as_bytes().starts_with(b"text/html"));
    frame(&mut head.headers, is_page);
    let pieces = Body::new(body).into_data_stream().map(move |piece| {
        // It is under way until the last piece is through.
        let _ = &under;
        piece
    });
    let body = if is_page {
        head.headers.remove(header::CONTENT_LENGTH);
        let last = stream::once(async { Ok(axum::body::Bytes::from_static(script().as_bytes())) });
        Body::from_stream(pieces.chain(last))
    } else {
        Body::from_stream(pieces)
    };
    Ok(Response::from_parts(head, body))
}

fn without_hops(headers: &mut HeaderMap) {
    // Others can be named there.
    let named: Vec<HeaderName> = headers
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|names| names.to_str().ok())
        .flat_map(|names| names.split(','))
        .filter_map(|name| name.trim().parse().ok())
        .collect();
    for name in named {
        headers.remove(name);
    }
    for name in HOPS {
        headers.remove(name);
    }
}

/// Has the app see its own address on this computer, and nothing of the name Evoker has outside or of who
/// is on the way there. A page of somewhere else stays one, so that the app can still turn it away.
fn from_here(headers: &mut HeaderMap, outside: Option<&str>, port: u16) {
    let here = format!("localhost:{port}");
    for name in [header::ORIGIN, header::REFERER] {
        let own = headers
            .get(&name)
            .and_then(|from| from.to_str().ok())
            .and_then(|from| from.split_once("://"))
            .and_then(|(_, rest)| {
                let end = rest.find('/').unwrap_or(rest.len());
                let (host, path) = rest.split_at(end);
                let same = outside.is_some_and(|outside| host.eq_ignore_ascii_case(outside));
                same.then(|| format!("http://{here}{path}"))
            });
        if let Some(own) = own.and_then(|own| HeaderValue::from_str(&own).ok()) {
            headers.insert(name, own);
        }
    }
    let told: Vec<HeaderName> = headers
        .keys()
        .filter(|name| {
            let name = name.as_str();
            name.starts_with("x-forwarded-")
                || name.starts_with("tailscale-")
                || ["forwarded", "x-real-ip"].contains(&name)
        })
        .cloned()
        .collect();
    for name in told {
        headers.remove(name);
    }
    if let Ok(here) = HeaderValue::from_str(&here) {
        headers.insert(header::HOST, here);
    }
}

/// Where the app sends a browser to its address on this computer, it stays at the one it came by.
fn stay_outside(headers: &mut HeaderMap, port: u16) {
    let path = headers
        .get(header::LOCATION)
        .and_then(|to| to.to_str().ok())
        .and_then(|to| {
            let rest = to.split_once("://")?.1;
            let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
            let (host, path) = rest.split_at(end);
            let own = ["localhost", "127.0.0.1", "[::1]"]
                .iter()
                .any(|name| host == format!("{name}:{port}"));
            own.then(|| match path.starts_with('/') {
                // Two of them would lead to another computer.
                true => format!("/{}", path.trim_start_matches('/')),
                false => format!("/{path}"),
            })
        });
    if let Some(path) = path.and_then(|path| HeaderValue::from_str(&path).ok()) {
        headers.insert(header::LOCATION, path);
    }
}

/// Whether a cookie is one of an app, under the name it has outside.
fn is_marked(name: &str) -> bool {
    name.strip_prefix("app")
        .and_then(|rest| rest.split_once('.'))
        .is_some_and(|(mark, _)| {
            mark.starts_with(|c: char| c.is_ascii_digit())
                && mark.chars().all(|c| c.is_ascii_alphanumeric())
        })
}

/// What an app gets of the browser's cookies: its own, and what a script set. Never Evoker's.
fn own_cookies(headers: &mut HeaderMap, mark: &str) {
    let given: Vec<String> = headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|cookies| cookies.to_str().ok())
        .flat_map(|cookies| cookies.split(';'))
        .filter_map(|cookie| {
            let cookie = cookie.trim();
            let name = cookie
                .split_once('=')
                .map_or(cookie, |(name, _)| name)
                .trim();
            match cookie.strip_prefix(mark) {
                Some(its) => Some(its.to_owned()),
                None if name == COOKIE || is_marked(name) => None,
                None => Some(cookie.to_owned()),
            }
        })
        .collect();
    headers.remove(header::COOKIE);
    if let Ok(cookies) = HeaderValue::from_str(&given.join("; "))
        && !given.is_empty()
    {
        headers.insert(header::COOKIE, cookies);
    }
}

/// Marks the cookies that no script reads, which is what sign-ins use, and any that has Evoker's name.
fn mark_cookies(headers: &mut HeaderMap, mark: &str) {
    let set: Vec<HeaderValue> = headers
        .get_all(header::SET_COOKIE)
        .iter()
        .cloned()
        .collect();
    headers.remove(header::SET_COOKIE);
    for cookie in set {
        let Ok(text) = cookie.to_str() else { continue };
        let name = text.split(['=', ';']).next().unwrap_or_default().trim();
        let hidden = text
            .split(';')
            .skip(1)
            .any(|part| part.trim().eq_ignore_ascii_case("httponly"));
        let kept = if hidden || name == COOKIE || is_marked(name) {
            HeaderValue::from_str(&format!("{mark}{}", text.trim_start())).unwrap_or(cookie)
        } else {
            cookie
        };
        headers.append(header::SET_COOKIE, kept);
    }
}

/// Lets Evoker's page show it, and what is added to a page run. Its other rules stay.
fn frame(headers: &mut HeaderMap, is_page: bool) {
    headers.remove(header::X_FRAME_OPTIONS);
    let rules: Vec<String> = headers
        .get_all(header::CONTENT_SECURITY_POLICY)
        .iter()
        .filter_map(|rules| rules.to_str().ok())
        .map(|rules| relax(rules, is_page))
        .collect();
    headers.remove(header::CONTENT_SECURITY_POLICY);
    for rules in rules.iter().filter(|rules| !rules.is_empty()) {
        if let Ok(rules) = HeaderValue::from_str(rules) {
            headers.append(header::CONTENT_SECURITY_POLICY, rules);
        }
    }
}

fn relax(rules: &str, is_page: bool) -> String {
    let mut all: Vec<Vec<&str>> = rules
        .split(';')
        .map(|rule| rule.split_whitespace().collect::<Vec<_>>())
        .filter(|rule| {
            rule.first()
                .is_some_and(|name| !name.eq_ignore_ascii_case("frame-ancestors"))
        })
        .collect();
    let find = |all: &[Vec<&str>], wanted: &str| {
        all.iter()
            .position(|rule| rule[0].eq_ignore_ascii_case(wanted))
    };
    let mark = hash();
    let scripts = ["script-src-elem", "script-src", "default-src"]
        .iter()
        .find_map(|name| find(&all, name));
    if let Some(at) = scripts.filter(|_| is_page) {
        let strict = |source: &&str| source.starts_with("'nonce-") || source.starts_with("'sha");
        let open = all[at].contains(&"'unsafe-inline'") && !all[at].iter().any(strict);
        if !open {
            let mut rule: Vec<&str> = all[at]
                .iter()
                .copied()
                .filter(|source| *source != "'none'")
                .collect();
            rule.push(mark);
            // What holds for everything else stays as it was.
            if all[at][0].eq_ignore_ascii_case("default-src") {
                rule[0] = "script-src";
                all.push(rule);
            } else {
                all[at] = rule;
            }
        }
    }
    all.iter()
        .map(|rule| rule.join(" "))
        .collect::<Vec<_>>()
        .join("; ")
}

fn script() -> &'static str {
    static SCRIPT: OnceLock<String> = OnceLock::new();
    SCRIPT.get_or_init(|| format!("<script>{POINT}</script>"))
}

fn hash() -> &'static str {
    static HASH: OnceLock<String> = OnceLock::new();
    HASH.get_or_init(|| {
        let hash = ring::digest::digest(&ring::digest::SHA256, POINT.as_bytes());
        format!("'sha256-{}'", STANDARD.encode(hash))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(name: HeaderName, values: &[&str]) -> HeaderMap {
        let mut headers = HeaderMap::new();
        for value in values {
            headers.append(name.clone(), value.parse().unwrap());
        }
        headers
    }

    #[test]
    fn an_app_gets_its_own_cookies_and_never_evokers() {
        let sent = [
            "evoker=secret; app2.sid=mine; theme=dark",
            "app3.sid=other; app2w5.sid=tried",
        ];
        let mut headers = with(header::COOKIE, &sent);
        own_cookies(&mut headers, "app2.");
        assert_eq!(headers[header::COOKIE], "sid=mine; theme=dark");
        let mut only = with(header::COOKIE, &["evoker=secret"]);
        own_cookies(&mut only, "app2.");
        assert!(!only.contains_key(header::COOKIE));
    }

    #[test]
    fn an_app_is_asked_as_on_this_computer_whatever_name_evoker_has() {
        let outside = Some("home.example.net:7780");
        let mut headers = with(header::HOST, &["home.example.net:7780"]);
        headers.insert(
            header::ORIGIN,
            "https://home.example.net:7780".parse().unwrap(),
        );
        headers.insert(
            header::REFERER,
            "https://home.example.net:7780/a?b".parse().unwrap(),
        );
        headers.insert("x-forwarded-host", "home.example.net".parse().unwrap());
        headers.insert("tailscale-user-login", "ann@example.com".parse().unwrap());
        from_here(&mut headers, outside, 4000);
        assert_eq!(headers[header::HOST], "localhost:4000");
        assert_eq!(headers[header::ORIGIN], "http://localhost:4000");
        assert_eq!(headers[header::REFERER], "http://localhost:4000/a?b");
        assert_eq!(headers.len(), 3);
        // Other apps, other sites and pages without an address are not the app.
        for other in [
            "https://home.example.net:7781",
            "https://bad.example",
            "null",
        ] {
            let mut headers = with(header::ORIGIN, &[other]);
            from_here(&mut headers, outside, 4000);
            assert_eq!(headers[header::ORIGIN], other);
        }
    }

    #[test]
    fn who_is_sent_on_by_an_app_stays_at_the_address_they_came_by() {
        for (to, is) in [
            ("http://localhost:4000/in?a=1", "/in?a=1"),
            ("http://127.0.0.1:4000", "/"),
            ("http://localhost:4000//bad.example", "/bad.example"),
            ("/in", "/in"),
            ("https://github.com/login", "https://github.com/login"),
            ("http://localhost:4001/", "http://localhost:4001/"),
        ] {
            let mut headers = with(header::LOCATION, &[to]);
            stay_outside(&mut headers, 4000);
            assert_eq!(headers[header::LOCATION], is);
        }
    }

    #[test]
    fn a_sign_in_of_an_app_is_marked_and_cannot_take_evokers_place() {
        let set = [
            "sid=1; Path=/; HttpOnly; SameSite=Lax",
            "theme=dark; Path=/",
            "evoker=mine; Path=/",
            "app9.sid=x",
        ];
        let mut headers = with(header::SET_COOKIE, &set);
        mark_cookies(&mut headers, "app2.");
        let all: Vec<_> = headers.get_all(header::SET_COOKIE).iter().collect();
        assert_eq!(all[0], "app2.sid=1; Path=/; HttpOnly; SameSite=Lax");
        assert_eq!(all[1], "theme=dark; Path=/");
        assert_eq!(all[2], "app2.evoker=mine; Path=/");
        assert_eq!(all[3], "app2.app9.sid=x");
    }

    #[test]
    fn its_rules_stay_but_for_the_frame_and_our_script() {
        let mark = hash();
        assert_eq!(relax("frame-ancestors 'none'", true), "");
        assert_eq!(
            relax("default-src 'self'; frame-ancestors 'none'", true),
            format!("default-src 'self'; script-src 'self' {mark}")
        );
        assert_eq!(
            relax("script-src 'none'; img-src *", true),
            format!("script-src {mark}; img-src *")
        );
        // A hash would switch it off for the app's own.
        assert_eq!(
            relax("script-src 'unsafe-inline'", true),
            "script-src 'unsafe-inline'"
        );
        assert_eq!(relax("default-src 'self'", false), "default-src 'self'");
        assert!(!POINT.contains("</script"));
    }

    #[test]
    fn an_address_is_read_as_it_was_meant() {
        assert_eq!(percent("/a%20b").as_deref(), Some("/a b"));
        assert_eq!(percent("/%2e%2e/x").as_deref(), Some("/../x"));
        assert_eq!(percent("/%0"), None);
        assert_eq!(percent("/%00"), None);
    }
}
