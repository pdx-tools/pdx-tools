use crate::asset_compilers::{PackageOptions, load_images};
use crate::images::{
    Color, Geometry, MontageRequest, MontageSizing, OutputFormat, ScaleFilter, WebpQuality,
};
use crate::{FileProvider, ImageProcessor};
use anyhow::Result;
use eu5app::game_data::{
    BUNDLE_WINDOW_LOG_MAX, GoodsData, LocalizationsData, TILES_ENTRY, WorldMetadata,
    game_install::{GameFileSource, RawGameData},
};
use pdx_map::WorldTiles;
use rawzip::CompressionMethod;
use rayon::prelude::*;
use std::io::Write;
use std::path::Path;

const FRONTEND_GOODS_ICONS_DIR: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../app/app/features/eu5/components/icons/goods"
);

const TRADE_GOODS_ICON_PATH: &str = "game/main_menu/gfx/interface/icons/trade_goods";
const FLAGS_PER_ATLAS: usize = 128;
/// Atlases montaged at once. Larger batches gain little speed for the memory of
/// the extra full-size flags.
const ATLASES_PER_BATCH: usize = 2;
/// The app downloads these bundles for each game version, so compress hard: the
/// map tiles are a third smaller at 19 than at 7, for seconds more compile time.
const ZSTD_LEVEL: i32 = 19;

struct FileProviderAdapter<P>(P);

impl<P> GameFileSource for FileProviderAdapter<P>
where
    P: FileProvider,
{
    fn open_file<'a>(
        &'a self,
        path: &str,
    ) -> std::result::Result<Box<dyn std::io::Read + 'a>, eu5app::game_data::GameDataError> {
        self.0
            .open_file(path)
            .map_err(|e| map_provider_error(e, path))
    }

    fn read_to_string(
        &self,
        path: &str,
    ) -> std::result::Result<String, eu5app::game_data::GameDataError> {
        self.0
            .read_to_string(path)
            .map_err(|e| map_provider_error(e, path))
    }

    fn walk_directory(
        &self,
        path: &str,
        ends_with: &[&str],
    ) -> std::result::Result<Vec<String>, eu5app::game_data::GameDataError> {
        self.0
            .walk_directory(path, ends_with)
            .map_err(|e| map_provider_error(e, path))
    }
}

fn map_provider_error(e: anyhow::Error, path: &str) -> eu5app::game_data::GameDataError {
    let message = e.to_string();
    if message.contains("File not found") || message.contains("No such file or directory") {
        eu5app::game_data::GameDataError::MissingFile(String::from(path))
    } else {
        eu5app::game_data::GameDataError::Io(std::io::Error::other(e), String::from(path))
    }
}

