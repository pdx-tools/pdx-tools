use clap::{Parser, Subcommand};
use pdx_assets::{
    BuildInfoArgs, BundleArgs, CompileArgs, FetchGameArgs, ImagesArgs, InstalledArgs, PackArgs,
    RefreshArgs, SteamBuildsArgs,
};
use std::{io::IsTerminal, process::ExitCode};
use tracing_subscriber::{EnvFilter, filter::LevelFilter, fmt::format::FmtSpan};

#[derive(Parser)]
#[command(author, version, about, long_about = None)]
struct Cli {
    #[clap(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    BuildInfo(BuildInfoArgs),
    Bundle(BundleArgs),
    Compile(CompileArgs),
    FetchGame(FetchGameArgs),
    Images(ImagesArgs),
    Installed(InstalledArgs),
    Pack(PackArgs),
    Refresh(RefreshArgs),
    SteamBuilds(SteamBuildsArgs),
}

fn main() -> ExitCode {
    let env_filter = EnvFilter::builder()
        .with_default_directive(LevelFilter::INFO.into())
        .from_env_lossy();

    // Scripts parse the stdout of some commands
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(env_filter)
        .with_ansi(std::io::stderr().is_terminal())
        .with_span_events(FmtSpan::CLOSE)
        .init();

    let cli = Cli::parse();

    let exit_code = match cli.command {
        Commands::BuildInfo(args) => args.run(),
        Commands::Bundle(args) => args.run(),
        Commands::Compile(args) => args.run(),
        Commands::FetchGame(args) => args.run(),
        Commands::Images(args) => args.run(),
        Commands::Installed(args) => args.run(),
        Commands::Pack(args) => args.run(),
        Commands::Refresh(args) => args.run(),
        Commands::SteamBuilds(args) => args.run(),
    };

    match exit_code {
        Ok(e) => e,
        Err(err) => {
            tracing::error!(
                name: "cli.execution.error",
                error_message = %err,
                error_debug = ?err,
                "application error"
            );
            ExitCode::FAILURE
        }
    }
}
