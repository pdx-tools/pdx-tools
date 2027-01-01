use crate::asset_compilers::{CompileMode, replace_directory};
use crate::asset_source::{detect_version, find_sources};
use crate::images::RustImageProcessor;
use crate::{Game, create_provider};
use anyhow::{Context, Result};
use clap::Args;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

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

    /// Game to compile (eu4, eu5, hoi4, or vic3). If not specified, attempts to auto-detect from source
    #[clap(long)]
    game: Option<Game>,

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

        let sources = find_sources(self.source_path.as_deref(), self.game)?;

        let imaging = RustImageProcessor::create()?;

        let mode = if self.minimal {
            CompileMode::Minimal
        } else {
            CompileMode::Full
        };

        for (game, source_path) in sources {
            println!("\n=== Compiling {game} ===\n");
            let start = Instant::now();
            let provider = create_provider(&source_path).with_context(|| {
                format!("Failed to create provider for: {}", source_path.display())
            })?;
            let version = detect_version(&provider, &source_path, game, self.version.as_deref())?;
            let output = base_output.join(game.to_string()).join(&version);
            replace_directory(&output, |dir| {
                game.compile_assets(&provider, &imaging, &version, dir, mode)?;

                // A minimal compilation has no images, so keep the current ones.
                let images = output.join("common");
                if self.minimal && images.exists() {
                    copy_directory(&images, &dir.join("common"))?;
                }
                Ok(())
            })?;
            println!(
                "Asset processing completed successfully for {game} ({version}) in {:.1}s!",
                start.elapsed().as_secs_f64()
            );
        }

        Ok(ExitCode::SUCCESS)
    }
}

fn copy_directory(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let to = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_directory(&entry.path(), &to)?;
        } else {
            std::fs::copy(entry.path(), to)?;
        }
    }
    Ok(())
}
