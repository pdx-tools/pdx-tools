//! Write the zip files that the app downloads for each version of a game

use anyhow::Result;
use pdx_map::{
    BUNDLE_WINDOW_LOG_MAX, TILES_ENTRY, WORLD_METADATA_ENTRY, World, WorldMetadata, WorldTiles,
};
use rawzip::CompressionMethod;
use std::io::Write;
use std::path::Path;

/// The app downloads these bundles for each game version, so compress hard: the
/// map tiles are a third smaller at 19 than at 7, for seconds more compile time.
const ZSTD_LEVEL: i32 = 19;

/// The entries of a `map.zip`, which [`pdx_map::MapBundle`] reads
pub(crate) fn map_entries(world: &World) -> [(&'static str, Vec<u8>); 2] {
    let metadata = WorldMetadata::new(world.max_location_index().value());
    [
        (WORLD_METADATA_ENTRY, bitcode::encode(&metadata)),
        (
            TILES_ENTRY,
            WorldTiles::from_rows(world.as_rows()).to_le_bytes(),
        ),
    ]
}

pub(crate) fn write_zip(path: &Path, entries: &[(&str, Vec<u8>)]) -> Result<()> {
    let writer = std::io::BufWriter::new(std::fs::File::create(path)?);
    let mut archive = rawzip::ZipArchiveWriter::new(writer);
    for (name, data) in entries {
        write_entry(&mut archive, name, data)?;
    }
    archive.finish()?;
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

    tracing::debug!(
        name: "bundle.write.complete",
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
