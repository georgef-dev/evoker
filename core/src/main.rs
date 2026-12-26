use std::io::IsTerminal;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;

use clap::{Parser, Subcommand};

use evoker::api::Api;
use evoker::caller::Caller;
use evoker::engine::Engine;
use evoker::error::Result;
use evoker::host::Host;
use evoker::store::Store;

const LISTEN: &str = "127.0.0.1:7778";

#[derive(Parser)]
#[command(version, about = "Say what you want, and agents build it")]
struct Cli {
    /// The folder with everything Evoker keeps [default: ~/.local/share/evoker]
    #[arg(long, env = "EVOKER_DATA", global = true)]
    data: Option<PathBuf>,
    /// Without one, Evoker runs.
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Subcommand)]
enum Command {
    /// Run Evoker.
    Serve {
        #[arg(long, default_value = LISTEN)]
        listen: String,
    },
    /// Look whether this computer has what Evoker needs.
    Check,
    /// Have Evoker run by itself, now and whenever this computer starts.
    Service {
        #[arg(long, default_value = LISTEN)]
        listen: String,
        /// No longer.
        #[arg(long)]
        remove: bool,
    },
    /// Make a link that signs a person in, once.
    Invite {
        name: String,
        #[arg(long, default_value = "http://127.0.0.1:7778")]
        url: String,
    },
    /// Add an agent. The first one leads.
    Agent {
        name: String,
        /// claude, codex or pi
        runtime: String,
        model: String,
        #[arg(long)]
        effort: Option<String>,
        #[arg(long, default_value_t = 2)]
        at_once: i64,
    },
    /// Say something in the chat.
    Say { text: String },
    /// Ask the API.
    Query { query: String },
    /// Get an add-on, or a newer version of it, from GitHub: who/what, or the name of one of Evoker's own. The
    /// person says yes or no.
    Add { from: String },
    /// Offer the add-on in a folder, or a newer version of it. The person says yes or no.
    Offer { folder: PathBuf },
    /// Try an add-on by itself, with nothing of the real Evoker.
    Try {
        #[arg(default_value = ".")]
        folder: PathBuf,
        #[arg(long, default_value_t = 0)]
        port: u16,
        /// A command that plays the agent: it gets the work on its input, and prints its answer.
        #[arg(long)]
        agent: Option<String>,
        /// A command that plays the internet: it gets the request, and prints { "status", "body" }.
        #[arg(long)]
        web: Option<String>,
    },
    /// Reach a site, from the program of an add-on. Without an address, the request is read as JSON.
    Fetch { url: Option<String> },
    /// Pass a request to the API, from the program of an add-on.
    Ask { query: Option<String> },
    /// What an agent is told while it works, for a hook of its runtime.
    #[command(hide = true)]
    Hears,
    /// An agent's tools, in its sandbox.
    #[command(hide = true)]
    Tools,
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("evoker: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run(cli: Cli) -> Result<()> {
    let command = cli.command.unwrap_or(Command::Serve {
        listen: LISTEN.into(),
    });
    let data = cli.data.unwrap_or_else(evoker::setup::data);
    if let Command::Tools = command {
        let socket = std::env::var_os(evoker::sandbox::SOCKET).unwrap_or_default();
        return evoker::tools::relay(&PathBuf::from(socket));
    }
    if let Command::Hears = command {
        let socket = std::env::var_os(evoker::sandbox::SOCKET).unwrap_or_default();
        evoker::tools::hears(&PathBuf::from(socket));
        return Ok(());
    }
    if let Command::Fetch { url } = command {
        let socket = std::env::var_os(evoker::sandbox::SOCKET).unwrap_or_default();
        return evoker::host::fetch(&PathBuf::from(socket), url);
    }
    if let Command::Ask { query } = command {
        let socket = std::env::var_os(evoker::sandbox::SOCKET).unwrap_or_default();
        return evoker::host::pass_on(&PathBuf::from(socket), query);
    }
    if let Command::Try {
        folder,
        port,
        agent,
        web,
    } = command
    {
        return evoker::attempt::run(&folder, port, agent, web);
    }
    if let Command::Check = command {
        return match evoker::setup::check(&mut std::io::stdout())? {
            true => Ok(()),
            false => std::process::exit(1),
        };
    }
    if let Command::Service { remove: true, .. } = command {
        return evoker::setup::no_service();
    }
    evoker::private::create_dir_all(&data)?;
    if let Command::Service { listen, .. } = &command {
        evoker::sandbox::check_available()?;
        evoker::setup::service(&data, listen)?;
        let mut store = Store::open(&data.join("evoker.db"))?;
        if !store.has_people()? {
            evoker::setup::say_link(&mut store, listen)?;
        }
        return Ok(());
    }
    if let Command::Serve { .. } = command {
        evoker::backup::after_a_crash(&data)?;
        evoker::backup::before_update(&data)?;
    }
    let mut store = Store::open(&data.join("evoker.db"))?;
    // Whoever can run this has the host, and all of Evoker with it.
    let host = Caller::Person(0);
    match command {
        Command::Check
        | Command::Service { .. }
        | Command::Tools
        | Command::Hears
        | Command::Ask { .. }
        | Command::Fetch { .. }
        | Command::Try { .. } => {}
        Command::Invite { name, url } => {
            let code = store.invite(&name)?;
            println!("{}/sign-in/{code}", url.trim_end_matches('/'));
        }
        Command::Agent {
            name,
            runtime,
            model,
            effort,
            at_once,
        } => {
            let connector = store.connector_of(runtime.parse()?)?;
            store.add_agent(&host, &name, connector, &model, effort.as_deref(), at_once)?;
        }
        Command::Add { from } => {
            let api = std::sync::Arc::new(Api::new(store, &[])?);
            api.reload()?;
            let title = evoker::host::Host::new(api, &data, None)?.get(&from)?;
            println!("{title} is here. Say yes or no to it in Evoker.");
        }
        Command::Offer { folder } => {
            let api = std::sync::Arc::new(Api::new(store, &[])?);
            api.reload()?;
            let host = evoker::host::Host::new(api, &data, None)?;
            host.offer_folder(&folder)?;
            println!("Offered. Say yes or no in Evoker.");
        }
        Command::Say { text } => {
            store.say(&host, &text)?;
        }
        Command::Query { query } => {
            let api = Api::new(store, &[])?;
            api.reload()?;
            let answer = tokio::runtime::Runtime::new()?.block_on(api.ask(host, query.as_str()));
            println!("{}", serde_json::to_string_pretty(&answer)?);
        }
        Command::Serve { listen } => {
            // Now, while the file this came from still has its name.
            evoker::update::prefix();
            evoker::setup::first_agents(&mut store)?;
            let api = Arc::new(Api::new(store, &[])?);
            if let Err(error) = api.reload() {
                eprintln!("evoker: the add-ons do not fit together: {error}");
            }
            let host = Arc::new(Host::new(api.clone(), &data, None)?);
            let engine = Engine::start(host.clone())?;
            evoker::chores::start(host.clone());
            evoker::push::start(host.clone());
            evoker::landing::start(host.clone());
            evoker::checking::start(host.clone());
            evoker::owners::connect(&host);
            if let Some(at) = listen
                .rsplit_once(':')
                .and_then(|(at, _)| at.trim_matches(['[', ']']).parse().ok())
            {
                let _ = host.apps.at.set(at);
            }
            let router = evoker::web::router(host.clone(), false)?;
            let again = tokio::runtime::Runtime::new()?.block_on(async {
                let listener = tokio::net::TcpListener::bind(&listen).await?;
                eprintln!("evoker: on http://{listen}");
                // Where nobody looks, such as in a log, no link is shown: `evoker invite` makes one.
                if std::io::stdout().is_terminal()
                    && let Ok(Some(link)) = evoker::setup::first_link(&mut api.store(), &listen)
                {
                    println!(
                        "\nOpen this to sign in. It works once, for 15 minutes:\n\n  {link}\n"
                    );
                }
                let mut ended =
                    tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
                tokio::select! {
                    served = axum::serve(listener, router) => served.map(|()| false),
                    () = host.again.notified() => Ok(true),
                    _ = ended.recv() => Ok(false),
                    _ = tokio::signal::ctrl_c() => Ok(false),
                }
            })?;
            host.apps.stop();
            engine.stop();
            if again {
                evoker::update::become_new()?;
            }
        }
    }
    Ok(())
}
