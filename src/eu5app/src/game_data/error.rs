use std::io;

#[derive(Debug, thiserror::Error)]
pub enum GameDataError {
    #[cfg(feature = "game-install")]
    #[error("Failed to parse game script: {0}")]
    Jomini(#[from] jomini::text::syntax::de::Error),

    #[error("Unsupported compression method: {0:?}")]
    UnsupportedCompression(rawzip::CompressionMethod),

    #[error("Failed to decompress game data: {0}")]
    Decompression(#[from] pdx_zstd::Error),

    #[error("Failed to access ZIP archive: {0}")]
    ZipAccess(#[source] rawzip::Error),

    #[error("Failed to deserialize data: {0}")]
    Deserialization(#[from] bitcode::Error),

    #[error("Missing file in bundle: {0}")]
    MissingFile(String),

    #[error("'{name}' references unknown color '{color}'")]
    UnknownColor { name: String, color: String },

    #[error("Named color alias cycle: {}", .0.join(" -> "))]
    ColorAliasCycle(Vec<String>),

    #[error(transparent)]
    Map(#[from] pdx_map::MapBundleError),

    #[cfg(feature = "game-install")]
    #[error("Failed to decode locations.png: {0}")]
    LocationsImage(#[source] image::ImageError),

    #[cfg(feature = "game-install")]
    #[error("locations.png is {0:?}, not RGB8")]
    LocationsColor(image::ColorType),

    #[cfg(feature = "game-install")]
    #[error("Unexpected locations.png dimensions: {width}x{height}")]
    LocationsDimensions { width: u32, height: u32 },

    #[error("IO error: {1}: {0}")]
    Io(#[source] io::Error, String),
}
