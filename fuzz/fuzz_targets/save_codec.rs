#![no_main]

use libfuzzer_sys::fuzz_target;
use pdx_save_codec::{Compression, ContentType};
use std::io::Read;

/// The file entries of a zip archive as (name, uncompressed data).
fn zip_files(data: Vec<u8>) -> Vec<(Vec<u8>, Vec<u8>)> {
    // Locate the archive the way the codec does.
    let zip = rawzip::ZipLocator::new()
        .max_search_space(1024)
        .locate_in_slice(data)
        .map_err(|(_, e)| e)
        .expect("a zip archive");
    let mut files = Vec::new();
    let mut entries = zip.entries();
    while let Some(entry) = entries.next_entry().expect("an entry") {
        if entry.is_dir() {
            continue;
        }
        let name = entry.file_path().as_bytes().to_vec();
        let method = entry.compression_method();
        let wayfinder = entry.wayfinder();
        let entry = zip.get_entry(wayfinder).expect("entry data");
        let mut out = Vec::new();
        match method {
            rawzip::CompressionMethod::DEFLATE => {
                flate2::bufread::DeflateDecoder::new(entry.data())
                    .read_to_end(&mut out)
                    .expect("deflate data");
            }
            rawzip::CompressionMethod::ZSTD => {
                pdx_zstd::Decoder::new(entry.data())
                    .expect("zstd data")
                    .read_to_end(&mut out)
                    .expect("zstd data");
            }
            method => panic!("unexpected compression method {method:?}"),
        }
        files.push((name, out));
    }
    files
}

fuzz_target!(|data: &[u8]| {
    // Downloads restore what was uploaded. A plain stream that is already
    // zstd is ambiguous, so the round trip is only checked for other data.
    let _ = pdx_save_codec::download(data.to_vec());

    let Ok(compression) = Compression::new(data.to_vec()) else {
        return;
    };
    let content_type = compression.content_type();
    let Ok(uploaded) = compression.compress() else {
        return;
    };

    if pdx_zstd::is_zstd_compressed(data) {
        return;
    }

    let downloaded = pdx_save_codec::download(uploaded.clone()).expect("download an upload");
    match content_type {
        ContentType::Zstd => assert_eq!(downloaded, data),
        ContentType::Zip => {
            let original = zip_files(data.to_vec());
            assert_eq!(zip_files(uploaded), original);
            assert_eq!(zip_files(downloaded), original);
        }
    }
});
