use crate::asset_compilers::{GameAssetCompiler, PackageOptions};
use crate::images::RustImageProcessor;
use crate::{FileProvider, Game, create_provider, steam};
use anyhow::{Context, Result};
use clap::Args;
use serde::{Deserialize, Serialize};
use std::hash::{DefaultHasher, Hasher};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::SystemTime;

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
                if let Err(err) = refresh_game(&game, &imaging, game, &source_path, &base_output) {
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
            let stamp = (self.source_path.is_none() && !self.minimal)
                .then(|| InstalledStamp::current(&provider, game, &source_path))
                .transpose()?;
            let options = PackageOptions {
                dry_run: false,
                minimal: self.minimal,
                goods_icons: true,
                game_version: Some(version),
            };
            compile_game(
                &game,
                &provider,
                &imaging,
                game,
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
    game_build: GameBuild,
    compiler_hash: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
enum GameBuild {
    Steam(u64),
    /// For an installation without a Steam manifest
    ExecutableModified(SystemTime),
}

impl InstalledStamp {
    const FILE_NAME: &str = "installed.json";

    fn current(provider: &impl FileProvider, game: Game, source_path: &Path) -> Result<Self> {
        let game_build = match crate::asset_source::steam_build(provider, source_path, game) {
            Some(build) => GameBuild::Steam(build.build_id),
            None => {
                let executable = game
                    .executables()
                    .iter()
                    .flat_map(|exe| {
                        [
                            source_path.join(exe),
                            source_path.join(format!("{exe}.exe")),
                        ]
                    })
                    .find_map(|path| path.metadata().ok())
                    .context("The game has no Steam manifest and no executable")?;
                GameBuild::ExecutableModified(executable.modified()?)
            }
        };
        let mut hasher = DefaultHasher::new();
        hasher.write(&std::fs::read(std::env::current_exe()?)?);
        Ok(Self {
            game_build,
            compiler_hash: hasher.finish(),
        })
    }

    /// Return `None` if the output is not from an installed game.
    fn read(output: &Path) -> Option<Self> {
        let data = std::fs::read(output.join(Self::FILE_NAME)).ok()?;
        serde_json::from_slice(&data).ok()
    }
}

/// Compile an installed game if its output is missing or out of date.
fn refresh_game(
    compiler: &impl GameAssetCompiler,
    imaging: &RustImageProcessor,
    game: Game,
    source_path: &Path,
    base_output: &Path,
) -> Result<()> {
    let provider = create_provider(source_path)?;
    let stamp = InstalledStamp::current(&provider, game, source_path)?;
    let game_output = base_output.join(game.to_string());

    // Compare the stamps first. The version detection can read all of the
    // game executable, which is slow on a network drive.
    let up_to_date = std::fs::read_dir(&game_output)
        .into_iter()
        .flatten()
        .flatten()
        .any(|entry| InstalledStamp::read(&entry.path()).as_ref() == Some(&stamp));
    if up_to_date {
        println!("{game}: up to date");
        return Ok(());
    }

    let version = crate::asset_source::detect_version(&provider, source_path, game, None)?
        .context("The game version is unknown. Compile it with --game-version")?;
    let output = game_output.join(&version);
    if output.exists() && !output.join(InstalledStamp::FILE_NAME).exists() {
        println!(
            "{game} {version}: keeping {}, which is not a full compilation of the installed game. Delete it to use the installed game",
            output.display()
        );
        return Ok(());
    }

    let options = PackageOptions {
        dry_run: false,
        minimal: false,
        goods_icons: false,
        game_version: Some(version),
    };
    compile_game(
        compiler,
        &provider,
        imaging,
        game,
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
    compiler: &impl GameAssetCompiler,
    provider: &impl FileProvider,
    imaging: &RustImageProcessor,
    game: Game,
    options: &PackageOptions,
    stamp: Option<&InstalledStamp>,
    base_output: &Path,
) -> Result<()> {
    println!("\n=== Compiling {game} ===\n");
    let staging = tempfile::Builder::new()
        .prefix(".staging-")
        .tempdir_in(base_output)?;
    let version = compiler
        .compile_assets(provider, imaging, staging.path(), options)?
        .game_version;

    let compiled = staging.path().join(game.to_string()).join(&version);
    if let Some(stamp) = stamp {
        std::fs::write(
            compiled.join(InstalledStamp::FILE_NAME),
            serde_json::to_vec(stamp)?,
        )?;
    }
    let game_output = base_output.join(game.to_string());
    let output = game_output.join(&version);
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ImageProcessor;
    use crate::asset_compilers::CompilationOutput;
    use std::cell::Cell;

    /// Writes the number of the compilation as the game data.
    struct FakeCompiler {
        compilations: Cell<u32>,
        fails: Cell<bool>,
    }

    impl GameAssetCompiler for FakeCompiler {
        fn compile_assets<P: FileProvider, I: ImageProcessor>(
            &self,
            _provider: &P,
            _imaging: &I,
            out_dir: &Path,
            options: &PackageOptions,
        ) -> Result<CompilationOutput> {
            let game_version = options.game_version.clone().unwrap();
            let output = out_dir.join("eu4").join(&game_version);
            std::fs::create_dir_all(&output)?;
            self.compilations.set(self.compilations.get() + 1);
            std::fs::write(output.join("data"), self.compilations.get().to_string())?;
            anyhow::ensure!(!self.fails.get(), "unsupported game files");
            if !options.minimal {
                std::fs::create_dir(output.join("common"))?;
            }
            Ok(CompilationOutput { game_version })
        }
    }

    struct Fixture {
        compiler: FakeCompiler,
        imaging: RustImageProcessor,
        game: tempfile::TempDir,
        assets: tempfile::TempDir,
    }

    impl Fixture {
        fn new() -> Self {
            let fixture = Self {
                compiler: FakeCompiler {
                    compilations: Cell::new(0),
                    fails: Cell::new(false),
                },
                imaging: RustImageProcessor::create().unwrap(),
                game: tempfile::tempdir().unwrap(),
                assets: tempfile::tempdir().unwrap(),
            };
            fixture.install("v1.37.5.0", 100);
            fixture
        }

        fn install(&self, version: &str, build: u32) {
            let game = self.game.path();
            std::fs::create_dir_all(game.join("steamapps")).unwrap();
            std::fs::write(
                game.join("launcher-settings.json"),
                format!(r#"{{"rawVersion":"{version}"}}"#),
            )
            .unwrap();
            std::fs::write(
                game.join("steamapps/appmanifest_236850.acf"),
                format!("\"AppState\"\n{{\n\"appid\" \"236850\"\n\"buildid\" \"{build}\"\n}}"),
            )
            .unwrap();
        }

        fn refresh(&self) -> Result<()> {
            let (game, assets) = (self.game.path(), self.assets.path());
            refresh_game(&self.compiler, &self.imaging, Game::Eu4, game, assets)
        }

        fn output(&self, version: &str) -> PathBuf {
            self.assets.path().join("eu4").join(version)
        }

        fn data(&self, version: &str) -> String {
            std::fs::read_to_string(self.output(version).join("data")).unwrap()
        }
    }

    #[test]
    fn refresh_compiles_only_a_changed_game() {
        let fixture = Fixture::new();
        fixture.refresh().unwrap();
        fixture.refresh().unwrap();
        assert_eq!(fixture.data("1.37"), "1");

        fixture.install("v1.37.6.0", 101);
        fixture.refresh().unwrap();
        assert_eq!(fixture.data("1.37"), "2");

        // The output of the previous version stays for its saves.
        fixture.install("v1.38.0.0", 102);
        fixture.refresh().unwrap();
        fixture.refresh().unwrap();
        assert_eq!(
            (fixture.data("1.37"), fixture.data("1.38")),
            ("2".into(), "3".into())
        );
    }

    #[test]
    fn failed_refresh_keeps_the_previous_output_and_is_tried_again() {
        let fixture = Fixture::new();
        fixture.refresh().unwrap();

        fixture.install("v1.37.6.0", 101);
        fixture.compiler.fails.set(true);
        fixture.refresh().unwrap_err();
        assert_eq!(fixture.data("1.37"), "1");
        let entries = std::fs::read_dir(fixture.assets.path()).unwrap();
        assert_eq!(entries.count(), 1, "the staging directory is deleted");

        fixture.compiler.fails.set(false);
        fixture.refresh().unwrap();
        assert_eq!(fixture.data("1.37"), "3");
    }

    #[test]
    fn refresh_keeps_output_from_another_source() {
        let fixture = Fixture::new();
        std::fs::create_dir_all(fixture.output("1.37")).unwrap();
        std::fs::write(fixture.output("1.37").join("data"), "bundle").unwrap();
        fixture.refresh().unwrap();
        assert_eq!(fixture.data("1.37"), "bundle");
    }

    #[test]
    fn minimal_compilation_keeps_shared_images() {
        let fixture = Fixture::new();
        fixture.refresh().unwrap();
        std::fs::write(fixture.output("1.37").join("common/flags"), "").unwrap();

        let options = PackageOptions {
            dry_run: false,
            minimal: true,
            goods_icons: false,
            game_version: Some("1.37".to_owned()),
        };
        compile_game(
            &fixture.compiler,
            &create_provider(fixture.game.path()).unwrap(),
            &fixture.imaging,
            Game::Eu4,
            &options,
            None,
            fixture.assets.path(),
        )
        .unwrap();
        assert_eq!(fixture.data("1.37"), "2");
        assert!(fixture.output("1.37").join("common/flags").exists());
    }
}
