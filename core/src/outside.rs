//! Reaches the internet for an add-on's program, which has no network of its own. Only the sites a
//! person allowed, never this computer or its network, and a key only to the site it is for.

use std::collections::BTreeMap;
use std::io::Read;
use std::net::IpAddr;
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::Deserialize;
use serde_json::{Value, json};
use ureq::config::Config;
use ureq::http::{Request, Uri, header};
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};
use url::Url;

use crate::error::{Error, Result, refused};

const TIME: Duration = Duration::from_secs(25);
const MAX_ANSWER: u64 = 10 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Fetch {
    pub url: String,
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    #[serde(default)]
    pub body: Option<String>,
}

/// A key, and the only site it goes to.
#[derive(Debug, Clone)]
pub struct Key {
    pub name: String,
    pub site: String,
    pub value: String,
}

/// Whether this is a site a person can allow: `api.example.com`, `*.example.com`, or `*` for all.
pub fn is_site(site: &str) -> bool {
    let name = site.strip_prefix("*.").unwrap_or(site);
    let labels: Vec<&str> = name.split('.').collect();
    site == "*"
        || name.len() <= 200
            && labels.len() >= 2
            && labels.iter().all(|label| {
                !label.is_empty()
                    && label.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
            })
            // An address of numbers is not the name of a site.
            && labels.last().is_some_and(|last| last.contains(|c: char| c.is_ascii_lowercase()))
}

fn covers(site: &str, host: &str) -> bool {
    match site.strip_prefix("*.") {
        _ if site == "*" => true,
        Some(above) => host
            .strip_suffix(above)
            .is_some_and(|rest| rest.ends_with('.')),
        None => site == host,
    }
}

/// Puts keys in the place of `{{name}}`. None if one is for another site.
fn with_keys(text: &str, host: &str, keys: &[Key]) -> Result<Option<String>> {
    let mut text = text.to_owned();
    while let Some((before, rest)) = text.split_once("{{") {
        let Some((name, after)) = rest.split_once("}}") else {
            break;
        };
        let Some(key) = keys.iter().find(|key| key.name == name) else {
            return refused(format!(
                "the person has not given the key {name} yet, in Settings"
            ));
        };
        if !covers(&key.site, host) {
            return Ok(None);
        }
        if key.value.contains("{{") {
            return refused(format!("the key {name} cannot be used"));
        }
        text = format!("{before}{}{after}", key.value);
    }
    Ok(Some(text))
}

fn agent() -> ureq::Agent {
    let config = Config::builder()
        .https_only(true)
        .http_status_as_error(false)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .proxy(None)
        .timeout_global(Some(TIME))
        .user_agent("Evoker")
        .build();
    ureq::Agent::with_parts(config, DefaultConnector::default(), Outside::default())
}

/// Sends something to an address on the internet, and gives the status with the beginning of what
/// it answered.
pub fn post(url: &str, headers: &[(&str, String)], body: &[u8]) -> Result<(u16, String)> {
    let host = host_of(url)?;
    let mut request = agent().post(url);
    for (name, value) in headers {
        request = request.header(*name, value);
    }
    let mut answer = request
        .send(body)
        .map_err(|error| Error::Refused(format!("{host}: {error}")))?;
    let mut said = Vec::new();
    answer
        .body_mut()
        .as_reader()
        .take(300)
        .read_to_end(&mut said)?;
    Ok((
        answer.status().as_u16(),
        String::from_utf8_lossy(&said).into_owned(),
    ))
}

