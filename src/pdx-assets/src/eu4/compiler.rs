use crate::FileProvider;
use crate::asset_compilers::{CompileMode, load_images};
use crate::asset_source::Release;
use crate::eu4::achievements;
use crate::eu4::game_version::parse_minor;
use anyhow::Context;
use eu4game::game_data::game_install::{GameFileSource, RawGameData, UiImages, sprites};
use eu4save::ProvinceId;
use eu5save::hash::FnvBuildHasher;
use pdx_map::{HemisphereLength, R16, WorldRows, WorldTiles};
use rawbmp::Rgb;
use rayon::prelude::*;
use std::collections::{BTreeMap, HashMap};
use std::io::{BufWriter, Write};
use std::path::Path;

// Empirically, q88 is the knee where higher quality adds substantially more
// bytes than fidelity across both continuous-tone and transparent atlases.
const MONTAGE_WEBP_QUALITY: u8 = 88;

struct FileProviderAdapter<'a, P: ?Sized> {
    files: &'a P,
    is_mod: bool,
}

impl<P: FileProvider + ?Sized> GameFileSource for FileProviderAdapter<'_, P> {
    fn read_file(&self, path: &str) -> anyhow::Result<Vec<u8>> {
        self.files.read_file(path)
    }

    fn file_exists(&self, path: &str) -> bool {
        self.files.file_exists(path)
    }

    fn walk_directory(&self, path: &str, ends_with: &[&str]) -> anyhow::Result<Vec<String>> {
        self.files.walk_directory(path, ends_with)
    }

    fn tolerate(&self, problem: anyhow::Error) -> anyhow::Result<()> {
        if self.is_mod {
            tracing::warn!("{problem:#}");
            return Ok(());
        }
        Err(problem)
    }
}

/// Compile the game, or a mod on top of it. The app shows the game's own icons
/// with a mod, so a mod's only images are its map and flags.
pub fn parse_game_assets<P, I>(
    fs: &P,
    imaging: &I,
    out_dir: &Path,
    release: &Release,
    mode: CompileMode,
) -> anyhow::Result<()>
where
    P: FileProvider + ?Sized,
    I: crate::images::ImageProcessor,
{
    let minor = parse_minor(&release.version)?;
    let is_mod = release.mod_id.is_some();
    let source = FileProviderAdapter { files: fs, is_mod };
    let raw = RawGameData::from_source(&source, minor)?;

    translate_map(fs, imaging, out_dir, mode)?;
    translate_flags(fs, imaging, out_dir, mode).context("country flag error")?;
    if !is_mod {
        let ui = UiImages::from_source(&source)?;
        translate_ui_images(fs, imaging, &ui, out_dir, mode)?;
        translate_achievements_images(fs, imaging, out_dir, mode)
            .context("achievement images error")?;
        translate_building_images(fs, imaging, out_dir, mode).context("building images error")?;
    }

    // Skip output generation in trace mode
    if mode != CompileMode::Trace {
        generate_province_definition_binaries(fs, raw.province_colors(), out_dir)?;

        let raw = raw.game().encode();

        // The app downloads data.bin for each save, so compress it hard: one
        // frame of known size also keeps the decoder's window to the data.
        std::fs::write(out_dir.join("data-raw.bin"), &raw)?;
        std::fs::write(out_dir.join("data.bin"), zstd::bulk::compress(&raw, 19)?)?;
    }

    Ok(())
}

