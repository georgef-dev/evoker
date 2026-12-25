//! Connectors offer models: a program that runs agents, with how it signs in. An agent is somebody
//! with a name who uses one of those models.

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Duration;

use serde_json::{Value, json};

use crate::error::{Error, Result, refused};
use crate::runtime::Runtime;

/// Services a key can be for, in Pi: its name for it, a person's, and where Pi reads the key.
pub const SERVICES: [(&str, &str, &str); 8] = [
    ("anthropic", "Anthropic", "ANTHROPIC_API_KEY"),
    ("openai", "OpenAI", "OPENAI_API_KEY"),
    ("openrouter", "OpenRouter", "OPENROUTER_API_KEY"),
    ("google", "Google Gemini", "GEMINI_API_KEY"),
    ("xai", "xAI", "XAI_API_KEY"),
    ("deepseek", "DeepSeek", "DEEPSEEK_API_KEY"),
    ("mistral", "Mistral", "MISTRAL_API_KEY"),
    ("groq", "Groq", "GROQ_API_KEY"),
];
/// How an address of the person's own is spoken to: our name for it, and Pi's.
pub const OWN: [(&str, &str); 2] = [
    ("like-openai", "openai-completions"),
    ("like-anthropic", "anthropic-messages"),
];
const OWN_KEY: &str = "EVOKER_KEY";
/// What Pi calls the person's own service.
const OWN_NAME: &str = "own";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Connector {
    pub id: i64,
    pub name: String,
    pub runtime: Runtime,
    pub service: Option<String>,
    pub url: Option<String>,
    pub key: Option<String>,
}

impl Connector {
    /// Whether it is signed in as the program is on this computer.
    pub fn is_computers(&self) -> bool {
        self.key.is_none() && self.url.is_none()
    }

    pub fn check(&self) -> Result<()> {
        let service = self.service.as_deref();
        let own = service.is_some_and(|name| OWN.iter().any(|(own, _)| *own == name));
        let known = service.is_some_and(|name| SERVICES.iter().any(|(one, ..)| *one == name));
        match self.runtime {
            Runtime::Pi if service.is_none() && self.is_computers() => {}
            Runtime::Pi if own => {
                let url = self.url.as_deref().unwrap_or_default();
                let host = url
                    .strip_prefix("https://")
                    .or(url.strip_prefix("http://"))
                    .unwrap_or_default();
                if host.is_empty() || url.contains(char::is_whitespace) {
                    return refused("write its address like https://models.example.com/v1");
                }
            }
            Runtime::Pi if known && self.url.is_none() => {
                if self.key.is_none() {
                    return refused("give it a token");
                }
            }
            Runtime::Pi => return refused("that service is not known"),
            _ if service.is_some() || self.url.is_some() => {
                return refused("only Pi can use another service");
            }
            _ => {}
        }
        if self
            .key
            .as_deref()
            .is_some_and(|key| key.is_empty() || key.chars().any(|c| c.is_control() || c == ' '))
        {
            return refused("that is not a token");
        }
        Ok(())
    }

    /// The name of its key in the environment, and the key.
    pub fn secret(&self) -> Option<(&'static str, &str)> {
        let key = self.key.as_deref()?;
        let name = match self.runtime {
            // What `claude setup-token` gives, for a subscription.
            Runtime::Claude if key.starts_with("sk-ant-oat") => "CLAUDE_CODE_OAUTH_TOKEN",
            Runtime::Claude => "ANTHROPIC_API_KEY",
            Runtime::Codex => "CODEX_API_KEY",
            Runtime::Pi => {
                let service = self.service.as_deref().unwrap_or_default();
                SERVICES
                    .iter()
                    .find(|(name, ..)| *name == service)
                    .map_or(OWN_KEY, |(.., variable)| variable)
            }
        };
        Some((name, key))
    }

