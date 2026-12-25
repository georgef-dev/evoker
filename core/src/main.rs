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

#[derive(Parser)]
#[command(version, about = "Say what you want, and agents build it")]
struct Cli {
    /// The folder with everything Evoker keeps.
    #[arg(
        long,
        env = "EVOKER_DATA",
        default_value = "evoker-data",
        global = true
    )]
    data: PathBuf,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Run Evoker.
    Serve {
        #[arg(long, default_value = "127.0.0.1:7778")]
        listen: String,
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
    if let Command::Tools = cli.command {
        let socket = std::env::var_os(evoker::sandbox::SOCKET).unwrap_or_default();
        return evoker::tools::relay(&PathBuf::from(socket));
    }
    if let Command::Fetch { url } = cli.command {
        let socket = std::env::var_os(evoker::sandbox::SOCKET).unwrap_or_default();
        return evoker::host::fetch(&PathBuf::from(socket), url);
    }
    if let Command::Ask { query } = cli.command {
        let socket = std::env::var_os(evoker::sandbox::SOCKET).unwrap_or_default();
        return evoker::host::pass_on(&PathBuf::from(socket), query);
    }
    if let Command::Try {
        folder,
        port,
        agent,
        web,
    } = cli.command
    {
        return evoker::attempt::run(&folder, port, agent, web);
    }
    evoker::private::create_dir_all(&cli.data)?;
    if let Command::Serve { .. } = cli.command {
        evoker::backup::before_update(&cli.data)?;
    }
    let mut store = Store::open(&cli.data.join("evoker.db"))?;
    // Whoever can run this has the host, and all of Evoker with it.
    let host = Caller::Person(0);
    match cli.command {
        Command::Tools | Command::Ask { .. } | Command::Fetch { .. } | Command::Try { .. } => {}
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
        Command::Offer { folder } => {
            let api = std::sync::Arc::new(Api::new(store, &[])?);
            api.reload()?;
            let host = evoker::host::Host::new(api, &cli.data, None)?;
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
            let api = Arc::new(Api::new(store, &[])?);
            if let Err(error) = api.reload() {
                eprintln!("evoker: the add-ons do not fit together: {error}");
            }
            let host = Arc::new(Host::new(api, &cli.data, None)?);
            let engine = Engine::start(host.clone())?;
            evoker::chores::start(host.clone());
            evoker::push::start(host.clone());
            evoker::landing::start(host.clone());
            evoker::owners::connect(&host);
            tokio::runtime::Runtime::new()?.block_on(async {
                let listener = tokio::net::TcpListener::bind(&listen).await?;
                eprintln!("evoker: on http://{listen}");
                let mut ended =
                    tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
                tokio::select! {
                    served = axum::serve(listener, evoker::web::router(host, false)) => served,
                    _ = ended.recv() => Ok(()),
                    _ = tokio::signal::ctrl_c() => Ok(()),
                }
            })?;
            engine.stop();
        }
    }
    Ok(())
}
