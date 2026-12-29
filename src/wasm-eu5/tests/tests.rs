use eu5app::{GoodRef, Srgb};
use tsify::Tsify;
use wasm_bindgen_test::*;

#[wasm_bindgen_test]
fn good_ref_serializes() {
    let good = GoodRef {
        key: "wool".to_string(),
        name: "Wool".to_string(),
        color_hex: Srgb([0x8a, 0x99, 0x99]),
    };
    // A map, as opposed to an object, has the JSON {}.
    assert_eq!(
        js_sys::JSON::stringify(&good.into_js().unwrap()).unwrap(),
        r##"{"key":"wool","name":"Wool","colorHex":"#8a9999"}"##
    );
}
