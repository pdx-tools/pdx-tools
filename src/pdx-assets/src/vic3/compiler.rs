use crate::FileProvider;
use crate::app_bundle::{map_entries, write_zip};
use crate::asset_compilers::{CompileMode, GameFiles};
use anyhow::Result;
use pdx_game_data::GAME_DATA_ENTRY;
use std::path::Path;

/// Compile an installation into two files:
///
/// - `game.zip`: what the save worker needs from the game files
/// - `map.zip`: the location tiles, for the map worker
pub fn compile_game_bundle<P: FileProvider + ?Sized>(
    fs: &P,
    out_dir: &Path,
    mode: CompileMode,
) -> Result<()> {
    let compiled = vic3app::game_install::compile(&GameFiles(fs))?;
    if mode == CompileMode::Trace {
        return Ok(());
    }

    std::fs::create_dir_all(out_dir)?;
    let game_data = bitcode::encode(&compiled.data);
    let topology = bitcode::encode(&compiled.world.build_topology_index());
    write_zip(
        &out_dir.join("game.zip"),
        &[
            (GAME_DATA_ENTRY, game_data),
            (vic3app::TOPOLOGY_ENTRY, topology),
        ],
    )?;
    write_zip(&out_dir.join("map.zip"), &map_entries(&compiled.world))
}
