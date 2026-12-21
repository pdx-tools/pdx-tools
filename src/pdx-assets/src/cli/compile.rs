use crate::asset_compilers::{
    Eu4AssetCompliler, Eu5AssetCompiler, GameAssetCompiler, PackageOptions,
};
use crate::images::RustImageProcessor;
use crate::{FileProvider, Game, create_provider, steam};
use anyhow::{Context, Result};
use clap::Args;
use serde::{Deserialize, Serialize};
use std::hash::{DefaultHasher, Hasher};
use std::path::{Path, PathBuf};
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

    /// Only compile installed games that changed since their last compilation.
    /// Output from a different source is not replaced, and a game that fails
    /// to compile is a warning.
    #[clap(long, conflicts_with_all = ["source_path", "game", "version", "minimal"])]
    refresh: bool,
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

        for (game, source_path) in games_to_process {
            if self.refresh {
                // One game must not prevent the use of the others.
                if let Err(err) = refresh_game(&imaging, game, &source_path, &base_output) {
                    tracing::warn!("{game} was not compiled: {err:#}");
                }
                continue;
            }

            let provider = create_provider(&source_path).with_context(|| {
                format!("Failed to create provider for: {}", source_path.display())
            })?;
            let version = match crate::asset_source::detect_version(
                &provider,
                &source_path,
                game,
                self.version.as_deref(),
            )? {
                Some(version) => version,
                None => {
                    let version = crate::asset_source::latest_catalog_version(game)?;
                    tracing::warn!(%game, %version,
                        "The source game version is unknown. Using the latest catalog version. Use --game-version to change it");
                    version
                }
            };

            // A minimal compilation has no shared images, so the installed game
            // is not up to date after it.
            let stamp = if self.source_path.is_none() && !self.minimal {
                InstalledStamp::current(&provider, game, &source_path)?
            } else {
                None
            };
            let options = PackageOptions {
                dry_run: false,
                minimal: self.minimal,
                goods_icons: true,
                game_version: Some(version.clone()),
            };
            compile_game(
                &provider,
                &imaging,
                game,
                &version,
                &options,
                stamp.as_ref(),
                &base_output,
            )?;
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

/// The inputs of a compilation from an installed game. `--refresh` compiles the
/// game again when they change.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
struct InstalledStamp {
    steam_build_id: u64,
    compiler_hash: u64,
}

impl InstalledStamp {
    const FILE_NAME: &str = "installed.json";

    /// Return `None` if Steam has no manifest for the game.
    fn current(
        provider: &impl FileProvider,
        game: Game,
        source_path: &Path,
    ) -> Result<Option<Self>> {
        let Some(build) = crate::asset_source::steam_build(provider, source_path, game) else {
            return Ok(None);
        };
        let mut hasher = DefaultHasher::new();
        hasher.write(&std::fs::read(std::env::current_exe()?)?);
        Ok(Some(Self {
            steam_build_id: build.build_id,
            compiler_hash: hasher.finish(),
        }))
    }
}

/// Compile an installed game if its output is missing or out of date.
fn refresh_game(
    imaging: &RustImageProcessor,
    game: Game,
    source_path: &Path,
    base_output: &Path,
) -> Result<()> {
    let provider = create_provider(source_path)?;
    let version = crate::asset_source::detect_version(&provider, source_path, game, None)?
        .context("The game version is unknown. Compile it with --game-version")?;
    let stamp = InstalledStamp::current(&provider, game, source_path)?
        .context("Steam has no manifest for the game")?;

    let output = base_output.join(game.to_string()).join(&version);
    if output.exists() {
        let Ok(previous) = std::fs::read(output.join(InstalledStamp::FILE_NAME)) else {
            println!(
                "{game} {version}: keeping {}, which is not a full compilation of the installed game. Delete it to use the installed game",
                output.display()
            );
            return Ok(());
        };
        if serde_json::from_slice(&previous).ok().as_ref() == Some(&stamp) {
            println!("{game} {version}: up to date");
            return Ok(());
        }
    }

    let options = PackageOptions {
        dry_run: false,
        minimal: false,
        goods_icons: false,
        game_version: Some(version.clone()),
    };
    compile_game(
        &provider,
        imaging,
        game,
        &version,
        &options,
        Some(&stamp),
        base_output,
    )
}

/// Compile a game into its output directory.
///
/// The Wasm build embeds that directory, so an incomplete one breaks it.
/// Replace the directory only after the compilation is successful.
fn compile_game(
    provider: &impl FileProvider,
    imaging: &RustImageProcessor,
    game: Game,
    version: &str,
    options: &PackageOptions,
    stamp: Option<&InstalledStamp>,
    base_output: &Path,
) -> Result<()> {
    println!("\n=== Compiling {game} {version} ===\n");
    let staging = tempfile::Builder::new()
        .prefix(".staging-")
        .tempdir_in(base_output)?;
    match game {
        Game::Eu4 => {
            Eu4AssetCompliler.compile_assets(provider, imaging, staging.path(), options)?;
        }
        Game::Eu5 => {
            Eu5AssetCompiler.compile_assets(provider, imaging, staging.path(), options)?;
        }
        game => anyhow::bail!(
            "Asset compilation is not supported for {game}. Use fetch-game to download it"
        ),
    }

    let compiled = staging.path().join(game.to_string()).join(version);
    if let Some(stamp) = stamp {
        std::fs::write(
            compiled.join(InstalledStamp::FILE_NAME),
            serde_json::to_vec(stamp)?,
        )?;
    }
    let game_output = base_output.join(game.to_string());
    let output = game_output.join(version);
    std::fs::create_dir_all(&game_output)?;

    // Move the previous output instead of deleting it in place, which stops
    // halfway if a file is in use. It is deleted with the staging directory.
    let previous = staging.path().join("previous");
    if output.exists() {
        std::fs::rename(&output, &previous)
            .with_context(|| format!("Failed to replace {}", output.display()))?;
    }
    if let Err(err) = std::fs::rename(&compiled, &output) {
        if previous.exists() {
            std::fs::rename(&previous, &output)?;
        }
        return Err(err).with_context(|| format!("Failed to replace {}", output.display()));
    }

    // A minimal compilation keeps the shared images of a previous full one.
    let shared = previous.join("common");
    if options.minimal && shared.exists() {
        std::fs::rename(shared, output.join("common"))?;
    }

    println!("Asset processing completed successfully for {game} ({version})!");
    Ok(())
}