/// The atlases of trade company investments, ruler personalities, and
/// advisors
fn translate_ui_images<P, I>(
    fs: &P,
    imaging: &I,
    ui: &UiImages,
    out_dir: &Path,
    mode: CompileMode,
) -> anyhow::Result<()>
where
    P: FileProvider + ?Sized,
    I: crate::images::ImageProcessor,
{
    use crate::images::{Color, Geometry, MontageRequest, MontageSizing, OutputFormat};
    use crate::images::{ScaleFilter, WebpQuality};

    let format = OutputFormat::Webp {
        quality: WebpQuality::Quality(MONTAGE_WEBP_QUALITY),
    };
    let atlases = [
        (
            &ui.trade_company_investments,
            "tc-investments/investments.webp",
            MontageSizing::Native,
            None,
        ),
        (
            &ui.ruler_personalities,
            "personalities/personalities.webp",
            MontageSizing::Native,
            Some(Color::Transparent),
        ),
        (
            &ui.advisors,
            "advisors/advisors.webp",
            // The UI displays advisors at 32px or 48px; generate one atlas at
            // the native 77px size and let the browser downscale it.
            MontageSizing::Scaled {
                sizes: vec![Geometry::new(77, 77)],
                filter: ScaleFilter::Lanczos,
            },
            Some(Color::Transparent),
        ),
    ];

    for (images, output, sizing, background) in atlases {
        let images = images.iter().map(|x| (x.key.clone(), x.path.clone()));
        let Some(images) = load_images(fs, images.collect(), mode)? else {
            continue;
        };
        let output_path = out_dir.join("common/images").join(output);
        std::fs::create_dir_all(output_path.parent().unwrap())?;
        imaging.montage(MontageRequest {
            images,
            output_path,
            format: format.clone(),
            sizing,
            background,
            additional_args: vec![],
        })?;
    }

    Ok(())
}

fn translate_flags<P, I>(
    fs: &P,
    imaging: &I,
    out_dir: &Path,
    mode: CompileMode,
) -> anyhow::Result<()>
where
    P: FileProvider + ?Sized,
    I: crate::images::ImageProcessor,
{
    // Walk flags directory and get all flag files
    let mut flag_files = fs.walk_directory("gfx/flags", &[".tga", ".dds"])?;
    // Mods keep flags that they do not use in subdirectories
    flag_files.retain(|path| path.matches('/').count() == 2);
    // One flag for each tag, as the app finds a flag by its place among the
    // tags. A TGA, the format of the game's flags, sorts last and thus wins.
    let mut flags_by_tag = BTreeMap::new();

    for flag_file in flag_files {
        // Extract flag name from path
        let path = Path::new(&flag_file);
        if let Some(file_stem) = path.file_stem()
            && let Some(tag) = file_stem.to_str()
        {
            flags_by_tag.insert(tag.to_string(), flag_file.clone());
        }
    }

    let Some(flags) = load_images(fs, flags_by_tag.into_iter().collect(), mode)? else {
        return Ok(());
    };

    let base_flag_path = Path::new(&out_dir).join("common/images/flags");
    std::fs::create_dir_all(&base_flag_path)
        .with_context(|| format!("unable to create: {}", base_flag_path.display()))?;

    let montage_request = crate::images::MontageRequest {
        images: flags,
        output_path: base_flag_path.join("flags.webp"),
        format: crate::images::OutputFormat::Webp {
            quality: crate::images::WebpQuality::Quality(MONTAGE_WEBP_QUALITY),
        },
        sizing: crate::images::MontageSizing::Scaled {
            sizes: vec![
                crate::images::Geometry::new(8, 8),
                crate::images::Geometry::new(64, 64),
                crate::images::Geometry::new(128, 128),
            ],
            filter: crate::images::ScaleFilter::Lanczos,
        },
        background: Some(crate::images::Color::White),
        additional_args: vec!["-alpha".to_string(), "Off".to_string()],
    };

    imaging
        .montage(montage_request)
        .context("unable to create country flag montage")?;

    Ok(())
}

