//! Re-encode save files between the compression the game writes and the
//! smaller, faster compression that the browser uploads.
//!
//! [`Compression`] encodes a save for upload and [`download`] restores it
//! for download, in a form that the game loads:
//!
//! - A Deflate ZIP archive is remuxed to a Zstd ZIP archive and back.
//! - Any other data is encoded as a Zstd stream and decoded again.
//!
//! [`ArchiveCopy`] and [`copy_stream`] give the same forms of a save that
//! something else reads, in one pass.

use std::io::{Read, Write};

/// The Zstd level for the upload path, for zip entries and plain streams.
const ZSTD_LEVEL: i32 = 7;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Zip(#[from] rawzip::Error),
    #[error(transparent)]
    Zstd(#[from] pdx_zstd::Error),
    #[error("unsupported ZIP compression method {0}")]
    UnsupportedMethod(rawzip::CompressionMethod),
    #[error("the archive has no {0}")]
    MissingEntry(String),
}

/// Reports the fraction of `total` bytes that have been read, from 0 to 1.
///
/// A report is sent when at least one percent of `total` has been read since
/// the last report, and when the reader reaches the end.
struct ProgressReader<'a, R, F> {
    reader: R,
    progress: &'a mut F,
    current: u64,
    total: u64,
    reported: u64,
}

impl<'a, R, F> ProgressReader<'a, R, F>
where
    R: Read,
    F: FnMut(f64),
{
    fn new(reader: R, progress: &'a mut F, current: u64, total: u64) -> Self {
        Self {
            reader,
            progress,
            current,
            total,
            reported: current,
        }
    }

    fn report(&mut self) {
        self.reported = self.current;
        let fraction = if self.total == 0 {
            1.0
        } else {
            (self.current as f64) / (self.total as f64)
        };
        (self.progress)(fraction.min(1.0));
    }
}

impl<R, F> Read for ProgressReader<'_, R, F>
where
    R: Read,
    F: FnMut(f64),
{
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let read = self.reader.read(buf)?;
        self.current = self.current.saturating_add(read as u64);
        let done = read == 0 && !buf.is_empty();
        if done || self.current.saturating_sub(self.reported) >= self.total / 100 {
            self.report();
        }

        Ok(read)
    }
}

/// Writes what is read to `out` too.
struct TeeReader<R, W> {
    reader: R,
    out: W,
}

impl<R: Read, W: Write> Read for TeeReader<R, W> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let read = self.reader.read(buf)?;
        self.out.write_all(&buf[..read])?;
        Ok(read)
    }
}

/// Give `out` all that `reader` has, also what `read` leaves of it.
fn tee<T>(
    reader: impl Read,
    out: impl Write,
    read: impl FnOnce(&mut dyn Read) -> T,
) -> Result<T, Error> {
    let mut reader = TeeReader { reader, out };
    let value = read(&mut reader);
    std::io::copy(&mut reader, &mut std::io::sink())?;
    Ok(value)
}

/// Encode data as a Zstd stream while `read` reads it.
pub fn copy_stream<T>(
    reader: impl Read,
    level: i32,
    read: impl FnOnce(&mut dyn Read) -> T,
) -> Result<(T, Vec<u8>), Error> {
    let mut encoder = pdx_zstd::Encoder::new(Vec::new(), level)?;
    let value = tee(reader, &mut encoder, read)?;
    Ok((value, encoder.finish()?))
}

/// One file to remux from a source archive.
#[derive(Debug)]
struct SourceEntry {
    /// The entry name as the source archive stores it, so that the output
    /// archive stores the same bytes.
    name: Vec<u8>,
    wayfinder: rawzip::ZipArchiveEntryWayfinder,
    /// Deflate, as the game writes, Zstd, or none.
    method: rawzip::CompressionMethod,
}

/// What one pass over a central directory finds.
#[derive(Debug)]
struct Scan {
    /// The length of the bytes before the first zip entry. Saves put a
    /// plaintext header here, and the game expects it to survive a round
    /// trip.
    prelude_len: usize,
    entries: Vec<SourceEntry>,
    /// The sum of the uncompressed entry sizes, for progress reports.
    uncompressed_size: u64,
}

