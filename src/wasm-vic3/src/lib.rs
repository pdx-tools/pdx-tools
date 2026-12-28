use vic3save::{FailedResolveStrategy, MeltOptions, Vic3File, Vic3Melt};
use wasm_bindgen::prelude::*;
use wasm_pdx_core::blob::BlobWriter;

mod atlas;

/// Write the save as plain text.
#[wasm_bindgen]
pub fn melt(data: &[u8]) -> Result<web_sys::Blob, JsError> {
    let mut out = BlobWriter::new();
    let file = Vic3File::from_slice(data)?;
    let options = MeltOptions::new().on_failed_resolve(FailedResolveStrategy::Ignore);
    (&file).melt(options, wasm_tokens::get_tokens(), &mut out)?;
    Ok(out.finish()?)
}
