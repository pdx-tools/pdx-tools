#![no_main]

use libfuzzer_sys::fuzz_target;

// The API server runs this on every EU4 upload.
fuzz_target!(|data: &[u8]| {
    let _ = applib::parser::parse_save_data(data);
});
