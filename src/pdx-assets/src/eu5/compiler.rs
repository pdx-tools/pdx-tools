use crate::app_bundle::{map_entries, write_zip};
use crate::asset_compilers::{CompileMode, load_images};
use crate::images::{
    Color, Geometry, MontageRequest, MontageSizing, OutputFormat, ScaleFilter, WebpQuality,
};
use crate::{GameFiles, ImageProcessor};
use anyhow::Result;
use eu5app::game_data::{
    GameDataError, GoodsData, LocalizationsData,
    game_install::{GameFileSource, RawGameData},
};
use rayon::prelude::*;
use std::io::{Cursor, Read};
use std::path::Path;

const TRADE_GOODS_ICON_PATH: &str = "game/main_menu/gfx/interface/icons/trade_goods";
const FLAGS_PER_ATLAS: usize = 128;
/// Atlases montaged at once. Larger batches gain little speed for the memory of
/// the extra full-size flags.
const ATLASES_PER_BATCH: usize = 2;

struct Eu5Source<'a>(&'a GameFiles);

impl Eu5Source<'_> {
    fn error(&self, e: anyhow::Error, path: &str) -> GameDataError {
        if self.0.exists(path) {
            GameDataError::Io(std::io::Error::other(e), String::from(path))
        } else {
            GameDataError::MissingFile(String::from(path))
        }
    }
}

impl GameFileSource for Eu5Source<'_> {
    fn open_file<'a>(
        &'a self,
        path: &str,
    ) -> std::result::Result<Box<dyn Read + 'a>, GameDataError> {
        let data = self.0.read(path).map_err(|e| self.error(e, path))?;
        Ok(Box::new(Cursor::new(data)))
    }

    fn read_to_string(&self, path: &str) -> std::result::Result<String, GameDataError> {
        let text = self.0.read_to_string(path);
        text.map_err(|e| self.error(e, path))
    }

    fn walk_directory(
        &self,
        path: &str,
        ends_with: &[&str],
    ) -> std::result::Result<Vec<String>, GameDataError> {
        Ok(self.0.list(path, ends_with))
    }
}

pub fn compile_game_bundle<I>(
    fs: &GameFiles,
    imaging: &I,
    out_dir: &Path,
    mode: CompileMode,
) -> Result<()>
where
    I: ImageProcessor,
{
    let source = Eu5Source(fs);
    let (raw_game_data, texture_builder) = RawGameData::from_source(&source)?;

    // Collect goods icon paths before the trace check so DDS files are accessed
    // during bundle tracing even when skipping image processing.
    let mut goods_icon_names = raw_game_data
        .goods
        .keys()
        .map(|name| {
            (
                name.clone(),
                format!("{TRADE_GOODS_ICON_PATH}/icon_goods_{name}.dds"),
            )
        })
        .chain(std::iter::once((
            "_default".to_string(),
            format!("{TRADE_GOODS_ICON_PATH}/_default.dds"),
        )))
        .collect::<Vec<_>>();
    goods_icon_names.sort();
    let goods_images = load_images(fs, goods_icon_names, mode)?;

    // Bundle tracing must visit the coat of arms assets so they are included in
    // newly created source bundles. Full compiles also need them to generate
    // the frontend atlases. Minimal compiles only produce versioned game data,
    // so do not require shared flag assets that older bundles may not contain.
    let flag_renderer = if mode != CompileMode::Minimal {
        let renderer = crate::eu5::coat_of_arms::Eu5FlagRenderer::load(fs)?;
        renderer.trace();
        Some(renderer)
    } else {
        None
    };

    // If we are bundle tracing no need to do expensive image processing or create bundle
    if mode == CompileMode::Trace {
        return Ok(());
    }

    let textures = texture_builder.build()?;

    let topology = textures.world().build_topology_index();

    // Create location data with color awareness
    let locations = textures.location_aware(raw_game_data.locations);

    std::fs::create_dir_all(out_dir)?;

    // Game part: language-agnostic gameplay/lookup data consumed by the game worker.
    let game_path = out_dir.join("game.zip");
    write_zip(
        &game_path,
        &[
            ("location_lookup.bin", bitcode::encode(&locations)),
            (
                "game_data.bin",
                bitcode::encode(&GoodsData {
                    goods: raw_game_data.goods,
                }),
            ),
            ("topology.bin", bitcode::encode(&topology)),
        ],
    )?;

    // English localization part: split out so map workers can ignore it.
    let loc_path = out_dir.join("loc-en.zip");
    write_zip(
        &loc_path,
        &[(
            "localizations.bin",
            bitcode::encode(&LocalizationsData {
                entries: raw_game_data.localizations,
            }),
        )],
    )?;

    // Map part: the world's location tiles and metadata, consumed by the map
    // worker.
    let map_path = out_dir.join("map.zip");
    write_zip(&map_path, &map_entries(textures.world()))?;

    tracing::info!(
        name: "eu5.bundle.complete",
        game_bytes = game_path.metadata()?.len(),
        map_bytes = map_path.metadata()?.len(),
        loc_bytes = loc_path.metadata()?.len(),
        "EU5 optimized bundle parts created"
    );

    if let Some(goods_images) = goods_images {
        let goods_dir = out_dir.join("common/images/goods");
        std::fs::create_dir_all(&goods_dir)?;

        imaging.montage(MontageRequest {
            images: goods_images,
            output_path: goods_dir.join("goods.webp"),
            format: OutputFormat::Webp {
                quality: WebpQuality::Lossless,
            },
            sizing: MontageSizing::Scaled {
                sizes: vec![Geometry::new(32, 32), Geometry::new(128, 128)],
                filter: ScaleFilter::Point,
            },
            background: Some(Color::Transparent),
            additional_args: vec![],
        })?;

        tracing::debug!(
            name: "eu5.goods.icons.complete",
            output_dir = %goods_dir.display(),
            "EU5 goods icon atlas generated"
        );
    }

    if let Some(flag_renderer) = &flag_renderer {
        translate_flags(imaging, out_dir, flag_renderer)?;
    }

    Ok(())
}

