//! The map of every game in the browser. A game gives it a world and the
//! colors of each location, and gets back the locations that the player
//! hovers, clicks and selects.

mod map;

pub use map::*;

use pdx_map::{
    CameraView, CanvasDimensions, GpuColor, Length, LocationArrays, MapTheme, PhysicalSize,
    RenderError, ScreenshotRenderer, StripPlan, SurfaceMapRenderer, ViewportBounds, ViewportInsets,
    WorldPoint, WorldRect, WorldSize,
};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;
use web_sys::OffscreenCanvas;

/// Where the map looks: the world point in the middle of the canvas, and the zoom.
/// The caller gives it back as it is.
#[derive(Copy, Clone, Debug, Deserialize, Serialize, tsify::Tsify)]
pub struct WasmCameraView {
    x: f32,
    y: f32,
    zoom: f32,
    /// Moves of the camera other than jumps
    moves: u32,
}

impl From<CameraView> for WasmCameraView {
    fn from(view: CameraView) -> Self {
        Self {
            x: view.center.x,
            y: view.center.y,
            zoom: view.zoom,
            moves: view.moves,
        }
    }
}

impl From<WasmCameraView> for CameraView {
    fn from(view: WasmCameraView) -> Self {
        Self {
            center: WorldPoint::new(view.x, view.y),
            zoom: view.zoom,
            moves: view.moves,
        }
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

/// The page's paper, sea and ink, each a packed `0xRRGGBB`.
#[derive(Copy, Clone, Debug, Deserialize, Serialize, tsify::Tsify)]
pub struct WasmMapTheme {
    pub paper: u32,
    pub sea: u32,
    pub ink: u32,
}

impl From<WasmMapTheme> for MapTheme {
    fn from(theme: WasmMapTheme) -> Self {
        let color = |rgb: u32| {
            let [_, r, g, b] = rgb.to_be_bytes();
            GpuColor::from_rgb(r, g, b)
        };
        Self {
            paper: color(theme.paper),
            ink: color(theme.ink),
            sea: color(theme.sea),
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

impl std::fmt::Debug for PdxScreenshotRenderer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PdxScreenshotRenderer").finish()
    }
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

    /// Draw dimmed locations dimmed. The renderer starts with every location
    /// in full.
    #[wasm_bindgen]
    pub fn show_dimmed(&mut self) {
        self.renderer.show_dimmed();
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
        x: f32,
        y: f32,
        width: f32,
        height: f32,
    ) -> Result<(), JsError> {
        if width <= 0.0 || height <= 0.0 {
            return Err(JsError::new("world rectangle cannot be empty"));
        }

        let bounds = ViewportBounds {
            rect: WorldRect::new(WorldPoint::new(x, y), WorldSize::new(width, height)),
            zoom_level: self.size.width as f32 / width,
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

/// How to draw a screenshot of the whole world, at `scale` pixels per world
/// pixel, in strips that the GPU can hold. Draw each strip on a canvas `strip_width`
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
    pub fn new(map: &SurfaceMapRenderer, scale: u32) -> Result<Self, JsError> {
        let world = map.hemisphere_size().world();
        let (width, height) = (world.width * scale, world.height * scale);
        let max_texture = map.gpu().max_texture_dimension();
        if height > max_texture {
            return Err(JsError::new(
                "The GPU is too small for a screenshot of the world",
            ));
        }
        let plan = StripPlan::new(width, max_texture);
        let strips = plan.strips().iter().map(|strip| ScreenshotStrip {
            x: strip.x,
            width: strip.width,
        });
        Ok(Self {
            width,
            height,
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
