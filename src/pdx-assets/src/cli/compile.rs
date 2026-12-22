use super::refresh::STAMP_FILE;
use crate::asset_compilers::CompileMode;
use crate::images::RustImageProcessor;
use crate::{Game, create_provider, steam};
use anyhow::{Context, Result};
use clap::Args;
use std::path::PathBuf;
use std::process::ExitCode;

/// Process assets from directory or zip file
#[derive(Args, Debug)]
pub struct CompileArgs {
    /// Useful when compiling across multiple game patches and there are a set
    /// of shared assets across all assets. Minimal can signal for the older
    /// patches not to generate the shared assets.
    #[clap(long)]
    minimal: bool,

    /// Path to game source (directory or zip file). If not provided, attempts to auto-detect Steam installation
    #[clap(value_parser)]
    source_path: Option<PathBuf>,

    /// Output directory for processed assets
    #[clap(long, short)]
    output: Option<PathBuf>,

    /// Game to compile (eu4 or eu5). If not specified, attempts to auto-detect from source
    #[clap(long)]
    game: Option<String>,

    /// Version of the source game files. Use only if detection is not possible.
    #[clap(long = "game-version", alias = "version")]
    version: Option<String>,
}

impl CompileArgs {
    pub fn run(&self) -> Result<ExitCode> {
        anyhow::ensure!(
            self.version.is_none() || self.source_path.is_some() || self.game.is_some(),
            "Use --game or a source path with --game-version"
        );
        let base_output = self
            .output
            .clone()
            .unwrap_or_else(|| PathBuf::from("assets/game"));

        // Create base output directory if it doesn't exist
        std::fs::create_dir_all(&base_output).with_context(|| {
            format!(
                "Failed to create output directory: {}",
                base_output.display()
            )
        })?;

        // Determine which games to compile
        let games_to_process: Vec<(Game, PathBuf)> = match self.source_path.as_ref() {
            Some(path) => {
                // Path provided: detect game from source
                let provider = create_provider(path).with_context(|| {
                    format!("Failed to create provider for: {}", path.display())
                })?;
                let game = self.detect_game(&provider)?;
                vec![(game, path.clone())]
            }
            None => {
                // No path provided
                if let Some(game_str) = &self.game {
                    // --game specified without path: detect specific game from Steam
                    let game: Game = game_str.parse()?;
                    let path = steam::detect_steam_game_path(game)?;
                    vec![(game, path)]
                } else {
                    // No path and no --game: detect all installed games from Steam
                    steam::detect_all_installed_games()?
                }
            }
        };

        let imaging = RustImageProcessor::create()?;

        let mode = if self.minimal {
            CompileMode::Minimal
        } else {
            CompileMode::Full
        };

        for (game, source_path) in games_to_process {
            println!("\n=== Compiling {game} ===\n");
            let provider = create_provider(&source_path).with_context(|| {
                format!("Failed to create provider for: {}", source_path.display())
            })?;
            let version = crate::asset_source::detect_version(
                &provider,
                &source_path,
                game,
                self.version.as_deref(),
            )?;
            let output = base_output.join(game.to_string()).join(&version);
            std::fs::create_dir_all(&output)?;

            // `refresh` must not replace what the user compiles.
            let stamp = output.join(STAMP_FILE);
            if stamp.exists() {
                std::fs::remove_file(stamp)?;
            }
            game.compile_assets(&provider, &imaging, &version, &output, mode)?;
            println!("Asset processing completed successfully for {game} ({version})!");
        }

        Ok(ExitCode::SUCCESS)
    }

    fn detect_game(&self, provider: &impl crate::FileProvider) -> Result<Game> {
        // If explicitly specified, use that
        if let Some(game_str) = &self.game {
            game_str.parse()
        } else {
            // Auto-detect based on file structure
            Game::detect(provider)
        }
    }
}
