use js_sys::{Array, Uint8Array};
use rawzip::ReaderAt;
use std::{
    cell::Cell,
    io::{self, Write},
};
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::JsFuture;
use web_sys::{Blob, BlobPropertyBag, DomException, FileReaderSync};

/// The parser reads in small parts, and each read of a `Blob` has a high
/// cost. Thus, read the `Blob` in large windows.
const DEFAULT_WINDOW_LEN: usize = 8 * 1024 * 1024;

#[derive(Default)]
struct Window {
    start: u64,
    data: Vec<u8>,
}

enum Source {
    Streaming {
        blob: Blob,
        reader: FileReaderSync,
        window: Cell<Window>,
        window_len: usize,
    },
    Buffered(Uint8Array),
}

/// Reads a `Blob` (such as a `File`) at absolute offsets. The content is
/// never copied completely into wasm memory, which cannot shrink. Use it
/// only in a web worker.
pub struct BlobReader {
    size: u64,
    source: Source,
}

impl std::fmt::Debug for BlobReader {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BlobReader")
            .field("size", &self.size)
            .finish_non_exhaustive()
    }
}

impl BlobReader {
    /// Read the `Blob` in parts as the reads need them. Thus, the content
    /// is not in memory. Use this for large, uncompressed content.
    pub fn streaming(blob: Blob) -> io::Result<Self> {
        Self::streaming_with_window(blob, DEFAULT_WINDOW_LEN)
    }

    /// Like [`streaming`](Self::streaming), with windows of `window_len`
    /// bytes. Use a smaller window when only a small part of the `Blob` is
    /// read.
    pub fn streaming_with_window(blob: Blob, window_len: usize) -> io::Result<Self> {
        Ok(Self {
            size: blob.size() as u64,
            source: Source::Streaming {
                reader: FileReaderSync::new().map_err(read_error)?,
                blob,
                window: Cell::default(),
                window_len: window_len.max(1),
            },
        })
    }

    /// Read the complete `Blob` at once into memory that JS owns. One read
    /// is faster than many reads, so use this for compressed content.
    pub async fn buffered(blob: &Blob) -> io::Result<Self> {
        // An async read is faster than a `FileReaderSync` read.
        let data = JsFuture::from(blob.array_buffer())
            .await
            .map_err(read_error)?;
        let data = Uint8Array::new(&data);
        Ok(Self {
            size: u64::from(data.length()),
            source: Source::Buffered(data),
        })
    }

    pub fn size(&self) -> u64 {
        self.size
    }
}

/// Read the first `len` bytes of a `Blob`, or all of it when it is shorter.
pub fn read_blob_start(blob: &Blob, len: u64) -> io::Result<Vec<u8>> {
    let len = (blob.size() as u64).min(len);
    let reader = FileReaderSync::new().map_err(read_error)?;
    let mut buf = vec![0u8; len as usize];
    read_exact(&reader, blob, &mut buf, 0)?;
    Ok(buf)
}