/// Render every scoped coat of arms and montage consecutive chunks of 128 sorted
/// keys into multi-resolution flag atlases. Sorting makes the split
/// reproducible and usually keeps a country's named variants together.
fn translate_flags<I>(
    imaging: &I,
    version_dir: &Path,
    renderer: &crate::eu5::coat_of_arms::Eu5FlagRenderer,
) -> Result<()>
where
    I: ImageProcessor,
{
    let flags_dir = version_dir.join("common").join("images").join("flags");
    if flags_dir.exists() {
        std::fs::remove_dir_all(&flags_dir)?;
    }
    std::fs::create_dir_all(&flags_dir)?;

    // Montage a batch of atlases in parallel while the next batch renders, so
    // at most two batches of full-size flags are alive at once.
    let mut atlases = renderer.render_chunks(FLAGS_PER_ATLAS).enumerate();
    let mut batch: Vec<_> = atlases.by_ref().take(ATLASES_PER_BATCH).collect();
    while !batch.is_empty() {
        let (next, montaged) = rayon::join(
            || atlases.by_ref().take(ATLASES_PER_BATCH).collect(),
            || {
                batch
                    .into_par_iter()
                    .try_for_each(|(atlas_index, atlas_images)| {
                        imaging.montage(MontageRequest {
                            images: atlas_images,
                            output_path: flags_dir.join(format!("flags-{atlas_index:02}.webp")),
                            format: OutputFormat::Webp {
                                quality: WebpQuality::Quality(90),
                            },
                            sizing: MontageSizing::Scaled {
                                sizes: crate::eu5::coat_of_arms::flag_montage_geometries(),
                                filter: ScaleFilter::Lanczos,
                            },
                            background: Some(Color::Transparent),
                            additional_args: vec![],
                        })
                    })
            },
        );
        montaged?;
        batch = next;
    }

    tracing::debug!(
        name: "eu5.flags.complete",
        output_dir = %flags_dir.display(),
        flag_count = renderer.flag_count(),
        atlas_count = renderer.flag_count().div_ceil(FLAGS_PER_ATLAS),
        "EU5 country flag atlas generated"
    );

    Ok(())
}
