//! Browser bindings for [`pdx_save_codec`], and a gamestate decoder that
//! runs beside the parser.

use serde::{Serialize, Serializer};
use std::io::Read;
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;

/// Re-encodes the data into a smaller, faster format. See
/// [`pdx_save_codec::Compression`].
#[wasm_bindgen]
pub fn init_compression(data: Vec<u8>) -> Result<Compression, JsError> {
    Ok(Compression(pdx_save_codec::Compression::new(data)?))
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct Compression(pdx_save_codec::Compression);

#[wasm_bindgen]
impl Compression {
    pub fn content_type(&self) -> Result<Ts<ContentType>, JsError> {
        let content_type = match self.0.content_type() {
            pdx_save_codec::ContentType::Zip => ContentType::Zip,
            pdx_save_codec::ContentType::Zstd => ContentType::Zstd,
        };
        Ok(content_type.into_ts()?)
    }

    /// Compress the data. `f` is called with the progress from 0 to 1.
    pub fn compress_cb(self, f: Option<js_sys::Function>) -> Result<Vec<u8>, JsError> {
        Ok(self.0.compress_with_progress(progress_fn(f))?)
    }
}

/// The MIME type values that TypeScript receives.
#[derive(Tsify, Debug)]
pub enum ContentType {
    #[serde(rename = "application/zip")]
    Zip,
    #[serde(rename = "application/zstd")]
    Zstd,
}

impl Serialize for ContentType {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        let content_type = match self {
            Self::Zip => pdx_save_codec::ContentType::Zip,
            Self::Zstd => pdx_save_codec::ContentType::Zstd,
        };
        serializer.serialize_str(content_type.mime())
    }
}

/// Restore the compression used before upload.
/// `f` is called with the progress from 0 to 1. See
/// [`pdx_save_codec::download`].
#[wasm_bindgen]
pub fn download_save(data: Vec<u8>, f: Option<js_sys::Function>) -> Result<Vec<u8>, JsError> {
    Ok(pdx_save_codec::download_with_progress(
        data,
        progress_fn(f),
    )?)
}

/// Tell if the file holds a whole save. See [`pdx_save_codec::check`].
#[wasm_bindgen]
pub fn check_save(data: &[u8]) -> Result<Ts<SaveIntegrity>, JsError> {
    let integrity = match pdx_save_codec::check(data) {
        pdx_save_codec::Integrity::Complete => SaveIntegrity::Complete,
        pdx_save_codec::Integrity::Incomplete => SaveIntegrity::Incomplete,
        pdx_save_codec::Integrity::Unsupported => SaveIntegrity::Unsupported,
    };
    Ok(integrity.into_ts()?)
}

#[derive(Serialize, Tsify, Debug)]
#[serde(rename_all = "camelCase")]
pub enum SaveIntegrity {
    Complete,
    Incomplete,
    Unsupported,
}

/// Turn an optional JavaScript callback into a progress function.
fn progress_fn(f: Option<js_sys::Function>) -> impl FnMut(f64) {
    move |progress| {
        if let Some(cb) = &f {
            let _ = cb.call1(&JsValue::null(), &JsValue::from_f64(progress));
        }
    }
}

/// Decompresses the gamestate of a save with an envelope, such as an EU5
/// save. Another worker parses the gamestate while this one decompresses,
/// which overlaps the two.
#[wasm_bindgen]
pub struct GamestateDecoder {
    gamestate: Box<dyn Read>,
    buf: Vec<u8>,
}

impl std::fmt::Debug for GamestateDecoder {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GamestateDecoder").finish_non_exhaustive()
    }
}

#[wasm_bindgen]
impl GamestateDecoder {
    /// Open the `gamestate` entry of a ZIP save.
    pub fn open(save: web_sys::Blob) -> Result<GamestateDecoder, JsError> {
        // Read in windows, so the save is not held in memory.
        let reader = wasm_pdx_core::blob::BlobReader::streaming(save)?;
        let size = reader.size();
        let (compression, body) = gamestate_entry(&reader, size)?;

        // The decoder owns the reader of the entry's compressed bytes, as
        // jomini's gamestate reader borrows the archive. The decoders are
        // the ones jomini uses.
        let body = rawzip::RangeReader::new(reader, body);
        let gamestate: Box<dyn Read> = match compression {
            rawzip::CompressionMethod::DEFLATE => Box::new(flate2::read::DeflateDecoder::new(body)),
            rawzip::CompressionMethod::ZSTD => Box::new(pdx_zstd::Decoder::new(body)?),
            method => {
                return Err(JsError::new(&format!(
                    "Unsupported gamestate compression: {method:?}"
                )));
            }
        };
        Ok(GamestateDecoder {
            gamestate,
            buf: Vec::new(),
        })
    }

    /// Fill `out` with the next decompressed bytes and return the count,
    /// which is less than its length only at the end, and 0 after it.
    pub fn read(&mut self, out: &js_sys::Uint8Array) -> Result<u32, JsError> {
        // Decompress in wasm memory, then copy once into `out`, which may be
        // shared memory such as a slot of the ring.
        self.buf.clear();
        let len = u64::from(out.length());
        (&mut self.gamestate).take(len).read_to_end(&mut self.buf)?;
        let n = self.buf.len() as u32;
        out.subarray(0, n).copy_from(&self.buf);
        Ok(n)
    }
}

/// The compression method of the `gamestate` entry and the range of its
/// compressed bytes, found the way jomini finds them.
fn gamestate_entry(
    reader: &wasm_pdx_core::blob::BlobReader,
    size: u64,
) -> Result<(rawzip::CompressionMethod, std::ops::Range<u64>), JsError> {
    let mut buf = vec![0u8; rawzip::RECOMMENDED_BUFFER_SIZE];
    let archive = rawzip::ZipArchive::with_max_search_space(64 * 1024)
        .locate_in_reader(reader, &mut buf, size)
        .map_err(|(_, e)| e)?;
    let mut entries = archive.entries(&mut buf);
    while let Some(entry) = entries.next_entry()? {
        if entry.file_path().as_ref() == b"gamestate" {
            let (compression, wayfinder) = (entry.compression_method(), entry.wayfinder());
            let (start, end) = archive.get_entry(wayfinder)?.compressed_data_range();
            return Ok((compression, start..end));
        }
    }
    Err(JsError::new("Save has no gamestate entry"))
}
