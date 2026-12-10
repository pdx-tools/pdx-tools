use crate::{GameData, WorldMetadata};
use pdx_map::{HemisphereSize, WorldTiles};
use rawzip::{ZipArchive, ZipArchiveEntryWayfinder, ZipSliceArchive};

/// Names of the entries in the compiled bundles
pub mod entries {
    pub const GAME_DATA: &str = "game_data.bin";
    pub const WORLD_META: &str = "world_meta.bin";
    /// The location tiles, as [`pdx_map::WorldTiles::to_le_bytes`] writes them
    pub const TILES: &str = "locations.tiles";
}

#[derive(Debug, thiserror::Error)]
pub enum BundleError {
    #[error("unable to read bundle: {0}")]
    Zip(#[from] rawzip::Error),

    #[error("bundle entry is missing: {0}")]
    MissingEntry(&'static str),

    #[error("unable to decompress bundle entry: {0}")]
    Decompress(#[from] pdx_zstd::Error),

    #[error("unable to decode bundle entry: {0}")]
    Decode(#[from] postcard::Error),

    #[error("map tiles do not match the world metadata: {0}")]
    InvalidTiles(String),
}

type Entry = (u64, ZipArchiveEntryWayfinder);

fn find_entries<R: AsRef<[u8]>, const N: usize>(
    zip: &ZipSliceArchive<R>,
    names: [&'static str; N],
) -> Result<[Entry; N], BundleError> {
    let mut found: [Option<Entry>; N] = [None; N];
    for entry in zip.entries() {
        let entry = entry?;
        let path = entry.file_path();
        if let Some(idx) = names.iter().position(|x| x.as_bytes() == path.as_bytes()) {
            found[idx] = Some((entry.uncompressed_size_hint(), entry.wayfinder()));
        }
    }

    if let Some(idx) = found.iter().position(|x| x.is_none()) {
        return Err(BundleError::MissingEntry(names[idx]));
    }
    Ok(found.map(|x| x.expect("all entries are found")))
}

fn read_entry<R: AsRef<[u8]>>(
    zip: &ZipSliceArchive<R>,
    (size, wayfinder): Entry,
) -> Result<Vec<u8>, BundleError> {
    let entry = zip.get_entry(wayfinder)?;
    let mut out = vec![0u8; size as usize];
    pdx_zstd::decode_to(entry.data(), &mut out)?;
    Ok(out)
}

/// Read the game data from the game bundle (game.zip)
pub fn read_game_bundle(data: &[u8]) -> Result<GameData, BundleError> {
    let zip = ZipArchive::from_slice(data)?;
    let [game] = find_entries(&zip, [entries::GAME_DATA])?;
    let bytes = read_entry(&zip, game)?;
    Ok(postcard::from_bytes(&bytes)?)
}

/// The map of the map bundle: its size and the location of every pixel
#[derive(Debug)]
pub struct MapBundle {
    pub meta: WorldMetadata,
    pub tiles: WorldTiles,
}

impl MapBundle {
    /// The number of locations that the location arrays of the map hold
    pub fn location_capacity(&self) -> usize {
        usize::from(self.meta.max_location_index) + 1
    }
}

/// Read the location tiles from the map bundle (map.zip)
pub fn read_map_bundle(data: &[u8]) -> Result<MapBundle, BundleError> {
    let zip = ZipArchive::from_slice(data)?;
    let [meta, tiles] = find_entries(&zip, [entries::WORLD_META, entries::TILES])?;
    let meta: WorldMetadata = postcard::from_bytes(&read_entry(&zip, meta)?)?;
    let hemisphere = HemisphereSize::new(meta.width / 2, meta.height);

    // A table entry and 128 words of 16-bit pixels per tile at most
    let (size, wayfinder) = tiles;
    let tile_count = u64::from(hemisphere.world().area().div_ceil(16 * 16));
    let largest = tile_count * (1 + 128) * 4;
    if !size.is_multiple_of(4) || size > largest {
        return Err(BundleError::InvalidTiles(format!(
            "{} is {size} bytes, which is not whole words or exceeds {largest}",
            entries::TILES
        )));
    }

    let entry = zip.get_entry(wayfinder)?;
    let mut words = vec![0u32; (size / 4) as usize];
    pdx_zstd::decode_to(entry.data(), bytemuck::cast_slice_mut(&mut words))?;
    for word in &mut words {
        *word = u32::from_le(*word);
    }

    let tiles = WorldTiles::from_words(hemisphere, words)
        .map_err(|e| BundleError::InvalidTiles(e.to_string()))?;
    Ok(MapBundle { meta, tiles })
}

#[cfg(test)]
mod tests {
    use super::*;
    use pdx_map::{Hemisphere, R16, World, WorldLength};
    use std::io::Write;

    fn write_entry<W: Write>(archive: &mut rawzip::ZipArchiveWriter<W>, name: &str, data: &[u8]) {
        let (mut entry, config) = archive
            .new_file(name)
            .compression_method(rawzip::CompressionMethod::ZSTD)
            .start()
            .unwrap();
        let encoder = pdx_zstd::Encoder::new(&mut entry, 3).unwrap();
        let mut writer = config.wrap(encoder);
        writer.write_all(data).unwrap();
        let (encoder, out) = writer.finish().unwrap();
        encoder.finish().unwrap();
        entry.finish(out).unwrap();
    }

    #[test]
    fn map_bundle_round_trips_the_tiles() {
        let width = WorldLength::new(64).hemisphere();
        let west: Vec<R16> = (0..32 * 20)
            .map(|i| R16::new((i % 32 / 8) as u16))
            .collect();
        let east: Vec<R16> = (0..32 * 20)
            .map(|i| R16::new(4 + (i / 32 / 10) as u16))
            .collect();
        let world =
            World::builder(Hemisphere::new(west, width), Hemisphere::new(east, width)).build();
        let tiles = WorldTiles::from_rows(world.as_rows());
        let meta = WorldMetadata {
            width: 64,
            height: 20,
            max_location_index: world.max_location_index().value(),
        };

        let mut zip = Vec::new();
        let mut archive = rawzip::ZipArchiveWriter::new(&mut zip);
        write_entry(
            &mut archive,
            entries::WORLD_META,
            &postcard::to_allocvec(&meta).unwrap(),
        );
        write_entry(&mut archive, entries::TILES, &tiles.to_le_bytes());
        archive.finish().unwrap();

        let bundle = read_map_bundle(&zip).unwrap();
        assert_eq!(bundle.meta, meta);
        assert_eq!(bundle.tiles, tiles);
        assert_eq!(bundle.location_capacity(), 6);
        assert_eq!(bundle.tiles.build_spatial_index().unwrap().len(), 6);
    }
}
