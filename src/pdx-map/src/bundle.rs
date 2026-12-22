//! The file that games keep their map in: a zip of the world's tiles, and the
//! metadata that they are checked against.

use crate::{HemisphereSize, InvalidTiles, R16, SpatialIndex, WorldTiles};
use rawzip::{ZipArchive, ZipArchiveEntryWayfinder, ZipSliceArchive};
use std::io::Read;

/// Name of the bundle entry that holds the [`WorldTiles`], as
/// [`WorldTiles::to_le_bytes`] writes them
pub const TILES_ENTRY: &str = "locations.tiles";

/// Name of the bundle entry that holds the [`WorldMetadata`], in bitcode
pub const WORLD_METADATA_ENTRY: &str = "world_meta.bin";

/// The most history, as a power of two, that a bundle entry may ask its
/// decoder to keep. pdx-assets writes every entry with this window, and the
/// map decoder refuses a frame that asks for more rather than give it that
/// much memory.
pub const BUNDLE_WINDOW_LOG_MAX: u32 = 23;

#[derive(Debug, Clone, Copy, PartialEq, Eq, bitcode::Encode, bitcode::Decode)]
pub struct WorldMetadata {
    max_location_index: u16,
}

impl WorldMetadata {
    pub fn new(max_location_index: u16) -> Self {
        Self { max_location_index }
    }

    pub fn max_location(self) -> R16 {
        R16::new(self.max_location_index)
    }
}

