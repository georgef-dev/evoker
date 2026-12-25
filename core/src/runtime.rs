//! The programs that run agents, and what their output means.

use std::collections::HashMap;
use std::process::Command;

use serde_json::{Value, json};

use crate::error::{Error, Result, refused};
use crate::store::Agent;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Runtime {
    Claude,
    Codex,
}

impl std::fmt::Display for Runtime {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Runtime::Claude => "claude",
            Runtime::Codex => "codex",
        })
    }
}

impl std::str::FromStr for Runtime {
    type Err = Error;

    fn from_str(name: &str) -> Result<Self> {
        match name {
            "claude" => Ok(Runtime::Claude),
            "codex" => Ok(Runtime::Codex),
            _ => refused(format!("Evoker cannot run {name:?}, only claude and codex")),
        }
    }
}

/// The efforts each can be told.
pub fn efforts(runtime: Runtime) -> &'static [&'static str] {
    match runtime {
        Runtime::Claude => &["low", "medium", "high", "xhigh", "max"],
        Runtime::Codex => &["low", "medium", "high", "xhigh"],
    }
}

/// Something read from a line of output.
#[derive(Debug, Clone, PartialEq)]
pub enum Seen {
    Session(String),
    Said(String),
    /// What this turn has cost by now, in cents.
    Cost(f64),
    /// What the whole session has cost, which may have begun before this turn.
    SessionCost(f64),
    Limited(Option<i64>),
    /// How much of its account's allowance is used.
    Allowance(Value),
    /// It runs without Evoker's tools, so nothing it does would count.
    NoTools,
    Finished {
        failed: Option<String>,
    },
}

/// The command that takes one turn. `evoker` is this program as the sandbox has it.
pub fn command(
    runtime: Runtime,
    agent: &Agent,
    prompt: &str,
    session: Option<&str>,
    evoker: &str,
) -> Command {
    match runtime {
        Runtime::Claude => {
            let tools =
                json!({ "mcpServers": { "evoker": { "command": evoker, "args": ["tools"] } } });
            let mut command = Command::new("claude");
            command
                .args(["-p", prompt, "--output-format", "stream-json", "--verbose"])
                // Only the end of a message's stream says what it took.
                .arg("--include-partial-messages")
                // Nobody is there to answer a permission prompt; its classifier decides.
                .args(["--permission-mode", "auto", "--allowedTools", "mcp__evoker"])
                .args(["--add-dir", crate::sandbox::FILES])
                .args(["--strict-mcp-config", "--mcp-config", &tools.to_string()])
                .args(["--model", &agent.model]);
            if let Some(effort) = &agent.effort {
                command.args(["--effort", effort]);
            }
            if let Some(session) = session {
                command.args(["--resume", session]);
            }
            command
        }
        Runtime::Codex => {
            let mut command = Command::new("codex");
            command.arg("exec");
            if session.is_some() {
                command.arg("resume");
            }
            command.args(["--json", "--skip-git-repo-check", "--model", &agent.model]);
            let mut settings = vec![
                "approval_policy=\"never\"".to_owned(),
                // Evoker's own sandbox is around it.
                "sandbox_mode=\"danger-full-access\"".into(),
                "shell_environment_policy.inherit=\"all\"".into(),
                format!("mcp_servers.evoker.command={}", json!(evoker)),
                "mcp_servers.evoker.args=[\"tools\"]".into(),
                // Checking a model takes a while.
                "mcp_servers.evoker.tool_timeout_sec=1800".into(),
                "mcp_servers.evoker.env_vars=[\"EVOKER_SOCKET\"]".into(),
            ];
            if let Some(effort) = &agent.effort {
                settings.push(format!("model_reasoning_effort={}", json!(effort)));
            }
            for setting in settings {
                command.args(["-c", &setting]);
            }
            command.arg("--").args(session).arg(prompt);
            command
        }
    }
}

/// Reads a turn's output, line by line.
pub struct Reader {
    runtime: Runtime,
    model: String,
    /// The model of the message that runs, for each subagent.
    messages: HashMap<String, String>,
    /// Millionths of a dollar.
    cost: f64,
}

impl Reader {
    pub fn new(runtime: Runtime, model: &str) -> Reader {
        Reader {
            runtime,
            model: model.into(),
            messages: HashMap::new(),
            cost: 0.0,
        }
    }

    pub fn read(&mut self, line: &str) -> Vec<Seen> {
        let Ok(line) = serde_json::from_str::<Value>(line) else {
            return Vec::new();
        };
        match self.runtime {
            Runtime::Claude => self.claude(&line),
            Runtime::Codex => self.codex(&line),
        }
    }