/// Finds a zip archive in the data, or gives the data back when there is
/// none.
fn locate_zip(data: Vec<u8>) -> Result<rawzip::ZipSliceArchive<Vec<u8>>, Vec<u8>> {
    let locator = rawzip::ZipLocator::new().max_search_space(1024);
    locator.locate_in_slice(data).map_err(|(data, _)| data)
}

/// Reads the central directory once and drops directory entries.
fn scan_entries(zip: &rawzip::ZipSliceArchive<Vec<u8>>) -> Result<Scan, Error> {
    let mut entries = Vec::new();
    let mut uncompressed_size = 0_u64;
    let mut first_entry = zip.directory_offset();
    let mut iter = zip.entries();
    while let Some(entry) = iter.next_entry()? {
        first_entry = first_entry.min(entry.local_header_offset());
        if entry.is_dir() {
            continue;
        }

        let method = entry.compression_method();
        if !matches!(
            method,
            rawzip::CompressionMethod::STORE
                | rawzip::CompressionMethod::DEFLATE
                | rawzip::CompressionMethod::ZSTD
        ) {
            return Err(Error::UnsupportedMethod(method));
        }

        uncompressed_size = uncompressed_size.saturating_add(entry.uncompressed_size_hint());
        entries.push(SourceEntry {
            name: entry.file_path().as_bytes().to_vec(),
            wayfinder: entry.wayfinder(),
            method,
        });
    }

    Ok(Scan {
        prelude_len: first_entry as usize,
        entries,
        uncompressed_size,
    })
}

/// Decode an entry with `read`, which fails at its end when the content is
/// not what the archive says.
fn read_entry<T>(
    zip: &rawzip::ZipSliceArchive<Vec<u8>>,
    SourceEntry {
        wayfinder, method, ..
    }: &SourceEntry,
    read: impl FnOnce(&mut dyn Read) -> Result<T, Error>,
) -> Result<T, Error> {
    let entry = zip.get_entry(*wayfinder)?;
    match *method {
        rawzip::CompressionMethod::ZSTD => {
            let reader = pdx_zstd::Decoder::from_slice(entry.data())?;
            read(&mut entry.verifying_reader(reader))
        }
        rawzip::CompressionMethod::STORE => read(&mut entry.verifying_reader(entry.data())),
        _ => {
            let reader = flate2::bufread::DeflateDecoder::new(entry.data());
            read(&mut entry.verifying_reader(reader))
        }
    }
}

/// Starts an output archive that keeps `prelude` before the first entry.
fn start_archive<W: Write>(
    prelude: &[u8],
    mut out: W,
) -> Result<rawzip::ZipArchiveWriter<W>, Error> {
    out.write_all(prelude)?;
    Ok(rawzip::ZipArchiveWriter::builder()
        .with_offset(prelude.len() as u64)
        .build(out))
}

/// Remuxes a ZIP archive with Zstd, each entry as something else reads it.
pub struct ArchiveCopy {
    zip: rawzip::ZipSliceArchive<Vec<u8>>,
    /// Those that are not copied yet.
    entries: Vec<SourceEntry>,
    out: rawzip::ZipArchiveWriter<Vec<u8>>,
    level: i32,
}

impl std::fmt::Debug for ArchiveCopy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ArchiveCopy").finish_non_exhaustive()
    }
}

impl ArchiveCopy {
    /// Fails when the data is no ZIP archive.
    pub fn new(data: Vec<u8>, level: i32) -> Result<Self, Error> {
        let locator = rawzip::ZipLocator::new().max_search_space(1024);
        let zip = locator.locate_in_slice(data).map_err(|(_, error)| error)?;
        let scan = scan_entries(&zip)?;
        Self::of(zip, scan, level)
    }

