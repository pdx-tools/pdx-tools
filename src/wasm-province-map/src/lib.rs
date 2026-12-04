//! The interactive map of the games whose map shows the provinces of a save
//! by owner (HOI4, Vic3). Each game's map module reads its own map bundle
//! and gives the tiles to [`ProvinceMapRenderer::new`]. The types here are
//! exported to JS by each of those modules.

use pdx_map::{
    CanvasDimensions, Clock, GpuLocationIdx, GpuSurfaceContext, InteractionController, KeyboardKey,
    LocationArrays, LogicalPoint, LogicalSize, MouseButton, PhysicalSize, R16, SpatialIndex,
    SurfaceMapRenderer, ViewportBounds, WorldPoint, WorldTiles, default_clock,
};
use std::time::Duration;
use tsify::Ts;
use wasm_bindgen::prelude::*;
use web_sys::OffscreenCanvas;

pub use wasm_pdx_map::{CanvasDisplay, WasmQueuedWorkFuture, get_surface_target};

/// The GPU device of a canvas, before the map is loaded
#[wasm_bindgen]
pub struct ProvinceMapSurface {
    context: GpuSurfaceContext,
    display: CanvasDisplay,
}

impl std::fmt::Debug for ProvinceMapSurface {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProvinceMapSurface").finish()
    }
}

#[wasm_bindgen]
impl ProvinceMapSurface {
    /// Get a GPU device for the canvas. Fails when the browser has no
    /// WebGPU support or no suitable adapter.
    #[wasm_bindgen]
    pub async fn init(
        canvas: OffscreenCanvas,
        display: Ts<CanvasDisplay>,
    ) -> Result<ProvinceMapSurface, JsError> {
        let display = display.to_rust()?;
        let surface = get_surface_target(canvas);
        // The same message as the EU5 map, so that the app recognizes a
        // device without a GPU adapter.
        let context = GpuSurfaceContext::new(surface)
            .await
            .map_err(|e| JsError::new(&format!("Failed to initialize GPU and pipelines: {e}")))?;
        Ok(ProvinceMapSurface { context, display })
    }
}

#[wasm_bindgen]
pub struct ProvinceMapRenderer {
    map: SurfaceMapRenderer,
    input: InteractionController,
    /// The view the map draws, written only by `apply_viewport`.
    view: ViewportBounds,
    /// Which province is at a point and where each province is
    spatial_index: SpatialIndex,
    location_arrays: LocationArrays,
    /// The zoom level at which the borders between provinces become legible
    border_zoom: f32,
    clock: Box<dyn Clock>,
    last_tick: Option<Duration>,
}

impl std::fmt::Debug for ProvinceMapRenderer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProvinceMapRenderer").finish()
    }
}

impl ProvinceMapRenderer {
    /// Upload the tiles to the GPU and create the renderer. The map has
    /// `location_capacity` locations, and shows the borders between them
    /// from `border_zoom` on.
    pub fn new(
        surface: ProvinceMapSurface,
        tiles: &WorldTiles,
        location_capacity: usize,
        border_zoom: f32,
    ) -> Result<Self, JsError> {
        let spatial_index = tiles
            .build_spatial_index()
            .map_err(|e| JsError::new(&format!("The map is not valid: {e}")))?;
        if spatial_index.len() != location_capacity {
            return Err(JsError::new(&format!(
                "The map has {} locations, but its metadata gives {location_capacity}",
                spatial_index.len()
            )));
        }

        let display: CanvasDimensions = surface.display.into();
        let tiles = surface.context.upload_world_tiles(tiles);
        let map = SurfaceMapRenderer::new(surface.context, tiles, display.physical_size());
        let map_size = map.hemisphere_size().world();
        let input = InteractionController::new(display.logical_size(), map_size);

        let mut app = ProvinceMapRenderer {
            map,
            view: input.viewport_bounds(),
            input,
            spatial_index,
            location_arrays: LocationArrays::new(),
            border_zoom,
            clock: default_clock(),
            last_tick: None,
        };
        app.apply_viewport();
        Ok(app)
    }

    /// Take the input viewport as the view the map draws, and show province
    /// borders only at zoom levels where they are legible. Call this after
    /// any change to the input viewport.
    fn apply_viewport(&mut self) {
        self.view = self.input.viewport_bounds();
        self.map
            .set_location_borders(self.view.zoom_level >= self.border_zoom);
    }

    fn gpu_index_of(&self, province_id: u32) -> Option<u16> {
        let ids = self.location_arrays.buffers().location_ids();
        ids.iter()
            .position(|x| x.value() == province_id)
            .and_then(|x| u16::try_from(x).ok())
    }
}