    fn claude(&mut self, line: &Value) -> Vec<Seen> {
        let within = line["parent_tool_use_id"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        match line["type"].as_str() {
            Some("system") if line["subtype"] == "init" => {
                let failed = line["mcp_servers"]
                    .as_array()
                    .is_some_and(|all| all.iter().any(|one| one["status"] == "failed"));
                if failed {
                    return vec![Seen::NoTools];
                }
                line["session_id"]
                    .as_str()
                    .map(|id| Seen::Session(id.into()))
                    .into_iter()
                    .collect()
            }
            Some("stream_event") => {
                let event = &line["event"];
                match event["type"].as_str() {
                    Some("message_start") => {
                        let model = event["message"]["model"].as_str().unwrap_or_default();
                        self.messages.insert(within, model.into());
                        Vec::new()
                    }
                    Some("message_delta") if event["usage"].is_object() => {
                        let model = self.messages.get(&within).map_or("", String::as_str);
                        self.cost += claude_millionths(model, &event["usage"]);
                        vec![Seen::Cost(self.cost / 10_000.0)]
                    }
                    _ => Vec::new(),
                }
            }
            Some("assistant") if within.is_empty() => {
                let mut seen: Vec<Seen> = line["message"]["content"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|block| block["text"].as_str())
                    .filter(|text| !text.trim().is_empty())
                    .map(|text| Seen::Said(text.into()))
                    .collect();
                if line["api_error"] == LIMIT {
                    let at = line["api_error_params"]["rate_limit_info"]["resetsAt"].as_i64();
                    seen.push(Seen::Limited(at));
                }
                seen
            }
            Some("rate_limit_event") => {
                let windows = &line["rate_limit_info"]["unifiedWindows"];
                let window = |name: &str| {
                    let one = &windows[name];
                    one["utilization"].as_f64().map(
                        |used| json!({ "used": (used * 100.0).round(), "until": one["resetsAt"] }),
                    )
                };
                vec![Seen::Allowance(
                    json!({ "hours": window("five_hour"), "week": window("seven_day") }),
                )]
            }
            Some("result") => {
                let mut seen = Vec::new();
                if line["api_error"] == LIMIT {
                    seen.push(Seen::Limited(None));
                }
                if let Some(dollars) = line["total_cost_usd"].as_f64() {
                    seen.push(Seen::SessionCost(dollars * 100.0));
                }
                let why = line["result"].as_str().or(line["subtype"].as_str());
                let failed = (line["is_error"] == true)
                    .then(|| why.unwrap_or("its agent broke").chars().take(300).collect());
                seen.push(Seen::Finished { failed });
                seen
            }
            _ => Vec::new(),
        }
    }

    fn codex(&mut self, line: &Value) -> Vec<Seen> {
        match line["type"].as_str() {
            Some("thread.started") => line["thread_id"]
                .as_str()
                .map(|id| Seen::Session(id.into()))
                .into_iter()
                .collect(),
            Some("item.completed") if line["item"]["type"] == "agent_message" => {
                line["item"]["text"]
                    .as_str()
                    .map(|text| Seen::Said(text.into()))
                    .into_iter()
                    .collect()
            }
            Some("turn.completed") => {
                self.cost += codex_millionths(&self.model, &line["usage"]);
                vec![
                    Seen::Cost(self.cost / 10_000.0),
                    Seen::Finished { failed: None },
                ]
            }
            Some("turn.failed") => {
                let why = line["error"]["message"]
                    .as_str()
                    .unwrap_or("its agent broke");
                let mut seen = Vec::new();
                if why.contains("hit your usage limit") {
                    seen.push(Seen::Limited(None));
                }
                seen.push(Seen::Finished {
                    failed: Some(why.chars().take(300).collect()),
                });
                seen
            }
            _ => Vec::new(),
        }
    }
}

/// Claude Code's name for a request its account's usage limit refused.
const LIMIT: &str = "usage_limit_reached";

fn count(usage: &Value, name: &str) -> f64 {
    usage[name].as_f64().unwrap_or_default()
}

/// What a message cost, in millionths of a dollar, for a turn that does not live to give its own
/// total. A model without a price here costs as much as the dearest, so that a limit still binds.
/// From <https://platform.claude.com/docs/en/about-claude/pricing> on 2026-12-24.
fn claude_millionths(model: &str, usage: &Value) -> f64 {
    let [input, cached, output] = if model.starts_with("claude-opus-5-") {
        [4.0, 0.2, 20.0]
    } else if model.starts_with("claude-sonnet-5") {
        [2.0, 0.1, 10.0]
    } else if model.starts_with("claude-haiku-5-5") {
        [0.5, 0.05, 2.5]
    } else if model == "claude-fable-5-2" {
        [8.0, 0.2, 40.0]
    } else {
        [10.0, 1.0, 50.0]
    };
    count(usage, "input_tokens") * input
        + count(usage, "cache_read_input_tokens") * cached
        + count(usage, "cache_creation_input_tokens") * 2.0 * input
        + count(usage, "output_tokens") * output
}

/// From <https://developers.openai.com/api/docs/pricing> on 2026-12-22.
fn codex_millionths(model: &str, usage: &Value) -> f64 {
    let [input, cached, written, output] = match model {
        "gpt-6.2-sol" => [2.0, 0.1, 2.5, 10.0],
        _ => [8.0, 0.4, 10.0, 40.0],
    };
    let read = count(usage, "cached_input_tokens");
    let wrote = count(usage, "cache_write_input_tokens");
    (count(usage, "input_tokens") - read - wrote).max(0.0) * input
        + read * cached
        + wrote * written
        + count(usage, "output_tokens") * output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_turn_without_its_tools_is_seen() {
        let init = |status: &str| {
            format!(
                r#"{{"type":"system","subtype":"init","session_id":"a","mcp_servers":[{{"name":"evoker","status":"{status}"}}]}}"#
            )
        };
        let mut reader = Reader::new(Runtime::Claude, "opus");
        assert_eq!(reader.read(&init("failed")), [Seen::NoTools]);
        assert_eq!(reader.read(&init("connected")), [Seen::Session("a".into())]);
        assert_eq!(reader.read(&init("pending")), [Seen::Session("a".into())]);
    }
}
