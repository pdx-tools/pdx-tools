use crate::{FileProvider, images::ImageProcessor};
use anyhow::{Context, Result};
use image::RgbaImage;
use std::path::Path;

pub trait GameAssetCompiler {
    fn compile_assets<P: FileProvider, I: ImageProcessor>(
        &self,
        provider: &P,
        imaging: &I,
        out_dir: &Path,
        options: &PackageOptions,
    ) -> Result<CompilationOutput>;
}

#[derive(Debug, Clone)]
pub struct CompilationOutput {
    pub game_version: String, // major.minor
}

#[derive(Debug, Clone)]
pub struct PackageOptions {
    pub minimal: bool,
    pub dry_run: bool,
    /// Write the EU5 goods icons, which are checked in with the frontend.
    pub goods_icons: bool,
    pub game_version: Option<String>,
}

impl PackageOptions {
    pub fn dry_run() -> Self {
        Self {
            dry_run: true,
            minimal: true,
            goods_icons: false,
            game_version: None,
        }
    }
}

/// Read each keyed image so bundle tracing records it. Only a compile that
/// writes images, one neither minimal nor a dry run, decodes them.
pub(crate) fn load_images<P: FileProvider + ?Sized>(
    fs: &P,
    images: Vec<(String, String)>,
    options: &PackageOptions,
) -> Result<Option<Vec<(String, RgbaImage)>>> {
    if options.dry_run || options.minimal {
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

pub struct Eu4AssetCompliler;

impl GameAssetCompiler for Eu4AssetCompliler {
    fn compile_assets<P: FileProvider, I: ImageProcessor>(
        &self,
        provider: &P,
        imaging: &I,
        out_dir: &Path,
        options: &PackageOptions,
    ) -> Result<CompilationOutput> {
        let game_version = match &options.game_version {
            Some(version) => version.clone(),
            None => crate::eu4::game_version::extract_game_version(provider)
                .context("Unable to extract EU4 game version")?,
        };
        let minor = crate::eu4::game_version::parse_minor(&game_version)?;
        let out_dir = out_dir.join("eu4").join(&game_version);
        crate::eu4::compiler::parse_game_assets(provider, imaging, &out_dir, minor, options)?;
        Ok(CompilationOutput { game_version })
    }
}

pub struct Eu5AssetCompiler;

impl GameAssetCompiler for Eu5AssetCompiler {
    fn compile_assets<P: FileProvider, I: ImageProcessor>(
        &self,
        provider: &P,
        imaging: &I,
        out_dir: &Path,
        options: &PackageOptions,
    ) -> Result<CompilationOutput> {
        let game_version = options
            .game_version
            .clone()
            .context("EU5 asset version was not resolved")?;

        crate::eu5::compiler::compile_game_bundle(
            provider,
            imaging,
            out_dir,
            &game_version,
            options,
        )?;

        Ok(CompilationOutput { game_version })
    }
}