#[derive(Debug, thiserror::Error)]
pub enum MapBundleError {
    #[error("Failed to access ZIP archive: {0}")]
    ZipAccess(#[from] rawzip::Error),

    #[error("Missing file in map bundle: {0}")]
    MissingFile(&'static str),

    #[error("Failed to decompress the map: {0}")]
    Decompression(#[from] pdx_zstd::Error),

    #[error("Failed to read {TILES_ENTRY}: {0}")]
    Io(#[source] std::io::Error),

    #[error("Failed to deserialize {WORLD_METADATA_ENTRY}: {0}")]
    Metadata(#[from] bitcode::Error),

    #[error("Invalid map: {0}")]
    InvalidTiles(#[from] InvalidTiles),

    #[error("Invalid map: {TILES_ENTRY} has an invalid size of {size} bytes")]
    TilesSize { size: u64 },

    #[error(
        "Invalid map: {WORLD_METADATA_ENTRY} gives {metadata} as the highest location, but the map's highest is {map}"
    )]
    LocationCount { metadata: u16, map: usize },
}

/// The map file of a game. The file does not say how large the world is, so
/// the game gives the size.
#[derive(Debug)]
pub struct MapBundle<R: AsRef<[u8]>> {
    zip: ZipSliceArchive<R>,
    hemisphere: HemisphereSize<u32>,
    tiles: (u64, ZipArchiveEntryWayfinder),
    world_meta: Option<(u64, ZipArchiveEntryWayfinder)>,
}

/// The map of a bundle: what the GPU draws, and what finds locations
#[derive(Debug)]
pub struct BundleMap {
    pub tiles: WorldTiles,
    pub index: SpatialIndex,
}

impl<R> MapBundle<R>
where
    R: AsRef<[u8]>,
{
    pub fn open(data: R, hemisphere: HemisphereSize<u32>) -> Result<Self, MapBundleError> {
        let zip = ZipArchive::from_slice(data)?;
        let mut tiles_entry = None;
        let mut world_meta_entry = None;

        for entry in zip.entries() {
            let entry = entry?;
            let found = Some((entry.uncompressed_size_hint(), entry.wayfinder()));
            let name = entry.file_path().as_bytes();
            if name == TILES_ENTRY.as_bytes() {
                tiles_entry = found;
            } else if name == WORLD_METADATA_ENTRY.as_bytes() {
                world_meta_entry = found;
            }
        }

        let tiles = tiles_entry.ok_or(MapBundleError::MissingFile(TILES_ENTRY))?;

        Ok(Self {
            zip,
            hemisphere,
            tiles,
            world_meta: world_meta_entry,
        })
    }

    /// Load the precomputed max location index, when present.
    fn load_max_location_index(&self) -> Result<Option<R16>, MapBundleError> {
        let Some((meta_bytes, wayfinder)) = self.world_meta else {
            return Ok(None);
        };

        let mut buf = vec![0; meta_bytes as usize];
        pdx_zstd::decode_to(self.zip.get_entry(wayfinder)?.data(), &mut buf)?;
        let metadata: WorldMetadata = bitcode::decode(&buf)?;
        Ok(Some(metadata.max_location()))
    }

    /// The map: its tiles, and the spatial index built from them. Building
    /// the index decodes every pixel, which checks the tiles, and the index
    /// is checked against the metadata when the bundle has one.
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.bundle.load", skip_all)
    )]
    pub fn load(&self) -> Result<BundleMap, MapBundleError> {
        let tiles = self.load_tiles()?;
        let index = tiles.build_spatial_index()?;
        if let Some(expected) = self.load_max_location_index()?
            && index.len() != usize::from(expected.value()) + 1
        {
            return Err(MapBundleError::LocationCount {
                metadata: expected.value(),
                map: index.len() - 1,
            });
        }
        Ok(BundleMap { tiles, index })
    }

    /// The tiles, with their table checked. The entry must hold exactly
    /// the words its size gives, and no more than the world can need.
    fn load_tiles(&self) -> Result<WorldTiles, MapBundleError> {
        let (size, wayfinder) = self.tiles;
        let largest = WorldTiles::max_words(self.hemisphere) * 4;
        if !size.is_multiple_of(4) || size > largest {
            return Err(MapBundleError::TilesSize { size });
        }

        let entry = self.zip.get_entry(wayfinder)?;
        let mut decoder =
            pdx_zstd::Decoder::with_window_log_max(entry.data(), BUNDLE_WINDOW_LOG_MAX)?;
        let mut words = vec![0u32; (size / 4) as usize];
        let io_error = |error: std::io::Error| match error.kind() {
            std::io::ErrorKind::UnexpectedEof => MapBundleError::TilesSize { size },
            _ => MapBundleError::Io(error),
        };
        decoder
            .read_exact(bytemuck::cast_slice_mut(&mut words))
            .map_err(io_error)?;
        let more = decoder.read(&mut [0u8; 1]).map_err(io_error)?;
        if more != 0 || !decoder.get_ref().is_empty() {
            return Err(MapBundleError::TilesSize { size });
        }
        for word in &mut words {
            *word = u32::from_le(*word);
        }

        Ok(WorldTiles::from_words(self.hemisphere, words)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{HemisphereLength, WorldRows};
    use rawzip::CompressionMethod;
    use std::io::{Cursor, Write};

    const HEMISPHERE: HemisphereSize<u32> = HemisphereSize::new(256, 256);

    #[test]
    fn rejects_a_zip_without_tiles() {
        let err = MapBundle::open(test_map_zip(&[], Some(7)), HEMISPHERE).unwrap_err();
        assert!(
            matches!(err, MapBundleError::MissingFile(TILES_ENTRY)),
            "{err:?}"
        );
    }

    #[test]
    fn reads_the_map() {
        let east_location = R16::new(0x0101);
        let words = uniform_tiles(0, east_location.value());
        let zip = test_map_zip(&[tiles_entry(&words)], Some(east_location.value()));
        let BundleMap { tiles, index } = MapBundle::open(zip, HEMISPHERE).unwrap().load().unwrap();

        assert_eq!(tiles.words(), words);
        assert_eq!(index.len(), usize::from(east_location.value()) + 1);
        assert_eq!(
            index.point_of(R16::new(0)),
            Some(crate::WorldPoint::new(127, 128))
        );
        assert_eq!(
            index.point_of(east_location),
            Some(crate::WorldPoint::new(383, 128))
        );
    }

    /// Tiles of 256 locations take the most space, and a world whose size is
    /// not a multiple of the tile has more tiles than its area gives.
    #[test]
    fn reads_the_largest_tiles() {
        let hemisphere = HemisphereSize::new(24, 17);
        let half = |x0: u16| -> Vec<R16> {
            (0..17)
                .flat_map(|y| (0..24).map(move |x| R16::new(y * 48 + x0 + x)))
                .collect()
        };
        let (west, east) = (half(0), half(24));
        let rows = WorldRows::new(0, &west, &east, HemisphereLength::new(24));
        let tiles = WorldTiles::from_rows(rows);
        let zip = test_map_zip(&[tiles_entry(tiles.words())], None);
        let map = MapBundle::open(zip, hemisphere).unwrap().load().unwrap();
        assert_eq!(map.tiles, tiles);
    }

    #[test]
    fn rejects_a_broken_map() {
        let words = uniform_tiles(0, 0);
        let (_, frame, size) = tiles_entry(&words);
        let mut bad_code = words.clone();
        bad_code[0] |= 7;

        let cases = [
            (
                "one word short",
                vec![tiles_entry(&words[..words.len() - 1])],
                None,
            ),
            (
                "shorter than its size",
                vec![(TILES_ENTRY, frame.clone(), size + 4)],
                None,
            ),
            (
                "longer than its size",
                vec![(TILES_ENTRY, frame.clone(), size - 4)],
                None,
            ),
            (
                "not whole words",
                vec![(TILES_ENTRY, frame.clone(), size - 1)],
                None,
            ),
            (
                "a second frame",
                vec![(
                    TILES_ENTRY,
                    [frame.clone(), rle_frame(0, 4, 21)].concat(),
                    size,
                )],
                None,
            ),
            ("a bad bit width", vec![tiles_entry(&bad_code)], None),
            (
                "window too large",
                vec![(TILES_ENTRY, rle_frame(0, size as usize, 27), size)],
                None,
            ),
            ("metadata disagrees", vec![tiles_entry(&words)], Some(7)),
        ];

        for (case, entries, max_location) in cases {
            let bundle = MapBundle::open(test_map_zip(&entries, max_location), HEMISPHERE).unwrap();
            assert!(bundle.load().is_err(), "{case}");
        }
    }

    /// The tiles of a world whose west is location `west` and whose east is
    /// location `east`, every tile one location
    fn uniform_tiles(west: u16, east: u16) -> Vec<u32> {
        let world = HEMISPHERE.world();
        let tiles_wide = world.width / 16;
        let count = tiles_wide * world.height / 16;
        let table = (0..count).map(|tile| (count + tile) << 3);
        let blocks = (0..count).map(|tile| {
            u32::from(if tile % tiles_wide < tiles_wide / 2 {
                west
            } else {
                east
            })
        });
        table.chain(blocks).collect()
    }

    fn zstd_frame(bytes: &[u8]) -> Vec<u8> {
        let mut frame = Vec::new();
        let mut encoder = pdx_zstd::Encoder::new(&mut frame, 1).unwrap();
        encoder.write_all(bytes).unwrap();
        encoder.finish().unwrap();
        frame
    }

    fn tiles_entry(words: &[u32]) -> (&'static str, Vec<u8>, u64) {
        let bytes: Vec<u8> = words.iter().flat_map(|word| word.to_le_bytes()).collect();
        (TILES_ENTRY, zstd_frame(&bytes), bytes.len() as u64)
    }

    /// A zstd frame of `len` bytes of `byte` in run-length blocks
    fn rle_frame(byte: u8, len: usize, window_log: u8) -> Vec<u8> {
        const BLOCK: usize = 128 << 10;
        let mut frame = vec![0x28, 0xb5, 0x2f, 0xfd, 0, (window_log - 10) << 3];
        let mut left = len;
        loop {
            let size = left.min(BLOCK);
            left -= size;
            let last = u32::from(left == 0);
            let header = (size as u32) << 3 | 1 << 1 | last;
            frame.extend_from_slice(&header.to_le_bytes()[..3]);
            frame.push(byte);
            if last == 1 {
                return frame;
            }
        }
    }

    /// A map bundle of zstd entries, each a name, a frame, and its
    /// uncompressed size
    fn test_map_zip(entries: &[(&str, Vec<u8>, u64)], max_location: Option<u16>) -> Vec<u8> {
        let output = Cursor::new(Vec::new());
        let mut archive = rawzip::ZipArchiveWriter::new(output);

        for (filename, frame, size) in entries {
            let (mut entry, _) = archive
                .new_file(filename)
                .compression_method(CompressionMethod::ZSTD)
                .start()
                .unwrap();
            entry.write_all(frame).unwrap();
            entry
                .finish(rawzip::DataDescriptorOutput::new(0, *size))
                .unwrap();
        }

        if let Some(max_location) = max_location {
            let metadata = bitcode::encode(&WorldMetadata::new(max_location));
            let (mut entry, _) = archive
                .new_file(WORLD_METADATA_ENTRY)
                .compression_method(CompressionMethod::ZSTD)
                .start()
                .unwrap();
            entry.write_all(&zstd_frame(&metadata)).unwrap();
            entry
                .finish(rawzip::DataDescriptorOutput::new(0, metadata.len() as u64))
                .unwrap();
        }
        archive.finish().unwrap().into_inner()
    }
}
