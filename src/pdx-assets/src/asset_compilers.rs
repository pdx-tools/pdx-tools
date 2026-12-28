use crate::{FileProvider, Game, images::ImageProcessor};
use anyhow::{Context, Result};
use image::RgbaImage;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CompileMode {
    /// Read all inputs, so that `bundle` can record them, but write nothing.
    Trace,
    /// Write only the data of the game version, without the images that the
    /// versions share.
    Minimal,
    /// Write all output.
    Full,
}

/// The game files for the crates that parse them
pub(crate) struct GameFiles<'a, P: ?Sized>(pub &'a P);

impl<P: FileProvider + ?Sized> pdx_game_data::install::GameFileSource for GameFiles<'_, P> {
    fn read_file(&self, path: &str) -> Result<Vec<u8>> {
        self.0.read_file(path)
    }

    fn file_exists(&self, path: &str) -> bool {
        self.0.file_exists(path)
    }

    fn walk_directory(&self, path: &str, ends_with: &[&str]) -> Result<Vec<String>> {
        self.0.walk_directory(path, ends_with)
    }
}

/// Decode each keyed image for a full compilation. Tracing only reads them.
pub(crate) fn load_images<P: FileProvider + ?Sized>(
    fs: &P,
    images: Vec<(String, String)>,
    mode: CompileMode,
) -> Result<Option<Vec<(String, RgbaImage)>>> {
    if mode == CompileMode::Trace {
        for (_, path) in &images {
            fs.read_file(path)?;
        }
    }
    if mode != CompileMode::Full {
        return Ok(None);
    }

    images
        .into_iter()
        .map(|(key, path)| {
            let image = crate::images::decode(&fs.read_file(&path)?, &path)?;
            Ok((key, image.into_rgba8()))
        })
        .collect::<Result<_>>()
        .map(Some)
}

/// Replace a directory with what `write` puts in an empty one.
///
/// The Wasm build embeds the compiled assets, so incomplete output breaks it.
/// If `write` fails, the directory stays as it was.
pub(crate) fn replace_directory(
    output: &Path,
    write: impl FnOnce(&Path) -> Result<()>,
) -> Result<()> {
    let parent = output.parent().context("The output has no parent")?;
    std::fs::create_dir_all(parent)?;
    let staging = tempfile::Builder::new()
        .prefix(".staging-")
        .tempdir_in(parent)?;
    let new = staging.path().join("new");
    std::fs::create_dir(&new)?;
    write(&new)?;

    // Move the old directory instead of deleting it in place, which stops
    // halfway if a file is in use.
    let old = staging.path().join("old");
    let in_use = || format!("Failed to replace {}", output.display());
    if output.exists() {
        std::fs::rename(output, &old).with_context(in_use)?;
    }
    if let Err(err) = std::fs::rename(&new, output) {
        if old.exists() {
            std::fs::rename(&old, output)?;
        }
        return Err(err).with_context(in_use);
    }
    Ok(())
}

impl Game {
    /// Compile the game files into `out_dir`, the directory of this version.
    pub(crate) fn compile_assets<P: FileProvider, I: ImageProcessor>(
        self,
        provider: &P,
        imaging: &I,
        version: &str,
        out_dir: &Path,
        mode: CompileMode,
    ) -> Result<()> {
        match self {
            Game::Eu4 => {
                let minor = crate::eu4::game_version::parse_minor(version)?;
                crate::eu4::compiler::parse_game_assets(provider, imaging, out_dir, minor, mode)
            }
            Game::Eu5 => {
                crate::eu5::compiler::compile_game_bundle(provider, imaging, out_dir, mode)
            }
            Game::Hoi4 => {
                crate::hoi4::compiler::compile_game_bundle(provider, imaging, out_dir, mode)
            }
            Game::Vic3 => crate::vic3::compiler::compile_game_bundle(provider, out_dir, mode),
            game => anyhow::bail!("{game} has no asset pipeline. Use fetch-game to download it"),
        }
    }
}
