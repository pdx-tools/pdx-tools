use campaign_analysis::wasm_store;
use eu4app::analysis::{
    Eu4Analysis, Eu4Answer, Eu4Detail, Eu4Query,
    save_tree::{HistorySignature, SaveTree},
};
use eu4game::shared::Eu4Parser;
use eu4save::query::Query;
use js_sys::Uint8Array;
use tsify::Ts;
use wasm_bindgen::prelude::*;

/// Parse a complete save and return its campaign analysis snapshot. The
/// parsed save is released before the function returns.
#[wasm_bindgen]
pub fn parse_analysis(data: Vec<u8>) -> Result<Ts<AnalysisSnapshot>, JsError> {
    let tokens = crate::tokens::get_tokens();
    let mut parser = Eu4Parser::new();
    parser.with_hash(true);
    let out = parser
        .parse_with(&data, tokens)
        .or_else(|_| parser.with_debug(true).parse_with(&data, tokens))
        .map_err(|error| JsError::new(&error.to_string()))?;
    drop(data);
    let content_hash = out
        .hash
        .ok_or_else(|| JsError::new("The save parser gave no content hash"))?;
    let observation = eu4app::analysis::extract(&Query::from_save(out.save), content_hash)
        .map_err(campaign_analysis::wasm::error)?;
    AnalysisSnapshot::observation(&observation)
}

/// The tree of the saves of one playthrough, from the `history` of each
/// snapshot descriptor. Give the saves in the order they were written, which
/// decides between saves of one in-game date. It needs no tokens.
#[wasm_bindgen]
pub fn save_tree(
    #[wasm_bindgen(unchecked_param_type = "HistorySignature[]")] signatures: Vec<Uint8Array>,
) -> Result<Ts<SaveTree>, JsError> {
    let signatures: Vec<_> = signatures
        .iter()
        .map(|data| HistorySignature(data.to_vec()))
        .collect();
    campaign_analysis::wasm::ts(eu4app::analysis::save_tree::save_tree(&signatures))
}

wasm_store! {
    /// The snapshots of one campaign in the analysis worker.
    pub struct Eu4AnalysisStore(Eu4Analysis) {
        game: "eu4",
        detail: Eu4Detail,
        query: Eu4Query,
        answer: Eu4Answer,
    }
}
