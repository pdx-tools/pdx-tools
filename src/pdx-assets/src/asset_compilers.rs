use crate::{FileProvider, Game, images::ImageProcessor};
use anyhow::Result;
use image::RgbaImage;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CompileMode {
    /// Read all inputs, so that `bundle` can record them, but write nothing.
    Trace,
    /// Write only the data of the game version, without the images that the
    /// versions share.
    Minimal,
    /// Write all output, including the EU5 goods icons, which are checked in
    /// with the frontend.
    Full,
    /// Write the output of `Full` that is not checked in.
    Dev,
}

impl CompileMode {
    pub(crate) fn writes_images(self) -> bool {
        matches!(self, CompileMode::Full | CompileMode::Dev)
    }
}

/// Read each keyed image so bundle tracing records it. Only a mode that writes
/// images decodes them.
pub(crate) fn load_images<P: FileProvider + ?Sized>(
    fs: &P,
    images: Vec<(String, String)>,
    mode: CompileMode,
) -> Result<Option<Vec<(String, RgbaImage)>>> {
    if !mode.writes_images() {
        for (_, path) in &images {
            fs.read_file(path)?;
        }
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

impl Game {
    /// Compile the game files into `out_dir`, the directory of this version.
    pub fn compile_assets<P: FileProvider, I: ImageProcessor>(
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
            game => anyhow::bail!("{game} has no asset pipeline. Use fetch-game to download it"),
        }
    }
}
