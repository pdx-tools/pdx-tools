use eu4save::{
    Encoding, Eu4File,
    file::{Eu4FileEntryName, Eu4Modeller, Eu4SliceFileKind},
    models::{Eu4Save, GameState, Meta},
};
use jomini::binary::TokenResolver;
use pdx_tokens::FlatResolver;
use serde::de::DeserializeOwned;
use wasm_bindgen::prelude::*;

/// The path and error of the field that keeps a save from parsing, or nothing
/// when the save fails for another reason, such as a file that is not a save.
///
/// Tracking the path would add 1.4 MB (40%) to `wasm-eu4`, so the web workers
/// load this module only after the parser of `wasm-eu4` fails.
#[wasm_bindgen]
pub fn failed_field(save: &[u8], tokens: &[u8]) -> Option<String> {
    let tokens = pdx_zstd::decode_all(tokens).ok()?;
    let resolver = &FlatResolver::from_slice(&tokens);
    if pdx_zstd::is_zstd_compressed(save) {
        let reader = pdx_zstd::Decoder::from_slice(save).ok()?;
        return track::<Eu4Save>(Eu4Modeller::from_reader(reader, resolver));
    }

    let mut file = Eu4File::from_slice(save).ok()?;
    if file.encoding().is_binary() && resolver.is_empty() {
        return None;
    }

    match file.kind_mut() {
        Eu4SliceFileKind::Text(x) => track::<Eu4Save>(
            Eu4Modeller::from_reader(x.get_ref(), resolver).with_encoding(Encoding::Text),
        ),
        Eu4SliceFileKind::Binary(x) => track::<Eu4Save>(x.deserializer(resolver)),
        Eu4SliceFileKind::Zip(zip) => {
            let meta = zip.get(Eu4FileEntryName::Meta).ok()?;
            let gamestate = zip.get(Eu4FileEntryName::Gamestate).ok()?;
            track::<Meta>(Eu4Modeller::from_reader(meta, resolver))
                .or_else(|| track::<GameState>(Eu4Modeller::from_reader(gamestate, resolver)))
        }
    }
}

fn track<T: DeserializeOwned>(mut modeller: Eu4Modeller<&FlatResolver>) -> Option<String> {
    let mut track = serde_path_to_error::Track::new();
    let deserializer = serde_path_to_error::Deserializer::new(&mut modeller, &mut track);
    // Erased, both encodings share one copy of the model, and the message keeps
    // the byte offset that eu4save drops from the errors of its deserializer.
    let mut deserializer = <dyn erased_serde::Deserializer>::erase(deserializer);
    let error = erased_serde::deserialize::<T>(&mut deserializer).err()?;
    drop(deserializer);
    Some(format!(
        "eu4 deserialization error: {}: {error}",
        track.path()
    ))
}
