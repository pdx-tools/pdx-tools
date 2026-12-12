use pdx_map::{
    CanvasDimensions, Clock, GpuColor, GpuLocationIdx, GpuSurfaceContext, InteractionController,
    KeyboardKey, Length, LocationArrays, LocationFlags, LogicalPoint, LogicalSize, MouseButton,
    PhysicalSize, QueuedWorkFuture, R16Palette, RenderError, ScreenshotRenderer, StripPlan,
    SurfaceMapRenderer, ViewportBounds, ViewportInsets, World, WorldLength, WorldPoint, WorldRect,
    WorldSize, WorldTiles, default_clock,
};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;
use web_sys::OffscreenCanvas;

#[wasm_bindgen]
pub struct PdxMapImage {
    world: World,
    palette: R16Palette,
}

#[wasm_bindgen]
impl PdxMapImage {
    #[wasm_bindgen]
    pub fn from_rgba(data: &[u8], width: u32, height: u32) -> Result<PdxMapImage, JsError> {
        let (world, palette) = World::from_rgba8(data, WorldLength::new(width));
        assert_eq!(
            world.size().height,
            height,
            "image height does not match data length"
        );
        Ok(PdxMapImage { world, palette })
    }
}

#[wasm_bindgen]
pub struct PdxCanvasSurface {
    pipeline_components: GpuSurfaceContext,
}

#[wasm_bindgen]
impl PdxCanvasSurface {
    #[wasm_bindgen]
    pub async fn init(
        canvas: OffscreenCanvas,
        _display: Ts<CanvasDisplay>,
    ) -> Result<PdxCanvasSurface, JsError> {
        let surface = get_surface_target(canvas);

        let pipeline_components = GpuSurfaceContext::new(surface)
            .await
            .map_err(|e| JsError::new(&format!("Failed to initialize GPU and pipelines: {e}")))?;

        Ok(PdxCanvasSurface {
            pipeline_components,
        })
    }
}

#[wasm_bindgen]
pub struct PdxMapRenderer {
    map: SurfaceMapRenderer,
    interaction: InteractionController,
    location_arrays: LocationArrays,
    clock: Box<dyn Clock>,
    last_tick: Option<Duration>,
}

#[wasm_bindgen]
impl PdxMapRenderer {
    #[wasm_bindgen]
    pub fn create(
        surface: PdxCanvasSurface,
        image: PdxMapImage,
        display: Ts<CanvasDisplay>,
    ) -> Result<Self, JsError> {
        let canvas_dims: CanvasDimensions = display.to_rust()?.into();

        let tiles = surface
            .pipeline_components
            .upload_world_tiles(&WorldTiles::from_rows(image.world.as_rows()));
        let renderer = SurfaceMapRenderer::new(
            surface.pipeline_components,
            tiles,
            canvas_dims.physical_size(),
        );

        let mut location_arrays = LocationArrays::allocate(image.palette.len());
        let init_colors = image.palette.map(|_, x| GpuColor::from(x.as_rgb()));
        location_arrays.set_primary_colors(init_colors.as_slice());
        location_arrays.set_secondary_colors(init_colors.as_slice());
        location_arrays.set_border_colors(init_colors.as_slice());

        // Create input controller with map dimensions
        let map_size = image.world.size();
        let interaction = InteractionController::new(canvas_dims.logical_size(), map_size);

        let mut map_renderer = PdxMapRenderer {
            map: renderer,
            interaction,
            location_arrays,
            clock: default_clock(),
            last_tick: None,
        };
        map_renderer.upload_location_arrays();

        Ok(map_renderer)
    }

    #[wasm_bindgen]
    pub fn get_zoom(&self) -> f32 {
        self.interaction.zoom_level()
    }

    /// Handle cursor movement - delegates to input controller (handles drag internally)
    #[wasm_bindgen]
    pub fn on_cursor_move(&mut self, x: f32, y: f32) {
        self.interaction.on_cursor_move(LogicalPoint::new(x, y));
    }

    /// Handle mouse button press/release
    #[wasm_bindgen]
    pub fn on_mouse_button(&mut self, button: u8, pressed: bool) {
        // Convert u8 to MouseButton enum (0 = Left, 1 = Right, 2 = Middle)
        let mouse_button = match button {
            0 => MouseButton::Left,
            1 => MouseButton::Right,
            2 => MouseButton::Middle,
            _ => return,
        };

        self.interaction.on_mouse_button(mouse_button, pressed);
    }

    /// Handle scroll/zoom
    #[wasm_bindgen]
    pub fn on_scroll(&mut self, delta: f32) {
        self.interaction.on_scroll(delta);
    }

    /// Handle keyboard input for movement.
    #[wasm_bindgen]
    pub fn on_key_down(&mut self, code: String) {
        let key = KeyboardKey::from_web_code(&code);
        self.interaction.on_key_down(key);
    }