    fn of(zip: rawzip::ZipSliceArchive<Vec<u8>>, scan: Scan, level: i32) -> Result<Self, Error> {
        let out = Vec::with_capacity(zip.get_ref().len());
        let out = start_archive(&zip.get_ref()[..scan.prelude_len], out)?;
        Ok(Self {
            zip,
            entries: scan.entries,
            out,
            level,
        })
    }

    /// Copy an entry while `read` reads it.
    pub fn read<T>(
        &mut self,
        name: &str,
        read: impl FnOnce(&mut dyn Read) -> T,
    ) -> Result<T, Error> {
        let index = self.entries.iter().position(|x| x.name == name.as_bytes());
        let index = index.ok_or_else(|| Error::MissingEntry(name.to_string()))?;
        let entry = self.entries.remove(index);
        self.copy(entry, read)
    }

    fn copy<T>(
        &mut self,
        entry: SourceEntry,
        read: impl FnOnce(&mut dyn Read) -> T,
    ) -> Result<T, Error> {
        let (mut file, config) = self
            .out
            .new_file(rawzip::path::EntryPath::verbatim(entry.name.clone()))
            .compression_method(rawzip::CompressionMethod::ZSTD)
            .start()?;
        let mut writer = config.wrap(pdx_zstd::Encoder::new(&mut file, self.level)?);
        let value = read_entry(&self.zip, &entry, |reader| tee(reader, &mut writer, read))?;
        let (encoder, output) = writer.finish()?;
        encoder.finish()?;
        file.finish(output)?;
        Ok(value)
    }

    /// Copy the entries that were not read, and give the archive.
    pub fn finish(mut self) -> Result<Vec<u8>, Error> {
        for entry in std::mem::take(&mut self.entries) {
            self.copy(entry, |_| ())?;
        }
        Ok(self.out.finish()?)
    }
}

#[derive(Debug)]
enum Source {
    Zip {
        zip: rawzip::ZipSliceArchive<Vec<u8>>,
        scan: Scan,
    },
    Data(Vec<u8>),
}

/// The container that [`Compression::compress`] produces.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContentType {
    Zip,
    Zstd,
}

impl ContentType {
    pub fn mime(self) -> &'static str {
        match self {
            ContentType::Zip => "application/zip",
            ContentType::Zstd => "application/zstd",
        }
    }
}

/// Re-encodes a save into a smaller, faster format for upload.
///
/// - Remux ZIP archives with Zstd.
/// - Otherwise, return the data compressed as a Zstd stream.
///
/// The data can have the output form already, and is then encoded again.
/// [`download`] restores a form that the game loads.
#[derive(Debug)]
pub struct Compression {
    source: Source,
}

impl Compression {
    /// Inspects the data and decides how it will be compressed. Fails when
    /// the data is a zip archive with an unreadable central directory or a
    /// file entry with another compression than Deflate or Zstd.
    pub fn new(data: Vec<u8>) -> Result<Compression, Error> {
        let source = match locate_zip(data) {
            Ok(zip) => {
                let scan = scan_entries(&zip)?;
                Source::Zip { zip, scan }
            }
            Err(data) => Source::Data(data),
        };
        Ok(Compression { source })
    }

    pub fn content_type(&self) -> ContentType {
        match &self.source {
            Source::Zip { .. } => ContentType::Zip,
            Source::Data(_) => ContentType::Zstd,
        }
    }

    pub fn compress(self) -> Result<Vec<u8>, Error> {
        self.compress_with_progress(|_| {})
    }