    /// Files its program needs in its folder, besides a sign-in. `evoker` is this program as the
    /// sandbox has it.
    pub fn files(&self, model: &str, thinks: bool, evoker: &str) -> Vec<(&'static str, String)> {
        if self.runtime != Runtime::Pi {
            return Vec::new();
        }
        let tools = json!({ "mcpServers": { "evoker": {
            "command": evoker, "args": ["tools"], "exposure": "direct",
        } } });
        let mut files = vec![("mcp.json", tools.to_string())];
        if let Some(url) = &self.url {
            let api = OWN
                .iter()
                .find(|(name, _)| Some(*name) == self.service.as_deref())
                .map_or(OWN[0].1, |(_, api)| api);
            // It wants a key, also when the service does not.
            let key = match self.key {
                Some(_) => format!("${OWN_KEY}"),
                None => "none".into(),
            };
            let models = json!({ "providers": { OWN_NAME: {
                "baseUrl": url, "api": api, "apiKey": key,
                "models": [{ "id": model, "reasoning": thinks, "input": ["text", "image"] }],
            } } });
            files.push(("models.json", models.to_string()));
        }
        files
    }

    /// Whose model it is, as Pi names them. None is said by the model's name itself.
    pub fn provider(&self) -> Option<&str> {
        if self.url.is_some() {
            return Some(OWN_NAME);
        }
        self.service.as_deref()
    }

    /// Why it cannot work now, as far as can be seen without asking the service.
    pub fn problem(&self) -> Option<String> {
        let (program, title) = (self.runtime.to_string(), self.runtime.title());
        if crate::sandbox::found(&program).is_none() {
            return Some(format!("{title} is not on the computer Evoker runs on"));
        }
        if !self.is_computers() {
            return None;
        }
        let (dir, login) = self.runtime.login();
        let home = PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(dir);
        let signed_in = |file: &str| {
            std::fs::read(home.join(file))
                .ok()
                .and_then(|content| serde_json::from_slice::<Value>(&content).ok())
                .is_some_and(|value| value.as_object().is_some_and(|all| !all.is_empty()))
        };
        // Pi may know services that need no sign-in.
        let ready = signed_in(login) || (self.runtime == Runtime::Pi && signed_in("models.json"));
        let how = match self.runtime {
            // A Mac keeps its sign-in where no program in a sandbox gets at it.
            Runtime::Claude if crate::sandbox::ON_MAC => {
                return (!ready).then(|| {
                    format!(
                        "{title} on a Mac needs a token: run claude setup-token there, and add what it \
                         gives as a connector under Agents"
                    )
                });
            }
            Runtime::Claude => "run claude there, and /login in it",
            Runtime::Codex => "run codex login there",
            Runtime::Pi => "run pi there, and /login in it",
        };
        (!ready).then(|| {
            format!(
                "{title} is not signed in on the computer Evoker runs on: {how}, or add a token"
            )
        })
    }

    /// The models it offers, as far as they can be known: their names, and a person's names for them.
    pub fn models(&self) -> Result<Vec<(String, String)>> {
        let plain = |id: &str| (id.to_owned(), id.to_owned());
        if let Some(url) = &self.url {
            return Ok(self.ask_own(url)?.iter().map(|id| plain(id)).collect());
        }
        match self.runtime {
            Runtime::Claude => Ok([
                ("opus", "Opus"),
                ("sonnet", "Sonnet"),
                ("haiku", "Haiku"),
                ("fable", "Fable"),
            ]
            .map(|(id, title)| (id.into(), title.into()))
            .into()),
            Runtime::Codex => {
                let home = PathBuf::from(std::env::var_os("HOME").unwrap_or_default());
                let known: Value = std::fs::read(home.join(".codex/models_cache.json"))
                    .ok()
                    .and_then(|content| serde_json::from_slice(&content).ok())
                    .unwrap_or_default();
                Ok(known["models"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|model| model["visibility"].as_str().is_none_or(|v| v == "list"))
                    .filter_map(|model| {
                        let id = model["slug"].as_str()?;
                        Some((
                            id.into(),
                            model["display_name"].as_str().unwrap_or(id).into(),
                        ))
                    })
                    .collect())
            }
            Runtime::Pi => {
                let nothing = tempfile::tempdir()?;
                let mut command = Command::new("pi");
                command
                    .args(["--offline", "--list-models"])
                    .stdin(Stdio::null())
                    .current_dir(nothing.path());
                if let Some((name, _)) = self.secret() {
                    // It lists what there is a key for, and asks nobody.
                    command
                        .env_clear()
                        .env("PATH", std::env::var_os("PATH").unwrap_or_default())
                        .env("HOME", nothing.path())
                        .env(name, "listing");
                }
                let output = command.output().map_err(|_| {
                    Error::Refused("Pi is not on the computer Evoker runs on".into())
                })?;
                Ok(
                    listed(&String::from_utf8_lossy(&output.stdout), self.provider())
                        .iter()
                        .map(|id| plain(id))
                        .collect(),
                )
            }
        }
    }

