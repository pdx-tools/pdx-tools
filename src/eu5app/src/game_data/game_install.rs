mod parsing;
mod raw;

pub use raw::{
    Eu5GameFileSourceExt, GameFileSource, PalettedTextures, RawGameData, ZipArchiveData,
};

use crate::game_data::{GameData, GameDataError, Localization};

/// Read the game data and localization of a source bundle, a zip of raw game
/// files.
#[tracing::instrument(name = "eu5.source_bundle.open", skip_all, fields(path = %path.as_ref().display()))]
pub fn open_source_bundle(
    path: impl AsRef<std::path::Path>,
) -> Result<(GameData, Localization), GameDataError> {
    let path = path.as_ref();
    let file = std::fs::File::open(path)
        .map_err(|e| GameDataError::Io(e, format!("{}", path.display())))?;
    let mut buffer = vec![0u8; rawzip::RECOMMENDED_BUFFER_SIZE];
    let zip = rawzip::ZipArchive::from_file(file, &mut buffer).map_err(GameDataError::ZipAccess)?;
    let zip = ZipArchiveData::open(zip, buffer);

    let (raw_game_data, texture_builder) = RawGameData::from_source(&zip)?;
    Ok(raw_game_data.materialize(&texture_builder.build()?))
}