    /// Handle keyboard input for movement.
    #[wasm_bindgen]
    pub fn on_key_up(&mut self, code: String) {
        let key = KeyboardKey::from_web_code(&code);
        self.interaction.on_key_up(key);
    }

    /// Apply per-frame updates.
    #[wasm_bindgen]
    pub fn tick(&mut self) {
        let now = self.clock.now();
        let last_tick = self.last_tick.unwrap_or(now);
        let delta = now.saturating_sub(last_tick);
        self.last_tick = Some(now);

        self.interaction.tick(delta);
    }

    /// Check if currently dragging
    #[wasm_bindgen]
    pub fn is_dragging(&self) -> bool {
        self.interaction.is_dragging()
    }

    /// Resize the canvas and reconfigure the surface.
    ///
    /// Width and height are physical pixels.
    #[wasm_bindgen]
    pub fn resize(&mut self, width: u32, height: u32, scale_factor: f32) {
        self.interaction.on_resize(LogicalSize::new(
            ((width as f32) / scale_factor) as u32,
            ((height as f32) / scale_factor) as u32,
        ));
        self.map.resize(PhysicalSize::new(width, height));
    }

    /// Synchronize a location array from JS to Rust
    #[wasm_bindgen]
    pub fn sync_location_array(&mut self, location_array: js_sys::Uint32Array) {
        if self.location_arrays.is_empty() {
            self.location_arrays = LocationArrays::from_data(location_array.to_vec());
        } else {
            let dst = self.location_arrays.as_mut_data();
            location_array.copy_to(dst);
        }

        self.upload_location_arrays();
    }

    #[wasm_bindgen]
    pub fn render(&mut self) -> Result<(), JsError> {
        self.map
            .render(self.interaction.viewport_bounds())
            .map_err(|e| JsError::new(&format!("Failed to render: {e}")))
    }

    #[wasm_bindgen]
    pub fn highlight_location(&mut self, idx: u16) {
        self.location_arrays
            .get_mut(GpuLocationIdx::new(idx))
            .flags_mut()
            .set(LocationFlags::HIGHLIGHTED);
        self.upload_location_arrays();
    }

    #[wasm_bindgen]
    pub fn highlight_app_location(&mut self, idx: u32) {
        let mut updated = false;
        let mut iter = self.location_arrays.iter_mut();
        while let Some(mut location) = iter.next_location() {
            if location.location_id().value() == idx {
                location.flags_mut().set(LocationFlags::HIGHLIGHTED);
                updated = true;
            }
        }

        if updated {
            self.upload_location_arrays();
        }
    }

    #[wasm_bindgen]
    pub fn unhighlight_location(&mut self, idx: u16) {
        self.location_arrays
            .get_mut(GpuLocationIdx::new(idx))
            .flags_mut()
            .clear(LocationFlags::HIGHLIGHTED);
        self.upload_location_arrays();
    }

    /// Enable or disable owner border rendering
    #[wasm_bindgen]
    pub fn set_owner_borders(&mut self, enabled: bool) {
        self.map.set_owner_borders(enabled);
    }

    #[wasm_bindgen]
    pub fn queued_work(&self) -> WasmQueuedWorkFuture {
        WasmQueuedWorkFuture {
            future: self.map.queued_work(),
        }
    }

    #[wasm_bindgen]
    pub fn plan_world_screenshot(&self) -> Result<Ts<WorldScreenshotPlan>, JsError> {
        Ok(WorldScreenshotPlan::new(&self.map)?.into_ts()?)
    }

    /// Draw the map on another canvas.
    #[wasm_bindgen]
    pub fn create_screenshot_renderer(
        &self,
        canvas: OffscreenCanvas,
    ) -> Result<PdxScreenshotRenderer, JsError> {
        create_screenshot_renderer(&self.map, canvas)
            .map_err(|e| JsError::new(&format!("Failed to create screenshot renderer: {e}")))
    }
}

impl PdxMapRenderer {
    fn upload_location_arrays(&mut self) {
        self.map.update_locations(&self.location_arrays);
    }
}

#[wasm_bindgen]
pub struct WasmQueuedWorkFuture {
    future: QueuedWorkFuture,
}

#[wasm_bindgen]
impl WasmQueuedWorkFuture {
    #[wasm_bindgen]
    pub async fn wait(self) {
        self.future.wait().await;
    }
}

#[derive(Copy, Clone, Debug, Deserialize, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct WasmViewportInsets {
    pub left: f32,
    pub right: f32,
    pub top: f32,
    pub bottom: f32,
}

impl From<WasmViewportInsets> for ViewportInsets {
    fn from(v: WasmViewportInsets) -> Self {
        Self {
            left: Length::new(v.left),
            right: Length::new(v.right),
            top: Length::new(v.top),
            bottom: Length::new(v.bottom),
        }
    }
}

#[derive(Copy, Clone, Debug, Deserialize, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct CanvasDisplay {
    /// Physical pixel width of the canvas.
    width: f32,
    /// Physical pixel height of the canvas.
    height: f32,
    scale_factor: f32,
}