/// Asks another service something in JSON.
pub fn json(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body: Option<&Value>,
) -> Result<(u16, Value)> {
    let host = host_of(url)?;
    let mut request = Request::builder().method(method).uri(url);
    for (name, value) in headers {
        request = request.header(*name, value);
    }
    let wrong = |error: ureq::http::Error| Error::Refused(format!("the request: {error}"));
    let answer = match body.filter(|body| !body.is_null()) {
        Some(body) => agent().run(
            request
                .header("Content-Type", "application/json")
                .body(body.to_string())
                .map_err(wrong)?,
        ),
        None => agent().run(request.body(()).map_err(wrong)?),
    };
    let mut answer = answer.map_err(|error| Error::Refused(format!("{host}: {error}")))?;
    let mut said = Vec::new();
    answer
        .body_mut()
        .as_reader()
        .take(MAX_ANSWER)
        .read_to_end(&mut said)?;
    Ok((
        answer.status().as_u16(),
        serde_json::from_slice(&said).unwrap_or_default(),
    ))
}

pub fn fetch(asked: &Fetch, sites: &[String], keys: &[Key]) -> Result<Value> {
    let agent = agent();
    let mut method = asked
        .method
        .as_deref()
        .unwrap_or("GET")
        .to_ascii_uppercase();
    let mut body = asked.body.clone();
    let mut url = asked.url.clone();
    for _ in 0..=MAX_REDIRECTS {
        let host = host_of(&url)?;
        if !sites.iter().any(|site| covers(site, &host)) {
            return refused(format!(
                "it may not reach {host}: only {}",
                sites.join(", ")
            ));
        }
        let Some(whole) = with_keys(&url, &host, keys)? else {
            return refused(format!("a key in the address is not for {host}"));
        };
        let whole =
            Url::parse(&whole).map_err(|_| Error::Refused("that is not an address".into()))?;
        // A key can change what follows the site, and nothing before.
        if whole.host_str() != Some(host.as_str()) {
            return refused("a key belongs after the site in an address");
        }
        let mut request = Request::builder()
            .method(method.as_str())
            .uri(whole.as_str());
        for (name, value) in &asked.headers {
            // What a redirect leads to does not get another site's key.
            if let Some(value) = with_keys(value, &host, keys)? {
                request = request.header(name, value);
            }
        }
        let wrong = |error: ureq::http::Error| Error::Refused(format!("the request: {error}"));
        let answer = match &body {
            Some(body) => agent.run(request.body(body.as_str()).map_err(wrong)?),
            None => agent.run(request.body(()).map_err(wrong)?),
        };
        let mut answer = answer.map_err(|error| Error::Refused(format!("{host}: {error}")))?;
        let status = answer.status().as_u16();
        let to = answer
            .headers()
            .get(header::LOCATION)
            .and_then(|to| to.to_str().ok());
        if let (301 | 302 | 303 | 307 | 308, Some(to)) = (status, to) {
            url = whole
                .join(to)
                .map_err(|_| Error::Refused(format!("{host} leads nowhere")))?
                .into();
            if status < 307 && method != "GET" && method != "HEAD" {
                method = "GET".into();
                body = None;
            }
            continue;
        }
        let headers: BTreeMap<String, String> = answer
            .headers()
            .iter()
            .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_owned())))
            .collect();
        let mut content = Vec::new();
        answer
            .body_mut()
            .as_reader()
            .take(MAX_ANSWER + 1)
            .read_to_end(&mut content)?;
        if content.len() as u64 > MAX_ANSWER {
            return refused(format!("{host} answered with more than 10 MB"));
        }
        let mut said = json!({ "status": status, "headers": headers });
        match String::from_utf8(content) {
            Ok(text) => said["body"] = text.into(),
            Err(raw) => said["base64"] = STANDARD.encode(raw.as_bytes()).into(),
        }
        return Ok(said);
    }
    refused("it leads from one address to another without end")
}

pub(crate) fn host_of(url: &str) -> Result<String> {
    let url = Url::parse(url).map_err(|_| Error::Refused("that is not an address".into()))?;
    let plain = url.scheme() == "https" && url.username().is_empty() && url.password().is_none();
    let usual = url.port().is_none();
    match url.host_str() {
        Some(host) if plain && usual && is_site(host) => Ok(host.to_owned()),
        _ => refused("give an address like https://example.com/page"),
    }
}

/// Finds only addresses out on the internet, whatever a site's name leads to.
#[derive(Debug, Default)]
struct Outside(DefaultOne);

