use tsify::Ts;
use wasm_bindgen::prelude::*;
use wasm_province_map::{ProvinceMapRenderer, ProvinceMapSurface};

/// The zoom level at which the borders between provinces become legible.
/// The HOI4 map has a third of the width of the EU5 map. Thus its provinces
/// are large enough to show borders at a lower zoom than EU5 locations.
const PROVINCE_BORDER_ZOOM: f32 = 0.5;

/// Create the map renderer from the map bundle (map.zip)
#[wasm_bindgen]
pub fn create_hoi4_map(
    surface: ProvinceMapSurface,
    map_bundle: &[u8],
) -> Result<ProvinceMapRenderer, JsError> {
    let bundle = hoi4app::read_map_bundle(map_bundle)
        .map_err(|e| JsError::new(&format!("Failed to open map bundle: {e}")))?;
    ProvinceMapRenderer::new(
        surface,
        &bundle.tiles,
        bundle.location_capacity(),
        PROVINCE_BORDER_ZOOM,
    )
}

#[wasm_bindgen]
pub fn setup_hoi4_map_wasm(level: Ts<wasm_pdx_core::log_level::LogLevel>) -> Result<(), JsError> {
    let level = level.to_rust()?;
    wasm_pdx_core::console_error_panic_hook::set_once();
    wasm_pdx_core::console_writer::init_with_level(level.into());
    Ok(())
}
