#![no_main]

use libfuzzer_sys::fuzz_target;
use pdx_tokens::Eu5FlatTokens;
use std::{io::Cursor, sync::LazyLock};

static TOKENS: LazyLock<Eu5FlatTokens> = LazyLock::new(Eu5FlatTokens::new);

fuzz_target!(|data: &[u8]| {
    // The browser reads the metadata of a save before an upload.
    let _ = eu5app::read_metadata_at(Cursor::new(data), data.len() as u64, &*TOKENS);

    // The API server parses each upload for its metadata, players, and hash.
    let _ = eu5app::upload_metadata(data, &*TOKENS);
});