#[wasm_bindgen]
impl ProvinceMapRenderer {
    /// The province id under the cursor. Zero when there is none.
    #[wasm_bindgen]
    pub fn province_under_cursor(&self) -> u32 {
        if self.location_arrays.is_empty() {
            return 0;
        }

        let r16 = self.spatial_index.location_at(self.input.world_position());
        self.location_arrays
            .get_location_id(GpuLocationIdx::new(r16.value()))
            .value()
    }

    #[wasm_bindgen]
    pub fn on_cursor_move(&mut self, x: f32, y: f32) {
        self.input.on_cursor_move(LogicalPoint::new(x, y));
        self.apply_viewport();
    }

    /// Handle a mouse button (0 = left, 1 = right, 2 = middle)
    #[wasm_bindgen]
    pub fn on_mouse_button(&mut self, button: u8, pressed: bool) {
        let button = match button {
            0 => MouseButton::Left,
            1 => MouseButton::Right,
            2 => MouseButton::Middle,
            _ => return,
        };
        self.input.on_mouse_button(button, pressed);
        self.apply_viewport();
    }

    /// Zoom in (positive lines) or out (negative lines)
    #[wasm_bindgen]
    pub fn on_scroll(&mut self, scroll_lines: f32) {
        self.input.on_scroll(scroll_lines);
        self.apply_viewport();
    }

    #[wasm_bindgen]
    pub fn on_key_down(&mut self, code: String) {
        self.input.on_key_down(KeyboardKey::from_web_code(&code));
    }

    #[wasm_bindgen]
    pub fn on_key_up(&mut self, code: String) {
        self.input.on_key_up(KeyboardKey::from_web_code(&code));
    }

    /// Apply per-frame updates (eg: keyboard panning and pan animations)
    #[wasm_bindgen]
    pub fn tick(&mut self) {
        let now = self.clock.now();
        let delta = now.saturating_sub(self.last_tick.unwrap_or(now));
        self.last_tick = Some(now);
        self.input.tick(delta);
        self.apply_viewport();
    }

    /// Resize the canvas. The width and height are physical pixels.
    #[wasm_bindgen]
    pub fn resize(&mut self, width: u32, height: u32, scale_factor: f32) {
        self.input.on_resize(LogicalSize::new(
            ((width as f32) / scale_factor) as u32,
            ((height as f32) / scale_factor) as u32,
        ));
        self.apply_viewport();
        self.map.resize(PhysicalSize::new(width, height));
    }

    /// Replace all location data with the arrays from the save worker
    #[wasm_bindgen]
    pub fn sync_location_array(&mut self, data: js_sys::Uint32Array) -> Result<(), JsError> {
        let arrays = LocationArrays::from_data(data.to_vec());
        if arrays.len() != self.spatial_index.len() {
            return Err(JsError::new("location data does not match the map"));
        }
        self.location_arrays = arrays;
        self.map.update_locations(&self.location_arrays);
        Ok(())
    }

    /// Replace the flags of each location (eg: highlights)
    #[wasm_bindgen]
    pub fn sync_flag_array(&mut self, flags: js_sys::Uint32Array) -> Result<(), JsError> {
        let destination = self.location_arrays.flag_data_mut();
        if flags.length() as usize != destination.len() {
            return Err(JsError::new("flag data does not match the map"));
        }
        flags.copy_to(destination);
        self.map.update_flags(&self.location_arrays);
        Ok(())
    }

    /// Whether the picture has changed since the last frame was drawn.
    #[wasm_bindgen]
    pub fn frame_due(&self) -> bool {
        self.map.frame_due(self.view)
    }

    /// Draw the next frame even if nothing has changed, as for a canvas that
    /// was hidden.
    #[wasm_bindgen]
    pub fn request_frame(&mut self) {
        self.map.request_frame();
    }

    /// Draw the current picture. A failed frame stays due.
    #[wasm_bindgen]
    pub fn render(&mut self) -> Result<(), JsError> {
        self.map
            .render(self.view)
            .map_err(|e| JsError::new(&format!("Failed to render: {e}")))
    }

    /// Center the view on a province
    #[wasm_bindgen]
    pub fn center_on_province(&mut self, province_id: u32) {
        let Some(point) = self
            .gpu_index_of(province_id)
            .and_then(|idx| self.spatial_index.point_of(R16::new(idx)))
        else {
            return;
        };

        self.input
            .center_on(WorldPoint::new(point.x as f32, point.y as f32));
        self.apply_viewport();
    }

    #[wasm_bindgen]
    pub fn queued_work(&self) -> WasmQueuedWorkFuture {
        WasmQueuedWorkFuture::from_queued_work_future(self.map.queued_work())
    }
}