fn translate_achievements_images<P, I>(
    fs: &P,
    imaging: &I,
    out_dir: &Path,
    mode: CompileMode,
) -> anyhow::Result<()>
where
    P: FileProvider + ?Sized,
    I: crate::images::ImageProcessor,
{
    let achievements_gfx_data = fs.read_file("interface/achievements.gfx")?;
    let achievement_paths = achievements::achievement_images(&achievements_gfx_data)
        .context("unable to parse interface/achievements.gfx")?;

    // Bundle the icon of every achievement, so that support for another one
    // does not require new bundles. The sprite has only the supported ones.
    if mode == CompileMode::Trace {
        for path in achievement_paths.values() {
            fs.read_file(&path.display().to_string().replace("//", "/"))?;
        }
        return Ok(());
    }

    let achievement_data = eu4_achievements::achievements();

    let mut achieves = achievement_data
        .iter()
        .filter_map(|x| {
            let path = achievement_paths.get(&x.id)?;
            let achievement_path = path.display().to_string().replace("//", "/");
            Some((x.id.to_string(), achievement_path))
        })
        .collect::<Vec<_>>();

    achieves.sort_unstable_by(|a, b| a.0.cmp(&b.0));

    let Some(achieves) = load_images(fs, achieves, mode)? else {
        return Ok(());
    };

    let base_achievements_path = Path::new(&out_dir).join("common/images/achievements");
    std::fs::create_dir_all(&base_achievements_path)
        .with_context(|| format!("unable to create: {}", base_achievements_path.display()))?;

    // Create montage using trait
    let montage_request = crate::images::MontageRequest {
        images: achieves,
        output_path: base_achievements_path.join("achievements.webp"),
        format: crate::images::OutputFormat::Webp {
            quality: crate::images::WebpQuality::Quality(MONTAGE_WEBP_QUALITY),
        },
        sizing: crate::images::MontageSizing::Scaled {
            sizes: vec![crate::images::Geometry::new(64, 64)],
            filter: crate::images::ScaleFilter::Point,
        },
        background: Some(crate::images::Color::Transparent),
        additional_args: vec![],
    };

    imaging
        .montage(montage_request)
        .context("unable to create achievement images montage")?;

    Ok(())
}

fn translate_building_images<P, I>(
    fs: &P,
    imaging: &I,
    out_dir: &Path,
    mode: CompileMode,
) -> anyhow::Result<()>
where
    P: FileProvider + ?Sized,
    I: crate::images::ImageProcessor,
{
    let base_path = Path::new(&out_dir).join("common/images/buildings");
    if mode == CompileMode::Full {
        std::fs::create_dir_all(&base_path)
            .with_context(|| format!("unable to create: {}", base_path.display()))?;
    }

    let data = fs.read_file("interface/building_icons.gfx")?;
    let sprites =
        sprites::parse_sprites(&data).context("unable to parse interface/building_icons.gfx")?;

    let mut western_buildings = Vec::new();
    let mut global_buildings = Vec::new();

    for sprite in sprites {
        let mut new_name = String::from(sprite.name.get(4..).unwrap());
        let image_path = sprite.texturefile.to_string_lossy().replace("//", "/");

        // Find buildings like "latin_temple.tga" which should have their name "GFX_temple",
        // mapped to temple_westerngfx
        if sprite
            .texturefile
            .file_name()
            .is_some_and(|x| x.to_string_lossy().starts_with("latin_"))
        {
            // Map GFX_shipyard texturefile to to
            new_name = format!("{}_westerngfx", new_name);
        }

        if new_name.ends_with("pagan") {
            new_name = new_name.replace("pagan", "africangfx");
        }

        if new_name.ends_with("muslim") {
            new_name = new_name.replace("muslim", "muslimgfx");
        }

        let tga_path = format!("{}.tga", image_path.trim_end_matches(".dds"));
        let dds_path = format!("{}.dds", image_path.trim_end_matches(".tga"));

        let final_image_path = if fs.file_exists(&tga_path) {
            tga_path
        } else if fs.file_exists(&dds_path) {
            dds_path
        } else {
            image_path.clone()
        };

        if new_name.ends_with("westerngfx") {
            western_buildings.push((new_name, final_image_path));
        } else if !new_name.ends_with("gfx") {
            global_buildings.push((new_name, final_image_path));
        }
    }

    let western_buildings = load_images(fs, western_buildings, mode)?;
    let global_buildings = load_images(fs, global_buildings, mode)?;
    let (Some(western_buildings), Some(global_buildings)) = (western_buildings, global_buildings)
    else {
        return Ok(());
    };

    // Turn alpha off as else buildings like latin_admiralty are converted to
    // something that is completely transparent
    let additional_args = vec!["-alpha".to_string(), "Off".to_string()];

    let montage_request = crate::images::MontageRequest {
        images: western_buildings,
        output_path: base_path.join("westerngfx.webp"),
        format: crate::images::OutputFormat::Webp {
            quality: crate::images::WebpQuality::Quality(MONTAGE_WEBP_QUALITY),
        },
        sizing: crate::images::MontageSizing::Native,
        background: Some(crate::images::Color::White),
        additional_args: additional_args.clone(),
    };

    imaging.montage(montage_request)?;

    let montage_request = crate::images::MontageRequest {
        images: global_buildings,
        output_path: base_path.join("global.webp"),
        format: crate::images::OutputFormat::Webp {
            quality: crate::images::WebpQuality::Quality(MONTAGE_WEBP_QUALITY),
        },
        sizing: crate::images::MontageSizing::Native,
        background: Some(crate::images::Color::White),
        additional_args,
    };

    imaging.montage(montage_request)?;

    Ok(())
}