#[derive(Default)]
struct DefaultOne(DefaultResolver);

impl std::fmt::Debug for DefaultOne {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("DefaultResolver")
    }
}

impl Resolver for Outside {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> std::result::Result<ResolvedSocketAddrs, ureq::Error> {
        let found = self.0.0.resolve(uri, config, timeout)?;
        if found.iter().all(|to| is_outside(to.ip())) {
            Ok(found)
        } else {
            Err(ureq::Error::HostNotFound)
        }
    }
}

fn is_outside(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_documentation()
                || a == 0
                || a >= 224
                // Shared, as Tailscale uses it.
                || (a == 100 && (64..128).contains(&b))
                || (a == 192 && b == 0 && c == 0)
                || (a == 198 && (18..20).contains(&b)))
        }
        IpAddr::V6(ip) => {
            if let Some(ip) = ip.to_ipv4_mapped() {
                return is_outside(ip.into());
            }
            // What is given out for the internet, without the ways into other networks.
            let [a, b, ..] = ip.segments();
            (0x2000..0x4000).contains(&a) && a != 0x2002 && !(a == 0x2001 && b < 0x200)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_internet_is_outside() {
        for ip in [
            "127.0.0.1",
            "10.1.2.3",
            "192.168.1.1",
            "172.20.0.1",
            "100.100.1.1",
            "169.254.169.254",
            "0.0.0.0",
            "::1",
            "::",
            "fd7a:115c:a1e0::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "64:ff9b::7f00:1",
            "2002:7f00:1::",
        ] {
            assert!(!is_outside(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["1.1.1.1", "140.82.121.4", "2606:4700:4700::1111"] {
            assert!(is_outside(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn a_site_is_a_name_and_covers_no_other() {
        for site in ["*", "example.com", "*.example.com", "api.some-site.co.uk"] {
            assert!(is_site(site), "{site}");
        }
        for site in [
            "",
            "localhost",
            "127.0.0.1",
            "example.com/x",
            "*.*",
            "a.*",
            "Example.com",
            "a b.com",
            "x.com;",
            "https://x.com",
        ] {
            assert!(!is_site(site), "{site}");
        }
        assert!(
            covers("*.example.com", "a.example.com") && !covers("*.example.com", "notexample.com")
        );
        assert!(!covers("*.example.com", "example.com") && !covers("example.com", "a.example.com"));
    }

    #[test]
    fn a_request_outside_what_was_allowed_goes_nowhere() {
        let try_it = |url: &str, sites: &[&str]| {
            let asked = Fetch {
                url: url.into(),
                method: None,
                headers: BTreeMap::new(),
                body: None,
            };
            let sites: Vec<String> = sites.iter().map(|site| (*site).to_owned()).collect();
            fetch(&asked, &sites, &[]).unwrap_err().to_string()
        };
        assert!(try_it("https://other.com/", &["example.com"]).contains("may not reach other.com"));
        for url in [
            "http://example.com/",
            "https://127.0.0.1/",
            "https://localhost/",
            "https://a@example.com/",
            "https://example.com:8443/",
            "file:///etc/passwd",
            "https://[::1]/",
            "https://2130706433/",
        ] {
            assert!(
                try_it(url, &["*"]).contains("give an address like"),
                "{url}"
            );
        }
    }

    #[test]
    fn a_key_goes_only_to_its_site() {
        let keys = [Key {
            name: "token".into(),
            site: "api.example.com".into(),
            value: "s3cret".into(),
        }];
        let with = |host| with_keys("Bearer {{token}}", host, &keys).unwrap();
        assert_eq!(with("api.example.com").as_deref(), Some("Bearer s3cret"));
        assert_eq!(with("evil.com"), None);
        assert!(with_keys("{{other}}", "api.example.com", &keys).is_err());
        assert_eq!(
            with_keys("{{open", "a.com", &keys).unwrap().as_deref(),
            Some("{{open")
        );
    }
}