fn read_exact(reader: &FileReaderSync, blob: &Blob, buf: &mut [u8], offset: u64) -> io::Result<()> {
    let end = offset + buf.len() as u64;
    let part = blob
        .slice_with_f64_and_f64(offset as f64, end as f64)
        .map_err(read_error)?;
    let data = reader.read_as_array_buffer(&part).map_err(read_error)?;
    let data = Uint8Array::new(&data);
    if data.length() as usize != buf.len() {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    data.copy_to(buf);
    Ok(())
}

impl ReaderAt for BlobReader {
    fn read_at(&self, buf: &mut [u8], offset: u64) -> io::Result<usize> {
        let available = self.size.saturating_sub(offset);
        let len = usize::try_from(available).map_or(buf.len(), |x| x.min(buf.len()));
        if len == 0 {
            return Ok(0);
        }

        let (blob, reader, window, window_len) = match &self.source {
            Source::Buffered(data) => {
                let end = offset + len as u64;
                data.subarray(offset as u32, end as u32)
                    .copy_to(&mut buf[..len]);
                return Ok(len);
            }
            Source::Streaming {
                blob,
                reader,
                window,
                window_len,
            } => (blob, reader, window, *window_len),
        };

        if len >= window_len {
            read_exact(reader, blob, &mut buf[..len], offset)?;
            return Ok(len);
        }

        // Take the window out of the cell, as reads do not nest.
        let mut current = window.take();
        let current_end = current.start + current.data.len() as u64;
        if !(current.start..current_end).contains(&offset) {
            let fill = usize::try_from(available).map_or(window_len, |x| x.min(window_len));
            current.data.resize(fill, 0);
            current.start = offset;
            if let Err(e) = read_exact(reader, blob, &mut current.data, offset) {
                current.data.clear();
                window.set(current);
                return Err(e);
            }
        }

        let skip = (offset - current.start) as usize;
        let n = len.min(current.data.len() - skip);
        buf[..n].copy_from_slice(&current.data[skip..skip + n]);
        window.set(current);
        Ok(n)
    }
}

/// The size of the parts that a [`BlobWriter`] hands to JS.
const WRITER_PART_LEN: usize = 8 * 1024 * 1024;

/// Writes bytes into a `Blob` a part at a time, such as a melted save, which
/// is several times larger than the save. Growing one buffer to the full size
/// next to the open save runs out of wasm memory, which aborts.
pub struct BlobWriter {
    parts: Array,
    buf: Vec<u8>,
}

impl BlobWriter {
    pub fn new() -> Self {
        Self {
            parts: Array::new(),
            buf: Vec::with_capacity(WRITER_PART_LEN),
        }
    }

    /// The written bytes as one `Blob` of type `application/octet-stream`.
    pub fn finish(mut self) -> io::Result<Blob> {
        self.push_part()?;
        let options = BlobPropertyBag::new();
        options.set_type("application/octet-stream");
        Blob::new_with_blob_sequence_and_options(&self.parts, &options).map_err(write_error)
    }

    fn push_part(&mut self) -> io::Result<()> {
        if self.buf.is_empty() {
            return Ok(());
        }

        // Each part becomes a blob right away so that its bytes are not held
        // twice when the parts are joined: a blob of blobs does not copy them.
        let part = Array::of1(&Uint8Array::from(self.buf.as_slice()));
        let part = Blob::new_with_u8_array_sequence(&part).map_err(write_error)?;
        self.parts.push(&part);
        self.buf.clear();
        Ok(())
    }
}

impl std::fmt::Debug for BlobWriter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BlobWriter")
            .field("parts", &self.parts.length())
            .finish_non_exhaustive()
    }
}

impl Default for BlobWriter {
    fn default() -> Self {
        Self::new()
    }
}

impl Write for BlobWriter {
    /// Takes at most what fills the current part, so the buffer never grows
    /// past a part, even when a text save is written in one call.
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if self.buf.len() == WRITER_PART_LEN {
            self.push_part()?;
        }
        let len = buf.len().min(WRITER_PART_LEN - self.buf.len());
        self.buf.extend_from_slice(&buf[..len]);
        Ok(len)
    }

    /// The parts are joined only in [`finish`](Self::finish), so a flush
    /// has nothing to hand over. Cutting a part here would leave many small
    /// parts for a writer that flushes often.
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn write_error(error: JsValue) -> io::Error {
    io::Error::other(format!("unable to create a blob: {error:?}"))
}

fn read_error(error: JsValue) -> io::Error {
    // A `File` is a snapshot. The browser stops reads after the file on
    // disk changes.
    match error.dyn_ref::<DomException>() {
        Some(e) if e.name() == "NotReadableError" => {
            io::Error::other("the save file changed on disk while it was read")
        }
        Some(e) => io::Error::other(format!("{}: {}", e.name(), e.message())),
        None => io::Error::other(format!("{error:?}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasm_bindgen_test::wasm_bindgen_test;

    #[wasm_bindgen_test]
    async fn writer_hands_over_bytes_larger_than_a_part_whole_and_in_order() {
        let mut expected = Vec::new();
        for line in 0.. {
            if expected.len() > WRITER_PART_LEN * 2 + WRITER_PART_LEN / 3 {
                break;
            }
            writeln!(expected, "line={line}").unwrap();
        }

        // Small writes cross the first part, as a binary save melts, then
        // the rest comes in one write, as a text save melts.
        let mut writer = BlobWriter::new();
        let (lines, rest) = expected.split_at(WRITER_PART_LEN + WRITER_PART_LEN / 8);
        for line in lines.split_inclusive(|&x| x == b'\n') {
            writer.write_all(line).unwrap();
        }
        writer.write_all(rest).unwrap();
        assert!(writer.buf.capacity() <= WRITER_PART_LEN);

        let blob = writer.finish().unwrap();
        let written = JsFuture::from(blob.array_buffer()).await.unwrap();
        let written = Uint8Array::new(&written).to_vec();
        assert!(
            written == expected,
            "{} bytes written, {} expected",
            written.len(),
            expected.len()
        );
    }
}