fn translate_map<P, I>(
    fs: &P,
    imaging: &I,
    out_game_dir: &Path,
    mode: CompileMode,
) -> anyhow::Result<()>
where
    P: FileProvider + ?Sized,
    I: crate::images::ImageProcessor,
{
    let base_image_dir = out_game_dir.join("map");
    if mode != CompileMode::Trace {
        std::fs::create_dir_all(&base_image_dir)
            .with_context(|| format!("unable to create: {}", base_image_dir.display()))?;
    }

    use crate::images::{CropGeometry, Geometry, ImageOperation, TileGeometry};
    let tile = || Some(ImageOperation::Tile(TileGeometry::new(2, 1)));
    let rock = Some(ImageOperation::Crop(CropGeometry::new(512, 512, 1024, 512)));
    let green = Some(ImageOperation::Crop(CropGeometry::new(512, 512, 512, 1024)));

    // Each map texture and the lossless WebPs made from it. Encoding dominates
    // the compile, so textures, and the outputs of each, run in parallel.
    let textures = [
        ("provinces.bmp", vec![("provinces-%d.webp", tile())]),
        ("terrain.bmp", vec![("terrain-%d.webp", tile())]),
        ("rivers.bmp", vec![("rivers-%d.webp", tile())]),
        ("terrain/occupation.dds", vec![("occupation.webp", None)]),
        ("world_normal.bmp", vec![("world_normal.webp", None)]),
        (
            "terrain/colormap_summer.dds",
            vec![("colormap_summer.webp", None)],
        ),
        (
            "terrain/colormap_water.dds",
            vec![("colormap_water.webp", None)],
        ),
        ("terrain/noise-2d.dds", vec![("noise-2d.webp", None)]),
        (
            "heightmap.bmp",
            vec![(
                "heightmap.webp",
                Some(ImageOperation::Resize(Geometry::new(2816, 1024))),
            )],
        ),
        (
            "terrain/atlas_normal0.dds",
            vec![
                ("atlas_normal0.webp", None),
                ("atlas_normal0_rock.webp", rock.clone()),
                ("atlas_normal0_green.webp", green.clone()),
            ],
        ),
        (
            "terrain/atlas0.dds",
            vec![
                ("atlas0.webp", None),
                ("atlas0_rock.webp", rock),
                ("atlas0_green.webp", green),
            ],
        ),
    ];

    textures
        .into_par_iter()
        .try_for_each(|(source, outputs)| -> anyhow::Result<()> {
            let image_path = format!("map/{source}");
            let data = fs.read_file(&image_path)?;
            if mode == CompileMode::Trace {
                return Ok(());
            }
            let texture = crate::images::decode(&data, &image_path)?;
            drop(data);

            outputs
                .into_par_iter()
                .try_for_each(|(file_name, operation)| {
                    imaging
                        .convert(crate::images::ConvertRequest {
                            image: &texture,
                            output_path: base_image_dir.join(file_name),
                            format: crate::images::OutputFormat::Webp {
                                quality: crate::images::WebpQuality::Lossless,
                            },
                            operation,
                        })
                        .with_context(|| format!("unable to convert {image_path} to {file_name}"))
                })
        })?;

    Ok(())
}

