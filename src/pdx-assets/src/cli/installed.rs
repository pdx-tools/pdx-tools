use crate::{Game, steam};
use anyhow::Result;
use clap::Args;
use std::process::ExitCode;

/// Print the installation directories of the games that `compile` supports, one
/// per line
///
/// Looks in PDX_GAMES_DIR if it is set, otherwise in the Steam libraries. The
/// list is empty if there are no installations.
#[derive(Args, Debug)]
pub struct InstalledArgs;

impl InstalledArgs {
    pub fn run(&self) -> Result<ExitCode> {
        match steam::installed_games(&Game::WITH_ASSET_PIPELINE) {
            Ok(games) => {
                for (_, path) in games {
                    println!("{}", path.display());
                }
            }
            Err(err) => eprintln!("{err:#}"),
        }
        Ok(ExitCode::SUCCESS)
    }
}