pub fn compile_game_bundle<P, I>(
    fs: &P,
    imaging: &I,
    out_dir: &Path,
    game_version: &str,
    options: &PackageOptions,
) -> Result<()>
where
    P: FileProvider,
    I: ImageProcessor,
{
    let provider = FileProviderAdapter(fs);
    let (raw_game_data, texture_builder) = RawGameData::from_source(&provider)?;

    // Collect goods icon paths now (before dry_run check) so DDS files are
    // accessed during bundle tracing even when skipping image processing.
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
    let goods_images = load_images(fs, goods_icon_names, options)?;

    // Bundle tracing must visit the coat of arms assets so they are included in
    // newly created source bundles. Full compiles also need them to generate
    // the frontend atlases. Minimal compiles only produce versioned game data,
    // so do not require shared flag assets that older bundles may not contain.
    let flag_renderer = if options.dry_run || !options.minimal {
        let renderer = crate::eu5::coat_of_arms::Eu5FlagRenderer::load(fs)?;
        renderer.trace();
        Some(renderer)
    } else {
        None
    };

    // If we are bundle tracing no need to do expensive image processing or create bundle
    if options.dry_run {
        return Ok(());
    }

    let textures = texture_builder.build()?;

    let topology = textures.textures().world().build_topology_index();

    // Create location data with color awareness
    let locations = textures.location_aware(raw_game_data.locations);

    // Create per-version output directory: assets/game/eu5/{version}/
    let version_dir = out_dir.join("eu5").join(game_version);
    std::fs::create_dir_all(&version_dir)?;

    // Game part: language-agnostic gameplay/lookup data consumed by the game worker.
    let game_path = version_dir.join("game.zip");
    {
        let output = std::fs::File::create(&game_path)?;
        let writer = std::io::BufWriter::new(output);
        let mut archive = rawzip::ZipArchiveWriter::new(writer);

        write_entry(
            &mut archive,
            "location_lookup.bin",
            &postcard::to_allocvec(&locations)?,
        )?;
        write_entry(
            &mut archive,
            "game_data.bin",
            &postcard::to_allocvec(&GoodsData {
                goods: raw_game_data.goods,
            })?,
        )?;
        write_entry(
            &mut archive,
            "topology.bin",
            &postcard::to_allocvec(&topology)?,
        )?;
        archive.finish()?
    };

    // English localization part: split out so map workers can ignore it.
    let loc_path = version_dir.join("loc-en.zip");
    {
        let output = std::fs::File::create(&loc_path)?;
        let writer = std::io::BufWriter::new(output);
        let mut archive = rawzip::ZipArchiveWriter::new(writer);
        write_entry(
            &mut archive,
            "localizations.bin",
            &postcard::to_allocvec(&LocalizationsData {
                entries: raw_game_data.localizations,
            })?,
        )?;
        archive.finish()?
    };

    // Map part: the world's location tiles and metadata, consumed by the map
    // worker.
    let map_path = version_dir.join("map.zip");
    {
        let output = std::fs::File::create(&map_path)?;
        let writer = std::io::BufWriter::new(output);
        let mut archive = rawzip::ZipArchiveWriter::new(writer);

        let max_location_index = textures.textures().world().max_location_index().value();
        write_entry(
            &mut archive,
            "world_meta.bin",
            &postcard::to_allocvec(&WorldMetadata::new(max_location_index))?,
        )?;

        let tiles = WorldTiles::from_rows(textures.textures().world().as_rows());
        write_entry(&mut archive, TILES_ENTRY, &tiles.to_le_bytes())?;

        archive.finish()?
    };

    tracing::info!(
        name: "eu5.bundle.complete",
        game_path = %game_path.display(),
        map_path = %map_path.display(),
        loc_path = %loc_path.display(),
        "EU5 optimized bundle parts created"
    );

    if let (Some(goods_images), Some(flag_renderer)) = (goods_images, &flag_renderer) {
        let frontend_goods_dir = Path::new(FRONTEND_GOODS_ICONS_DIR);
        std::fs::create_dir_all(frontend_goods_dir)?;

        imaging.montage(MontageRequest {
            images: goods_images,
            output_path: frontend_goods_dir.join("goods.webp"),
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

        tracing::info!(
            name: "eu5.goods.icons.complete",
            output_dir = %frontend_goods_dir.display(),
            "EU5 goods icon atlas generated"
        );

        translate_flags(imaging, &version_dir, flag_renderer)?;
    }

    Ok(())
}

/// Render every scoped coat of arms and montage consecutive chunks of 128 sorted
/// keys into multi-resolution flag atlases. Sorting makes the split
/// reproducible and usually keeps a country's named variants together.
fn translate_flags<I, P>(
    imaging: &I,
    version_dir: &Path,
    renderer: &crate::eu5::coat_of_arms::Eu5FlagRenderer<P>,
) -> Result<()>
where
    I: ImageProcessor,
    P: FileProvider + ?Sized,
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

    tracing::info!(
        name: "eu5.flags.complete",
        output_dir = %flags_dir.display(),
        flag_count = renderer.flag_count(),
        atlas_count = renderer.flag_count().div_ceil(FLAGS_PER_ATLAS),
        "EU5 country flag atlas generated"
    );

    Ok(())
}

fn write_entry<W: Write>(
    archive: &mut rawzip::ZipArchiveWriter<W>,
    filename: &str,
    bytes: &[u8],
) -> Result<()> {
    let (mut entry, config) = archive
        .new_file(filename)
        .compression_method(CompressionMethod::ZSTD)
        .start()?;
    let encoder =
        pdx_zstd::Encoder::with_window_log(&mut entry, ZSTD_LEVEL, BUNDLE_WINDOW_LOG_MAX)?;
    let mut writer = config.wrap(encoder);
    writer.write_all(bytes)?;

    let (encoder, out) = writer.finish()?;
    encoder.finish()?;
    let uncompressed_size = out.uncompressed_size();
    let compressed_size = entry.finish(out)?.compressed_size();

    tracing::info!(
        name: "eu5.write.complete",
        file_name = filename,
        compression_uncompressed_size = uncompressed_size,
        compression_compressed_size = compressed_size,
        compression_ratio = ?((compressed_size as f64 / uncompressed_size as f64) * 100.0),
        "file written"
    );

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn entries_decode_under_the_window_limit_of_the_app() {
        // Larger than the window, so the encoder cannot shrink the window to
        // the size of the data
        let window = 1usize << BUNDLE_WINDOW_LOG_MAX;
        let data: Vec<u8> = (0..window + window / 2)
            .map(|i| (i as u32).wrapping_mul(0x9E37_79B1).to_le_bytes()[3])
            .collect();

        let mut zip = Vec::new();
        let mut archive = rawzip::ZipArchiveWriter::new(&mut zip);
        write_entry(&mut archive, "data.bin", &data).unwrap();
        archive.finish().unwrap();

        let zip = rawzip::ZipArchive::from_slice(&zip).unwrap();
        let entry = zip.entries().next().unwrap().unwrap();
        let entry = zip.get_entry(entry.wayfinder()).unwrap();
        let mut decoder =
            pdx_zstd::Decoder::with_window_log_max(entry.data(), BUNDLE_WINDOW_LOG_MAX).unwrap();
        let mut decoded = Vec::new();
        decoder.read_to_end(&mut decoded).unwrap();
        assert!(decoded == data);
    }
}