/// Write the province colors, sorted by color and then id, and the tiles
fn generate_province_definition_binaries<P>(
    fs: &P,
    definitions: &[(Rgb, ProvinceId)],
    out_game_dir: &Path,
) -> anyhow::Result<()>
where
    P: FileProvider + ?Sized,
{
    let mut provs: Vec<_> = definitions
        .iter()
        .enumerate()
        .map(|(i, (_rgb, id))| (id, i))
        .collect();
    provs.sort_unstable_by_key(|(id, _index)| **id);
    // The app finds the color of a province by its ID
    anyhow::ensure!(
        (provs.iter().enumerate()).all(|(i, (id, _))| usize::from(id.as_u16()) == i),
        "map/definition.csv skips or repeats a province ID"
    );

    let map_dir = out_game_dir.join("map");
    std::fs::create_dir_all(&map_dir)?;

    // These files don't compress that well (and are small), so we skip compression
    let color_order_file = std::fs::File::create(map_dir.join("color-order.bin"))?;
    let mut color_order_writer = BufWriter::new(color_order_file);
    for (rgb, _prov_id) in definitions {
        color_order_writer.write_all(&[rgb.r, rgb.g, rgb.b])?;
    }
    color_order_writer.flush()?;

    let color_index_file = std::fs::File::create(map_dir.join("color-index.bin"))?;
    let mut color_index_writer = BufWriter::new(color_index_file);
    for (_prov_id, index) in &provs {
        let val = *index as u16;
        let data = val.to_le_bytes();
        color_index_writer.write_all(&data)?;
    }
    color_index_writer.flush()?;

    generate_province_tiles(fs, definitions, &map_dir)?;

    Ok(())
}

#[tracing::instrument(name = "eu4.generate_province_tiles", level = "debug", skip_all)]
fn generate_province_tiles<P>(
    fs: &P,
    definitions: &[(Rgb, ProvinceId)],
    map_dir: &Path,
) -> anyhow::Result<()>
where
    P: FileProvider + ?Sized,
{
    let color_indices: HashMap<u32, R16, FnvBuildHasher> = definitions
        .iter()
        .enumerate()
        .map(|(idx, (rgb, _id))| {
            let key = rgb_key(rgb.r, rgb.g, rgb.b);
            (key, R16::new(idx as u16))
        })
        .collect();

    let provinces_file_data = fs.read_file("map/provinces.bmp")?;
    let provinces_bmp =
        rawbmp::Bmp::parse(&provinces_file_data).context("Unable to parse provinces.bmp")?;
    assert_eq!(
        provinces_bmp.dib_header.bpp, 24,
        "provinces.bmp must be 24-bit RGB"
    );

    let width = provinces_bmp.dib_header.width as usize;
    let height = provinces_bmp.dib_header.height as usize;
    // The tiles do not record their size, and screenshots draw this one
    anyhow::ensure!(
        (width, height) == (5632, 2048),
        "provinces.bmp is {width}x{height}, but screenshots expect 5632x2048"
    );
    let split_width = width / 2;

    let mut west = vec![R16::new(0); split_width * height];
    let mut east = vec![R16::new(0); split_width * height];

    let mut last_key = u32::MAX;
    let mut last_idx = R16::new(0);

    let dst_rows = west
        .chunks_exact_mut(split_width)
        .zip(east.chunks_exact_mut(split_width))
        .rev();

    for (src_row, (west_dst, east_dst)) in provinces_bmp.data().zip(dst_rows) {
        let (west_src, east_src) = src_row.split_at(split_width * 3);
        for (src, dst) in [(west_src, west_dst), (east_src, east_dst)] {
            let (pixels, remainder) = src.as_chunks::<3>();
            debug_assert!(remainder.is_empty());

            for (&[b, g, r], dst_r16) in pixels.iter().zip(dst.iter_mut()) {
                let key = rgb_key(r, g, b);
                if key != last_key {
                    last_idx = *color_indices.get(&key).unwrap_or(&R16::new(0));
                    last_key = key;
                }

                *dst_r16 = last_idx;
            }
        }
    }

    let rows = WorldRows::new(0, &west, &east, HemisphereLength::new(split_width as u32));
    let bytes = WorldTiles::from_rows(rows).to_le_bytes();
    let mut file = BufWriter::new(std::fs::File::create(map_dir.join("provinces.tiles.zst"))?);
    let mut encoder = pdx_zstd::Encoder::new(&mut file, 7)?;
    encoder.write_all(&bytes)?;
    encoder.finish()?;
    file.flush()?;

    Ok(())
}

#[inline]
fn rgb_key(r: u8, g: u8, b: u8) -> u32 {
    (u32::from(r) << 16) | (u32::from(g) << 8) | u32::from(b)
}
