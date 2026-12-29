//! The binary token table of a game's wasm module. A module that links this
//! crate exports `set_tokens`, so only the modules that read saves depend on it.

use pdx_tokens::FlatResolver;
use std::sync::OnceLock;
use wasm_bindgen::prelude::*;

static TOKENS: OnceLock<FlatResolver<'static>> = OnceLock::new();

/// Without tokens every lookup is unknown, and plaintext saves still parse.
pub fn get_tokens() -> &'static FlatResolver<'static> {
    static EMPTY: FlatResolver<'static> = FlatResolver::empty();
    TOKENS.get().unwrap_or(&EMPTY)
}

/// The first call wins, as open saves can hold on to the tokens.
#[wasm_bindgen]
pub fn set_tokens(data: Vec<u8>) {
    TOKENS.get_or_init(|| {
        let tokens = pdx_zstd::decode_all(&data).unwrap_or_default();
        FlatResolver::from_slice(tokens.leak())
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use jomini::binary::TokenResolver;

    fn token_file(name: &str) -> Vec<u8> {
        let mut data = vec![0, 0, 1, 0, name.len() as u8];
        data.extend_from_slice(name.as_bytes());
        pdx_zstd::encode_all(&data, 3).unwrap()
    }

    #[test]
    fn the_first_tokens_stay() {
        assert!(get_tokens().is_empty());
        set_tokens(token_file("date"));
        let held = get_tokens();
        set_tokens(token_file("name"));
        assert_eq!(held.resolve(0), Some("date"));
        assert_eq!(get_tokens().resolve(0), Some("date"));
    }
}
