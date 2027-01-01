/// The entry of `game.zip` that holds the game data
pub const GAME_DATA_ENTRY: &str = "game_data.bin";

#[derive(Debug, thiserror::Error)]
pub enum GameDataError {
    #[error("Failed to access ZIP archive: {0}")]
    ZipAccess(#[from] rawzip::Error),

    #[error("Missing file in game bundle: {0}")]
    MissingFile(&'static str),

    #[error("Failed to decompress {1}: {0}")]
    Decompression(#[source] pdx_zstd::Error, &'static str),

    #[error("Failed to deserialize {1}: {0}")]
    Deserialization(#[source] bitcode::Error, &'static str),
}

/// Read an entry of a `game.zip`. All entries are in bitcode.
pub fn read_entry<T: bitcode::DecodeOwned>(
    zip: &[u8],
    name: &'static str,
) -> Result<T, GameDataError> {
    let zip = rawzip::ZipArchive::from_slice(zip)?;
    for entry in zip.entries() {
        let entry = entry?;
        if entry.file_path().as_bytes() == name.as_bytes() {
            let mut data = vec![0; entry.uncompressed_size_hint() as usize];
            pdx_zstd::decode_to(zip.get_entry(entry.wayfinder())?.data(), &mut data)
                .map_err(|e| GameDataError::Decompression(e, name))?;
            return bitcode::decode(&data).map_err(|e| GameDataError::Deserialization(e, name));
        }
    }
    Err(GameDataError::MissingFile(name))
}