impl From<CanvasDisplay> for CanvasDimensions {
    fn from(display: CanvasDisplay) -> Self {
        CanvasDimensions::new(
            (display.width / display.scale_factor) as u32,
            (display.height / display.scale_factor) as u32,
            display.scale_factor,
        )
    }
}

#[wasm_bindgen]
pub struct PdxScreenshotRenderer {
    renderer: ScreenshotRenderer,
    /// Size of the surface this renderer draws to, in pixels. Kept so a
    /// caller can ask for a world rectangle and have the zoom derived from it.
    size: PhysicalSize<u32>,
}

impl PdxScreenshotRenderer {
    pub fn new(renderer: ScreenshotRenderer, size: PhysicalSize<u32>) -> Self {
        Self { renderer, size }
    }

    /// Upload the location data of a detached renderer.
    pub fn update_locations(&mut self, arrays: &LocationArrays) {
        self.renderer.update_locations(arrays);
    }
}

#[wasm_bindgen]
impl PdxScreenshotRenderer {
    /// Show or hide the borders between locations.
    ///
    /// The renderer starts with the settings of the map it was made from,
    /// including borders chosen for that map's zoom. A recording renders at
    /// its own zoom, so it decides this for itself.
    #[wasm_bindgen]
    pub fn set_location_borders(&mut self, enabled: bool) {
        self.renderer.set_location_borders(enabled);
    }

    /// Render a rectangle of the world to the screenshot surface, scaled to
    /// fill it.
    ///
    /// The caller gives the rectangle in world units and gets the surface it
    /// asked for: the zoom comes from the width the surface has to show, so a
    /// rectangle of the same aspect as the surface lands edge to edge. This is
    /// what a recording needs, because the output size must not follow the
    /// window the player happens to have open.
    #[wasm_bindgen]
    pub fn render_world_rect(
        &mut self,
        x: u32,
        y: u32,
        width: u32,
        height: u32,
    ) -> Result<(), JsError> {
        if width == 0 || height == 0 {
            return Err(JsError::new("world rectangle cannot be empty"));
        }

        let bounds = ViewportBounds {
            rect: WorldRect::new(WorldPoint::new(x, y), WorldSize::new(width, height)).as_f32(),
            zoom_level: self.size.width as f32 / width as f32,
        };
        self.renderer
            .render(bounds)
            .map_err(|e| JsError::new(&format!("Failed to render world rectangle: {e}")))
    }
}

/// Where a strip goes in the world screenshot, in pixels.
#[derive(Copy, Clone, Debug, Serialize, tsify::Tsify)]
pub struct ScreenshotStrip {
    pub x: u32,
    pub width: u32,
}

/// How to draw a screenshot of the whole world, at one pixel per world pixel,
/// in strips that the GPU can hold. Draw each strip on a canvas `strip_width`
/// by `height`, so borders continue across the seams, and copy its first
/// `width` columns to `x` of the screenshot.
#[derive(Clone, Debug, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct WorldScreenshotPlan {
    pub width: u32,
    pub height: u32,
    pub strip_width: u32,
    pub strips: Vec<ScreenshotStrip>,
}

impl WorldScreenshotPlan {
    pub fn new(map: &SurfaceMapRenderer) -> Result<Self, JsError> {
        let world = map.hemisphere_size().world();
        let max_texture = map.gpu().max_texture_dimension();
        if world.height > max_texture {
            return Err(JsError::new(
                "The GPU is too small for a screenshot of the world",
            ));
        }
        let plan = StripPlan::new(world.width, max_texture);
        let strips = plan.strips().iter().map(|strip| ScreenshotStrip {
            x: strip.x,
            width: strip.width,
        });
        Ok(Self {
            width: world.width,
            height: world.height,
            strip_width: plan.render_width(),
            strips: strips.collect(),
        })
    }
}

/// Create a screenshot renderer on `canvas` that draws from a map's buffers
pub fn create_screenshot_renderer(
    map: &SurfaceMapRenderer,
    canvas: OffscreenCanvas,
) -> Result<PdxScreenshotRenderer, RenderError> {
    let size = PhysicalSize::new(canvas.width(), canvas.height());
    let surface_target = get_surface_target(canvas);
    let renderer = map.create_screenshot_renderer(surface_target, size)?;
    Ok(PdxScreenshotRenderer::new(renderer, size))
}

#[cfg(target_family = "wasm")]
pub fn get_surface_target(
    canvas: web_sys::OffscreenCanvas,
) -> pdx_map::wgpu::SurfaceTarget<'static> {
    pdx_map::wgpu::SurfaceTarget::OffscreenCanvas(canvas)
}

#[cfg(not(target_family = "wasm"))]
pub fn get_surface_target(
    _canvas: web_sys::OffscreenCanvas,
) -> pdx_map::wgpu::SurfaceTarget<'static> {
    panic!("Surface target not supported on this platform")
}