    /// Compress the data. `progress` receives the fraction of the data that
    /// has been encoded, from 0 to 1. For a zip archive the fraction is over
    /// the uncompressed entry sizes, not the size of the archive.
    pub fn compress_with_progress(self, mut progress: impl FnMut(f64)) -> Result<Vec<u8>, Error> {
        match self.source {
            Source::Zip { zip, scan } => {
                let total = scan.uncompressed_size;
                let mut copy = ArchiveCopy::of(zip, scan, ZSTD_LEVEL)?;
                let mut current = 0;
                for entry in std::mem::take(&mut copy.entries) {
                    current += copy.copy(entry, |reader| {
                        let mut reader = ProgressReader::new(reader, &mut progress, current, total);
                        std::io::copy(&mut reader, &mut std::io::sink())
                    })??;
                }
                copy.finish()
            }
            Source::Data(data) => {
                let reader =
                    ProgressReader::new(data.as_slice(), &mut progress, 0, data.len() as u64);
                let ((), out) = if pdx_zstd::is_zstd_compressed(&data) {
                    copy_stream(pdx_zstd::Decoder::new(reader)?, ZSTD_LEVEL, |_| ())?
                } else {
                    copy_stream(reader, ZSTD_LEVEL, |_| ())?
                };
                Ok(out)
            }
        }
    }
}

/// Re-encodes a save for upload. See [`Compression`].
pub fn compress(data: Vec<u8>) -> Result<Vec<u8>, Error> {
    Compression::new(data)?.compress()
}

/// Re-encodes a save for upload. See [`Compression::compress_with_progress`].
pub fn compress_with_progress(data: Vec<u8>, progress: impl FnMut(f64)) -> Result<Vec<u8>, Error> {
    Compression::new(data)?.compress_with_progress(progress)
}

/// Remuxes a ZIP archive with Deflate and keeps the prelude.
fn remux_deflate(
    zip: &rawzip::ZipSliceArchive<Vec<u8>>,
    scan: Scan,
    progress: &mut impl FnMut(f64),
    out: impl Write,
) -> Result<(), Error> {
    let mut out_zip = start_archive(&zip.get_ref()[..scan.prelude_len], out)?;

    let mut current = 0;
    for entry in scan.entries {
        let (mut out_file, config) = out_zip
            .new_file(rawzip::path::EntryPath::verbatim(entry.name.clone()))
            .compression_method(rawzip::CompressionMethod::DEFLATE)
            .start()?;
        let writer =
            flate2::write::DeflateEncoder::new(&mut out_file, flate2::Compression::default());
        let mut writer = config.wrap(writer);
        current += read_entry(zip, &entry, |reader| {
            let mut reader =
                ProgressReader::new(reader, &mut *progress, current, scan.uncompressed_size);
            Ok(std::io::copy(&mut reader, &mut writer)?)
        })?;
        let (_, output) = writer.finish()?;
        out_file.finish(output)?;
    }

    out_zip.finish()?;
    Ok(())
}

/// Restore a save for download. See [`download_into`].
pub fn download(data: Vec<u8>) -> Result<Vec<u8>, Error> {
    let mut out = Vec::with_capacity(data.len() * 2);
    download_into(data, |_| {}, &mut out)?;
    Ok(out)
}

/// Restore the compression used before upload. Keep the save header and contents.
///
/// - Replace Zstd compression in ZIP entries with Deflate.
/// - Return a ZIP archive without Zstd unchanged.
/// - Decode Zstd streams.
/// - Return other data unchanged.
///
/// `progress` receives the fraction of the work that is done, from 0 to 1.
/// For a ZIP archive, the fraction uses the uncompressed entry sizes.
pub fn download_into(
    data: Vec<u8>,
    mut progress: impl FnMut(f64),
    mut out: impl Write,
) -> Result<(), Error> {
    if pdx_zstd::is_zstd_compressed(&data) {
        let reader = ProgressReader::new(data.as_slice(), &mut progress, 0, data.len() as u64);
        std::io::copy(&mut pdx_zstd::Decoder::new(reader)?, &mut out)?;
        return Ok(());
    }

    let data = match locate_zip(data) {
        Ok(zip) => {
            let scan = scan_entries(&zip)?;
            let is_zstd = |x: &SourceEntry| x.method == rawzip::CompressionMethod::ZSTD;
            if scan.entries.iter().any(is_zstd) {
                return remux_deflate(&zip, scan, &mut progress, out);
            }
            // The game reads it as is.
            zip.into_inner()
        }
        Err(data) => data,
    };
    out.write_all(&data)?;
    progress(1.0);
    Ok(())
}
