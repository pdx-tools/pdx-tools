use crate::steam;
use anyhow::Result;
use clap::Args;
use std::process::ExitCode;

/// List the EU4 and EU5 installations, one per line
///
/// Looks in PDX_GAMES_DIR if it is set, otherwise in the Steam libraries. The
/// list is empty if there are no installations.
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
            Err(err) => eprintln!("{err:#}"),
        }
        Ok(ExitCode::SUCCESS)
    }
}