    /// What the person's own service says it has. It may be on this computer or near it, which only
    /// the person can say.
    fn ask_own(&self, url: &str) -> Result<Vec<String>> {
        let no = |why: String| Error::Refused(format!("{url} did not answer as expected: {why}"));
        let config = ureq::config::Config::builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .max_redirects_will_error(false)
            .timeout_global(Some(Duration::from_secs(10)))
            .user_agent("Evoker")
            .build();
        let mut request = ureq::Agent::new_with_config(config)
            .get(format!("{}/models", url.trim_end_matches('/')));
        if let Some(key) = &self.key {
            request = request.header("authorization", format!("Bearer {key}"));
            if self.service.as_deref() == Some("like-anthropic") {
                request = request
                    .header("x-api-key", key)
                    .header("anthropic-version", "2023-06-01");
            }
        }
        let mut answer = request.call().map_err(|error| no(error.to_string()))?;
        if !answer.status().is_success() {
            return Err(no(format!("it said {}", answer.status())));
        }
        let text = answer
            .body_mut()
            .with_config()
            .limit(4 * 1024 * 1024)
            .read_to_string()
            .map_err(|error| no(error.to_string()))?;
        let said: Value = serde_json::from_str(&text).map_err(|error| no(error.to_string()))?;
        Ok(said["data"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|model| Some(model["id"].as_str()?.to_owned()))
            .collect())
    }
}

/// The models in Pi's list: `provider  model  …` under a line of headings.
fn listed(text: &str, provider: Option<&str>) -> Vec<String> {
    text.lines()
        .skip_while(|line| !line.starts_with("provider "))
        .skip(1)
        .filter_map(|line| {
            let mut words = line.split_whitespace();
            let (whose, model) = (words.next()?, words.next()?);
            match provider {
                Some(provider) => (whose == provider).then(|| model.to_owned()),
                None => Some(format!("{whose}/{model}")),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pi(service: Option<&str>, url: Option<&str>, key: Option<&str>) -> Connector {
        Connector {
            id: 1,
            name: "One".into(),
            runtime: Runtime::Pi,
            service: service.map(Into::into),
            url: url.map(Into::into),
            key: key.map(Into::into),
        }
    }

    #[test]
    fn a_connector_is_only_what_can_work() {
        assert!(pi(None, None, None).check().is_ok());
        assert!(pi(Some("openrouter"), None, Some("k")).check().is_ok());
        assert!(
            pi(Some("like-openai"), Some("http://127.0.0.1:1/v1"), None)
                .check()
                .is_ok()
        );
        for wrong in [
            pi(Some("openrouter"), None, None),
            pi(Some("nobody"), None, Some("k")),
            pi(Some("like-openai"), Some("file:///etc"), None),
            pi(Some("openai"), Some("https://a.example"), Some("k")),
            pi(None, None, Some("k")),
            pi(Some("openai"), None, Some("two words")),
        ] {
            assert!(wrong.check().is_err(), "{wrong:?}");
        }
    }

    #[test]
    fn a_key_goes_where_its_program_reads_it_and_into_no_file() {
        let own = pi(
            Some("like-openai"),
            Some("https://a.example/v1"),
            Some("sk-hidden"),
        );
        assert_eq!(own.secret(), Some((OWN_KEY, "sk-hidden")));
        for (_, content) in own.files("m", true, "evoker") {
            assert!(!content.contains("sk-hidden"));
        }
        let mut claude = pi(None, None, Some("sk-ant-api-1"));
        claude.runtime = Runtime::Claude;
        assert_eq!(claude.secret().unwrap().0, "ANTHROPIC_API_KEY");
        claude.key = Some("sk-ant-oat01-1".into());
        assert_eq!(claude.secret().unwrap().0, "CLAUDE_CODE_OAUTH_TOKEN");
    }

    #[test]
    fn pis_list_is_read() {
        let text = "Warning: x\nprovider  model  context\nollama  a:30b  1M\nxai  b  2M\n";
        assert_eq!(listed(text, None), ["ollama/a:30b", "xai/b"]);
        assert_eq!(listed(text, Some("xai")), ["b"]);
        assert!(listed("No models available.", None).is_empty());
    }
}
