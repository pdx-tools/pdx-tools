use tsify::Ts;
use wasm_bindgen::prelude::*;
use wasm_province_map::{ProvinceMapRenderer, ProvinceMapSurface};

/// The zoom level at which the borders between provinces become legible.
/// On the province texture, a Vic3 province is approximately as large as an
/// HOI4 province and much smaller than an EU5 location. Thus the zoom is near
/// the HOI4 zoom.
const PROVINCE_BORDER_ZOOM: f32 = 0.6;

/// Create the map renderer from the map bundle (map.zip)
#[wasm_bindgen]
pub fn create_vic3_map(
    surface: ProvinceMapSurface,
    map_bundle: &[u8],
) -> Result<ProvinceMapRenderer, JsError> {
    let bundle = vic3app::read_map_bundle(map_bundle)
        .map_err(|e| JsError::new(&format!("Failed to open map bundle: {e}")))?;
    ProvinceMapRenderer::new(
        surface,
        &bundle.tiles,
        bundle.location_capacity(),
        PROVINCE_BORDER_ZOOM,
    )
}

#[wasm_bindgen]
pub fn setup_vic3_map_wasm(level: Ts<wasm_pdx_core::log_level::LogLevel>) -> Result<(), JsError> {
    let level = level.to_rust()?;
    wasm_pdx_core::console_error_panic_hook::set_once();
    wasm_pdx_core::console_writer::init_with_level(level.into());
    Ok(())
}
