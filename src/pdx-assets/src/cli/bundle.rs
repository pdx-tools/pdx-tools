use crate::asset_compilers::CompileMode;
use crate::asset_source::{detect_version, find_sources};
use crate::bundler::{AssetBundler, AssetManifest};
use crate::cli::mods::ModArgs;
use crate::images::RustImageProcessor;
use crate::{FileAccessTracker, Game};
use anyhow::{Context, Result};
use clap::Args;
use std::io::stdout;
use std::path::PathBuf;
use std::process::ExitCode;

/// Create optimized asset bundle by tracing file access and bundling required files
#[derive(Args, Debug)]
pub struct BundleArgs {
    /// Game directory containing source files
    #[clap(value_parser)]
    game_directory: Option<PathBuf>,

    /// Output directory
    #[clap(value_parser)]
    out_directory: Option<PathBuf>,

    /// Game to bundle (eu4 or eu5). If not specified, attempts to auto-detect from source
    #[clap(long)]
    game: Option<Game>,

    /// Version of the source game files. Use only if detection is not possible.
    #[clap(long = "game-version", alias = "version")]
    version: Option<String>,

    #[clap(flatten)]
    game_mod: ModArgs,
}

impl BundleArgs {
    pub fn run(&self) -> Result<ExitCode> {
        let game = self.game_mod.game(self.game)?;
        anyhow::ensure!(
            self.version.is_none() || self.game_directory.is_some() || game.is_some(),
            "Use --game or a source path with --game-version"
        );
        let imaging = RustImageProcessor::create()?;
        let out_dir = match self.out_directory.as_ref() {
            Some(dir) => dir.clone(),
            None => PathBuf::from("."),
        };

        let sources = find_sources(self.game_directory.as_deref(), game)?;

        // Process each game
        for (game, game_directory) in sources {
            println!("\n=== Bundling {} ===\n", game);

            let provider = self.game_mod.provider(&game_directory)?;
            let version =
                detect_version(&provider, &game_directory, game, self.version.as_deref())?;

            let release = self.game_mod.release(version);

            let tracking_provider = FileAccessTracker::new(provider);
            // Pack the launcher settings: they give the version of the bundle.
            crate::launcher::raw_version(&tracking_provider)?;
            game.compile_assets(
                &tracking_provider,
                &imaging,
                &release,
                &out_dir,
                CompileMode::Trace,
            )?;

            let zip_filename = format!("{game}-{release}.zip");

            // Extract tracked file access
            let accessed_files = tracking_provider.get_accessed_files();

            let manifest =
                AssetManifest::new(release.version, game_directory.clone(), accessed_files);

            {
                let out = stdout().lock();
                serde_json::to_writer_pretty(out, &manifest)
                    .with_context(|| "Failed to serialize manifest to JSON")?;
                println!();
            };

            let out_file = self
                .out_directory
                .as_ref()
                .map(|dir| dir.join(&zip_filename))
                .unwrap_or_else(|| PathBuf::from(&zip_filename));

            let bundler = AssetBundler::new(manifest, out_file);
            let stats = bundler.bundle(&tracking_provider)?;

            println!("Files added: {}", stats.files_added);
            println!(
                "Uncompressed size: {} MB",
                stats.total_uncompressed_size / 1_024_000
            );
            println!(
                "Compressed size: {} MB",
                stats.total_compressed_size / 1_024_000
            );
            if let Some(ratio) = stats.compression_ratio() {
                println!("Compression ratio: {:.1}%", ratio);
            }

            println!("Asset bundle created successfully for {}!", game);
        }

        Ok(ExitCode::SUCCESS)
    }
}
