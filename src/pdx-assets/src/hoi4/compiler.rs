use crate::app_bundle::{map_entries, write_zip};
use crate::asset_compilers::{CompileMode, GameFiles, load_images};
use crate::images::{MontageRequest, MontageSizing, OutputFormat, WebpQuality};
use crate::{FileProvider, ImageProcessor};
use anyhow::Result;
use hoi4app::FLAGS_PER_ATLAS;
use image::imageops::FilterType;
use pdx_game_data::GAME_DATA_ENTRY;
use rayon::prelude::*;
use std::path::Path;

const FLAG_SIZE: (u32, u32) = (82, 52);

/// Compile an installation into:
///
/// - `game.zip`: what the save worker needs from the game files
/// - `map.zip`: the location tiles, for the map worker
/// - `flags/flags-NN.webp`: atlases of the flags, in the order of the game data
pub fn compile_game_bundle<P, I>(
    fs: &P,
    imaging: &I,
    out_dir: &Path,
    mode: CompileMode,
) -> Result<()>
where
    P: FileProvider + ?Sized,
    I: ImageProcessor,
{
    let compiled = hoi4app::game_install::compile(&GameFiles(fs))?;
    let flags = hoi4app::game_install::flag_files(&compiled.data);
    // The game data refers to a flag by its place, which another version
    // changes. So each version has its flags, also in a minimal compilation.
    let mode = match mode {
        CompileMode::Trace => CompileMode::Trace,
        CompileMode::Minimal | CompileMode::Full => CompileMode::Full,
    };
    let Some(mut flags) = load_images(fs, flags, mode)? else {
        return Ok(());
    };

    std::fs::create_dir_all(out_dir)?;
    let topology = compiled.world.build_topology_index();
    write_zip(
        &out_dir.join("game.zip"),
        &[
            (GAME_DATA_ENTRY, bitcode::encode(&compiled.data)),
            (hoi4app::TOPOLOGY_ENTRY, bitcode::encode(&topology)),
        ],
    )?;
    write_zip(&out_dir.join("map.zip"), &map_entries(&compiled.world))?;

    for (_, flag) in &mut flags {
        // One flag of the game is higher than the others
        if flag.dimensions() != FLAG_SIZE {
            let (width, height) = FLAG_SIZE;
            *flag = image::imageops::resize(flag, width, height, FilterType::Lanczos3);
        }
    }
    let flags_dir = out_dir.join("flags");
    std::fs::create_dir_all(&flags_dir)?;
    flags
        .par_chunks(FLAGS_PER_ATLAS)
        .enumerate()
        .try_for_each(|(index, images)| {
            imaging.montage(MontageRequest {
                images: images.to_vec(),
                output_path: flags_dir.join(format!("flags-{index:02}.webp")),
                format: OutputFormat::Webp {
                    quality: WebpQuality::Quality(90),
                },
                sizing: MontageSizing::Native,
                background: None,
                additional_args: vec![],
            })
        })
}
