use crate::steam;
use anyhow::Result;
use clap::Args;
use std::process::ExitCode;

/// List the EU4 and EU5 installations in the Steam libraries, one per line
///
/// The list is empty if Steam or the games are not installed.
#[derive(Args, Debug)]
pub struct InstalledArgs;

impl InstalledArgs {
    pub fn run(&self) -> Result<ExitCode> {
        match steam::installed_games() {
            Ok(games) => {
                for (game, path) in games {
                    println!("{game} {}", path.display());
                }
            }
            Err(err) => tracing::debug!("{err:#}"),
        }
        Ok(ExitCode::SUCCESS)
    }
}
