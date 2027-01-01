use crate::{
    CanvasDisplay, PdxScreenshotRenderer, WasmCameraView, WasmMapTheme, WasmViewportInsets,
    WorldScreenshotPlan,
};
use crate::{create_screenshot_renderer, get_surface_target, rgb};
use pdx_map::layers::{Label, LabelLayer, LineLayer, LineStyle};
use pdx_map::{
    Aabb, BundleMap, CanvasDimensions, Clock, GpuColor, GpuLocationIdx, GpuSurfaceContext, GroupId,
    HemisphereSize, InteractionController, KeyboardKey, LocationArrays, LocationBitset,
    LocationFlags, LogicalPoint, LogicalSize, MapBundle, MouseButton, PhysicalSize, R16,
    SpatialIndex, SurfaceMapRenderer, ViewportBounds, ViewportInsets, World, WorldBorders,
    WorldLength, WorldPoint, WorldRect, WorldSize, WorldTiles, ZoomLevels, default_clock,
    enclosing_extent, main_land_extent,
};
use serde::{Deserialize, Serialize};
use std::{cmp::Reverse, collections::HashSet, time::Duration};
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;
use web_sys::OffscreenCanvas;

/// How lines along borders look, in logical pixels. Colors are `0xRRGGBB`.
#[derive(Copy, Clone, Debug, Deserialize, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct BorderLineStyle {
    pub color: u32,
    pub width: f32,
    /// The edge on both sides of the line
    pub casing_color: u32,
    pub casing_width: f32,
    /// The map leaves out a line that is shorter than this on the screen.
    /// Joined lines count as one.
    pub min_open: f32,
    /// The same for lines that go around something, such as a pocket
    pub min_closed: f32,
}

impl From<BorderLineStyle> for LineStyle {
    fn from(style: BorderLineStyle) -> Self {
        Self {
            color: rgb(style.color),
            width: style.width,
            casing_color: rgb(style.casing_color),
            casing_width: style.casing_width,
            min_open: style.min_open,
            min_closed: style.min_closed,
        }
    }
}

/// Land for the map to frame, in groups of map color ids
#[derive(Clone, Debug, Deserialize, Serialize, Tsify)]
pub struct LandGroups {
    pub groups: Vec<Vec<u16>>,
}

/// The locations of a world, before the map draws them
#[wasm_bindgen]
#[derive(Debug)]
pub struct PdxMapWorld {
    map: BundleMap,
    /// The first colors, if the world came with any
    locations: LocationArrays,
    borders: Option<WorldBorders>,
}

#[wasm_bindgen]
impl PdxMapWorld {
    /// The world in a game's map bundle, whose size is that of both
    /// hemispheres together.
    #[wasm_bindgen]
    pub fn from_bundle(map_bundle: &[u8], width: u32, height: u32) -> Result<PdxMapWorld, JsError> {
        let map = MapBundle::open(map_bundle, HemisphereSize::new(width / 2, height))
            .and_then(|bundle| bundle.load())
            .map_err(|e| JsError::new(&format!("Failed to load map: {e}")))?;
        Ok(PdxMapWorld {
            map,
            locations: LocationArrays::new(),
            borders: None,
        })
    }

    /// Find where all neighbors meet, for a game that calls
    /// `show_border_lines`. It takes time and memory, so other games go
    /// without.
    #[wasm_bindgen]
    pub fn index_borders(&mut self) -> Result<(), JsError> {
        let borders = WorldBorders::from_tiles(&self.map.tiles)
            .map_err(|e| JsError::new(&format!("Failed to find the borders of the map: {e}")))?;
        self.borders = Some(borders);
        Ok(())
    }

    /// The world in an image that has one color per location. The map shows
    /// those colors.
    #[wasm_bindgen]
    pub fn from_rgba(data: &[u8], width: u32, height: u32) -> Result<PdxMapWorld, JsError> {
        let (world, palette) = World::from_rgba8(data, WorldLength::new(width));
        if world.size().height != height {
            return Err(JsError::new("The image height does not match its data"));
        }

        let colors = palette.map(|_, color| GpuColor::from(color.as_rgb()));
        let mut locations = LocationArrays::allocate(palette.len());
        locations.set_primary_colors(colors.as_slice());
        locations.set_secondary_colors(colors.as_slice());
        locations.set_border_colors(colors.as_slice());
        Ok(PdxMapWorld {
            map: BundleMap {
                tiles: WorldTiles::from_rows(world.as_rows()),
                index: world.build_spatial_index(),
            },
            locations,
            borders: None,
        })
    }
}

#[wasm_bindgen]
pub struct PdxCanvasSurface {
    pipeline_components: GpuSurfaceContext,
    display: CanvasDisplay,
}

impl std::fmt::Debug for PdxCanvasSurface {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PdxCanvasSurface").finish()
    }
}

#[wasm_bindgen]
impl PdxCanvasSurface {
    #[wasm_bindgen]
    pub async fn init(
        canvas: OffscreenCanvas,
        display: Ts<CanvasDisplay>,
    ) -> Result<PdxCanvasSurface, JsError> {
        let display = display.to_rust()?;
        let surface = get_surface_target(canvas);
        let pipeline_components = GpuSurfaceContext::new(surface)
            .await
            .map_err(|e| JsError::new(&format!("Failed to initialize GPU and pipelines: {e}")))?;

        Ok(PdxCanvasSurface {
            pipeline_components,
            display,
        })
    }
}

/// A canvas to draw the map on for a screenshot or a recording
#[wasm_bindgen]
pub struct PdxExportSurface {
    canvas: OffscreenCanvas,
    /// With WebGL2, a device draws on one canvas, so each export has its own.
    own_gpu: Option<GpuSurfaceContext>,
}

impl std::fmt::Debug for PdxExportSurface {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PdxExportSurface").finish()
    }
}

#[wasm_bindgen]
impl PdxExportSurface {
    #[wasm_bindgen]
    pub async fn init(canvas: OffscreenCanvas) -> Result<PdxExportSurface, JsError> {
        let own_gpu = if cfg!(feature = "webgl") {
            let gpu = GpuSurfaceContext::new(get_surface_target(canvas.clone())).await;
            Some(gpu.map_err(|e| JsError::new(&format!("Failed to start an export: {e}")))?)
        } else {
            None
        };
        Ok(PdxExportSurface { canvas, own_gpu })
    }
}

#[wasm_bindgen]
pub struct PdxMapRenderer {
    map: SurfaceMapRenderer,
    input: InteractionController,
    /// The view the map draws, written only by `apply_viewport`.
    view: ViewportBounds,
    /// The world, kept only if exports upload it to a GPU device of their own
    tiles: Option<WorldTiles>,
    /// Which location is at a point and where each location is.
    spatial_index: SpatialIndex,
    spatial_scratch: LocationBitset,
    /// The layer over the map for the names on it
    labels: LabelLayer,
    borders: Option<WorldBorders>,
    /// The layer for lines along borders, under the names
    lines: LineLayer,
    location_arrays: LocationArrays,
    /// The locations inside the current box-select drag.
    preview_locations: LocationBitset,
    /// The areas of committed drags that the game worker has not applied.
    committed_locations: LocationBitset,
    /// The group of each location, by color id
    groups: Vec<GroupId>,
    zooms: ZoomLevels,
    /// Whether land has borders inside an owner's land
    inner_borders: bool,
    clock: Box<dyn Clock>,
    last_tick: Option<Duration>,
}

impl std::fmt::Debug for PdxMapRenderer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PdxMapRenderer").finish()
    }
}

#[wasm_bindgen]
impl PdxMapRenderer {
    /// Start the map: the tiles of the world go to the GPU.
    #[wasm_bindgen]
    pub fn create(surface: PdxCanvasSurface, world: PdxMapWorld) -> Result<Self, JsError> {
        let BundleMap {
            tiles,
            index: spatial_index,
        } = world.map;
        let gpu_tiles = surface.pipeline_components.upload_world_tiles(&tiles);

        let display: CanvasDimensions = surface.display.into();
        let mut renderer = SurfaceMapRenderer::new(
            surface.pipeline_components,
            gpu_tiles,
            display.physical_size(),
        );
        let map_size = renderer.hemisphere_size().world();
        let zooms = ZoomLevels::for_world(map_size.width_length());
        renderer.set_close_zoom(zooms.close);
        let lines = LineLayer::new(map_size.width_length());
        renderer.add_layer(lines.clone());
        let labels = LabelLayer::default();
        renderer.add_layer(labels.clone());

        // Initialize input controller with map size
        let mut input = InteractionController::new(display.logical_size(), map_size);
        input.set_closest_zoom(zooms.closest);

        let mut app = PdxMapRenderer {
            map: renderer,
            labels,
            borders: world.borders,
            lines,
            view: input.viewport_bounds(),
            input,
            tiles: cfg!(feature = "webgl").then_some(tiles),
            spatial_index,
            spatial_scratch: LocationBitset::new(),
            location_arrays: world.locations,
            preview_locations: LocationBitset::new(),
            committed_locations: LocationBitset::new(),
            groups: Vec::new(),
            zooms,
            inner_borders: true,
            clock: default_clock(),
            last_tick: None,
        };
        if !app.location_arrays.is_empty() {
            app.map.update_locations(&app.location_arrays);
        }
        app.apply_viewport();
        Ok(app)
    }

    /// Show the borders between locations at every zoom.
    pub fn show_all_location_borders(&mut self) {
        self.zooms.location_borders = 0.0;
        self.apply_viewport();
    }

    /// Whether the map at `zoom` shows the borders between locations. The
    /// same rule the live map applies as the player zooms, for a surface that
    /// renders at a zoom of its own.
    #[wasm_bindgen]
    pub fn location_borders_at_zoom(&self, zoom: f32) -> bool {
        self.inner_borders && zoom >= self.zooms.location_borders
    }

    /// Get current raw zoom value
    #[wasm_bindgen]
    pub fn get_zoom(&self) -> f32 {
        self.input.zoom_level()
    }

    /// Report current world coordinates under current cursor
    #[wasm_bindgen]
    pub fn canvas_to_world(&self) -> Vec<f32> {
        let world_pos = self.input.world_position();
        vec![world_pos.x, world_pos.y]
    }

    /// The rectangle of the world the live map shows: `[x, y, width, height]`
    /// in world units.
    ///
    /// A recording of the current view frames itself from this, so the film
    /// shows what the player framed rather than what their window happens to
    /// be shaped like.
    #[wasm_bindgen]
    pub fn viewport_world_rect(&self) -> Vec<u32> {
        let rect = self.input.viewport_bounds().snapped();
        vec![
            rect.origin.x % self.map.hemisphere_size().world().width,
            rect.origin.y,
            rect.size.width,
            rect.size.height,
        ]
    }

    /// The middle of each location in world units, as `[x, y]` pairs indexed
    /// by color id. A location that is not on the map has `u32::MAX` for both.
    #[wasm_bindgen]
    pub fn location_points(&self) -> Vec<u32> {
        self.spatial_index
            .points()
            .flat_map(|point| point.map_or([u32::MAX; 2], |point| [point.x, point.y]))
            .collect()
    }

    /// The color id of the location at a point in world units.
    #[wasm_bindgen]
    pub fn location_at(&self, x: f32, y: f32) -> u16 {
        self.spatial_index
            .location_at(WorldPoint::new(x, y))
            .value()
    }

    /// Whether the location with this color id is sea or lake.
    #[wasm_bindgen]
    pub fn is_water(&self, id: u16) -> bool {
        let water = LocationFlags::WATER.union(LocationFlags::LAKE);
        let flags = self.location_arrays.buffers().state_flags();
        flags
            .get(usize::from(id))
            .is_some_and(|flags| flags.bits() & water.bits() != 0)
    }

    /// The size of the whole world in world units: `[width, height]`.
    #[wasm_bindgen]
    pub fn world_size(&self) -> Vec<u32> {
        let size = self.map.hemisphere_size().world();
        vec![size.width, size.height]
    }

    /// Take the `GroupId` of each location, by color id, for box selection.
    #[wasm_bindgen]
    pub fn sync_grouping_table(&mut self, groups: js_sys::Uint32Array) {
        self.groups = groups.to_vec().into_iter().map(GroupId::new).collect();
    }

    /// Highlight all GPU locations that share a group with any location inside the canvas rect.
    /// Called on every drag-update frame during a box-select drag.
    #[wasm_bindgen]
    pub fn preview_box_highlight(&mut self, start_x: f32, start_y: f32, end_x: f32, end_y: f32) {
        let start = LogicalPoint::new(start_x, start_y);
        let end = LogicalPoint::new(end_x, end_y);
        self.fill_preview_groups(start, end);
        self.upload_preview();
    }

    /// Resolve the canvas rect to a flat array of app-level location indices,
    /// expanding each hit location to all members of the same group.
    /// Called once on pointer-up to produce the final selection payload.
    /// The area stays highlighted until `clear_committed_box_highlight`, so
    /// that it does not go off before the selection shows.
    #[wasm_bindgen]
    pub fn commit_box_selection(
        &mut self,
        start_x: f32,
        start_y: f32,
        end_x: f32,
        end_y: f32,
    ) -> js_sys::Uint32Array {
        let start = LogicalPoint::new(start_x, start_y);
        let end = LogicalPoint::new(end_x, end_y);
        self.fill_preview_groups(start, end);
        self.commit_preview()
    }

    /// Clear the highlight of the drag in progress, as when it is cancelled.
    #[wasm_bindgen]
    pub fn clear_box_highlight(&mut self) {
        self.preview_locations.clear();
        self.upload_preview();
    }

    /// Clear the highlight of committed drags.
    /// Called after the game worker applies the commits.
    #[wasm_bindgen]
    pub fn clear_committed_box_highlight(&mut self) {
        self.committed_locations.clear();
        self.upload_preview();
    }

    /// Highlight individual GPU locations (not entity-expanded) within the canvas rect.
    /// Called on every drag-update frame during a Ctrl+drag box-select.
    #[wasm_bindgen]
    pub fn preview_box_highlight_locations(
        &mut self,
        start_x: f32,
        start_y: f32,
        end_x: f32,
        end_y: f32,
    ) {
        let start = LogicalPoint::new(start_x, start_y);
        let end = LogicalPoint::new(end_x, end_y);
        self.fill_preview_locations(start, end);
        self.upload_preview();
    }

    /// Resolve the canvas rect to individual app-level location indices without entity expansion.
    /// Called once on pointer-up during a Ctrl+drag box-select. The area stays
    /// highlighted, as in `commit_box_selection`.
    #[wasm_bindgen]
    pub fn commit_box_selection_locations(
        &mut self,
        start_x: f32,
        start_y: f32,
        end_x: f32,
        end_y: f32,
    ) -> js_sys::Uint32Array {
        let start = LogicalPoint::new(start_x, start_y);
        let end = LogicalPoint::new(end_x, end_y);
        self.fill_preview_locations(start, end);
        self.commit_preview()
    }

    #[wasm_bindgen]
    pub fn pick_location(&mut self) -> u16 {
        let world_coords = self.input.world_position();
        self.spatial_index
            .location_drawn_at(world_coords, self.view.rect, self.map.size())
            .value()
    }

    #[wasm_bindgen]
    pub fn gpu_loc_to_app(&mut self, gpu_loc: u16) -> u32 {
        let idx = GpuLocationIdx::new(gpu_loc);
        self.location_arrays.get_location_id(idx).value()
    }

    /// Handle cursor movement
    #[wasm_bindgen]
    pub fn on_cursor_move(&mut self, x: f32, y: f32) {
        self.input.on_cursor_move(LogicalPoint::new(x, y));
        self.apply_viewport();
    }

    /// Handle mouse button press/release
    ///
    /// # Arguments
    /// * `button` - Mouse button (0 = Left, 1 = Right, 2 = Middle)
    /// * `pressed` - true if pressed, false if released
    #[wasm_bindgen]
    pub fn on_mouse_button(&mut self, button: u8, pressed: bool) {
        let mouse_button = match button {
            0 => MouseButton::Left,
            1 => MouseButton::Right,
            2 => MouseButton::Middle,
            _ => return,
        };

        self.input.on_mouse_button(mouse_button, pressed);
        self.apply_viewport();
    }

    /// Handle scroll/zoom input
    ///
    /// # Arguments
    /// * `scroll_lines` - Scroll amount in lines (positive = zoom in, negative = zoom out)
    #[wasm_bindgen]
    pub fn on_scroll(&mut self, scroll_lines: f32) {
        self.input.on_scroll(scroll_lines);
        self.apply_viewport();
    }

    /// Take hold of the map at the middle of the fingers on it.
    #[wasm_bindgen]
    pub fn on_touch_grab(&mut self, x: f32, y: f32) {
        self.input.on_touch_grab(LogicalPoint::new(x, y));
        self.apply_viewport();
    }

    /// Move the held map to the middle of the fingers. `scale` is their
    /// distance apart as a multiple of the distance at the grab.
    #[wasm_bindgen]
    pub fn on_touch_move(&mut self, x: f32, y: f32, scale: f32) {
        self.input.on_touch_move(LogicalPoint::new(x, y), scale);
        self.apply_viewport();
    }

    /// Handle keyboard input for movement.
    #[wasm_bindgen]
    pub fn on_key_down(&mut self, code: String) {
        let key = KeyboardKey::from_web_code(&code);
        self.input.on_key_down(key);
    }

    /// Handle keyboard input for movement.
    #[wasm_bindgen]
    pub fn on_key_up(&mut self, code: String) {
        let key = KeyboardKey::from_web_code(&code);
        self.input.on_key_up(key);
    }

    /// Apply per-frame updates.
    #[wasm_bindgen]
    pub fn tick(&mut self) {
        let now = self.clock.now();
        let last_tick = self.last_tick.unwrap_or(now);
        let delta = now.saturating_sub(last_tick);
        self.last_tick = Some(now);

        self.input.tick(delta);
        self.apply_viewport();
    }

    /// Resize the canvas and reconfigure the surface.
    ///
    /// Width and height are physical pixels.
    #[wasm_bindgen]
    pub fn resize(&mut self, width: u32, height: u32, scale_factor: f32) {
        self.input.on_resize(LogicalSize::new(
            ((width as f32) / scale_factor) as u32,
            ((height as f32) / scale_factor) as u32,
        ));

        self.apply_viewport();
        self.map.resize(PhysicalSize::new(width, height));
    }

    /// Create a separate renderer for an export. It shows the locations of
    /// this map as of the last `sync_screenshot_renderer`.
    #[wasm_bindgen]
    pub fn create_screenshot_renderer(
        &self,
        surface: PdxExportSurface,
    ) -> Result<PdxScreenshotRenderer, JsError> {
        let (Some(gpu), Some(tiles)) = (surface.own_gpu, &self.tiles) else {
            let mut renderer = create_screenshot_renderer(&self.map, surface.canvas)
                .map_err(|e| JsError::new(&format!("Failed to create screenshot renderer: {e}")))?;
            self.sync_screenshot_renderer(&mut renderer);
            return Ok(renderer);
        };

        let size = PhysicalSize::new(surface.canvas.width(), surface.canvas.height());
        let renderer = self
            .map
            .create_detached_screenshot_renderer(gpu, tiles, size);
        let mut renderer = PdxScreenshotRenderer::new(
            renderer,
            size,
            self.map.hemisphere_size().world().width_length(),
        );
        self.sync_screenshot_renderer(&mut renderer);
        Ok(renderer)
    }

    /// Bring an export up to date with the locations of this map.
    #[wasm_bindgen]
    pub fn sync_screenshot_renderer(&self, renderer: &mut PdxScreenshotRenderer) {
        // Without its own GPU device, an export shares the locations.
        if self.tiles.is_some() {
            renderer.update_locations(&self.location_arrays);
        }
        renderer.lines().copy_from(&self.lines);
    }

    #[wasm_bindgen]
    pub fn plan_world_screenshot(&self) -> Result<Ts<WorldScreenshotPlan>, JsError> {
        Ok(WorldScreenshotPlan::new(&self.map)?.into_ts()?)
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

        self.compose_preview();
        self.map.update_locations(&self.location_arrays);
    }

    #[wasm_bindgen]
    pub fn sync_color_array(&mut self, color_data: js_sys::Uint32Array) {
        let destination = self.location_arrays.color_data_mut();
        assert_eq!(
            color_data.length() as usize,
            destination.len(),
            "Color data length must match initialized location arrays"
        );
        color_data.copy_to(destination);
        self.map.update_locations(&self.location_arrays);
    }

    #[wasm_bindgen]
    pub fn sync_flag_array(&mut self, state_flags: js_sys::Uint32Array) {
        let destination = self.location_arrays.flag_data_mut();
        assert_eq!(
            state_flags.length() as usize,
            destination.len(),
            "Flag data length must match initialized location arrays"
        );
        state_flags.copy_to(destination);
        self.upload_preview();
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

    /// The size of the atlas that `load_label` writes to: `[width, height]`.
    #[wasm_bindgen]
    pub fn label_atlas_size() -> Vec<u32> {
        let size = LabelLayer::ATLAS_SIZE;
        vec![size.width, size.height]
    }

    /// Put the picture of a label in the atlas, with its top left corner at
    /// `x`, `y`. The pixels are those of a canvas's image data.
    #[wasm_bindgen]
    pub fn load_label(&mut self, x: u32, y: u32, width: u32, rgba: Vec<u8>) {
        self.labels.load(x, y, width, rgba);
    }

    /// Show these labels over the map from the next frame, in place of the
    /// ones before. Each is ten numbers: the middle in world units, the width
    /// and height in physical pixels, the clockwise turn in radians, the
    /// opacity, and the `x`, `y`, width and height of its picture in the atlas.
    #[wasm_bindgen]
    pub fn show_labels(&mut self, labels: &[f32]) {
        let (labels, rest) = labels.as_chunks();
        assert!(rest.is_empty(), "a label is ten numbers");
        let labels =
            labels.iter().map(
                |&[x, y, width, height, angle, alpha, left, top, w, h]| Label {
                    center: WorldPoint::new(x, y),
                    size: [width, height],
                    angle,
                    alpha,
                    picture: [left, top, w, h],
                },
            );
        // A frame at the size of a large window is costly, so the same labels
        // do not make one due.
        if self.labels.show(labels.collect()) {
            self.map.request_frame();
        }
    }

    /// Draw a line where two sides that face each other meet, such as the
    /// front of a war, in place of the lines before.
    ///
    /// `sides` has the side of each location by color id, and 0 for a location
    /// without one, such as sea. `facing` has the two sides of each pair that
    /// faces each other, one pair after another. The world must come with
    /// `index_borders`.
    #[wasm_bindgen]
    pub fn show_border_lines(
        &mut self,
        sides: &[u16],
        facing: &[u16],
        style: Ts<BorderLineStyle>,
    ) -> Result<(), JsError> {
        let style = style.to_rust()?.into();
        let (facing, rest) = facing.as_chunks();
        if !rest.is_empty() {
            return Err(JsError::new("Sides that face each other come in pairs"));
        }
        let borders = self
            .borders
            .as_ref()
            .ok_or_else(|| JsError::new("The world has no index of its borders"))?;
        let facing: HashSet<[u16; 2]> =
            facing.iter().flat_map(|&[a, b]| [[a, b], [b, a]]).collect();
        let side = |location: R16| sides.get(usize::from(location.value())).copied();
        let lines = borders.lines(|a, b| {
            let sides = side(a).zip(side(b));
            sides.is_some_and(|(a, b)| facing.contains(&[a, b]))
        });
        if self.lines.show(&lines, style) {
            self.map.request_frame();
        }
        Ok(())
    }

    /// Draw the current picture. A failed frame stays due.
    #[wasm_bindgen]
    pub fn render(&mut self) -> Result<(), JsError> {
        self.map
            .render(self.view)
            .map_err(|e| JsError::new(&format!("Failed to render: {e}")))
    }

    /// Restore a view in the world units returned by `viewport_world_rect`.
    #[wasm_bindgen]
    pub fn fit_world_rect(&mut self, x: u32, y: u32, width: u32, height: u32) {
        let rect = WorldRect::new(WorldPoint::new(x, y), WorldSize::new(width, height));
        self.input.fit(rect);
        self.apply_viewport();
    }

    /// Open the map on a location, or on the whole world without one.
    #[wasm_bindgen]
    pub fn open_view(&mut self, color_id: Option<u16>) {
        match color_id.and_then(|color_id| self.location_point(color_id)) {
            Some(point) => self.input.center_on(point),
            None => self.input.fit_map(),
        }
        self.apply_viewport();
    }

    /// Show the location with `color_id` (R16 texture index) in the region that
    /// the insets do not cover. From a far view, also zoom in so that the location
    /// is large enough to see. The target is a pixel of the location, so a
    /// location that wraps around the map has a real target. A location that
    /// is not on the map leaves the view as it is.
    #[wasm_bindgen]
    pub fn jump_to_color_id(
        &mut self,
        color_id: u16,
        insets: Ts<WasmViewportInsets>,
    ) -> Result<(), JsError> {
        let insets: ViewportInsets = insets.to_rust()?.into();
        let Some(target) = self.location_point(color_id) else {
            return Ok(());
        };
        self.input.jump_to(target, insets, self.zooms.jump);
        self.apply_viewport();
        Ok(())
    }

    /// Where the map looks, for `return_to_view`.
    #[wasm_bindgen]
    pub fn view(&self) -> Result<Ts<WasmCameraView>, JsError> {
        Ok(WasmCameraView::from(self.input.view()).into_ts()?)
    }

    /// Go back to a view from before a jump, unless the reader has moved the
    /// map since.
    #[wasm_bindgen]
    pub fn return_to_view(&mut self, view: Ts<WasmCameraView>) -> Result<(), JsError> {
        self.input.return_to(view.to_rust()?.into());
        self.apply_viewport();
        Ok(())
    }

    /// Bring the point of the canvas at `x`, `y` (logical pixels), where a
    /// press was, into the region that the insets do not cover. A point there
    /// already leaves the view as it is.
    #[wasm_bindgen]
    pub fn reveal_press(
        &mut self,
        x: f32,
        y: f32,
        insets: Ts<WasmViewportInsets>,
    ) -> Result<(), JsError> {
        let insets: ViewportInsets = insets.to_rust()?.into();
        self.input.reveal(LogicalPoint::new(x, y), insets);
        self.apply_viewport();
        Ok(())
    }

    /// Show the main land of each group in the region that the insets do not
    /// cover. When the land of all groups does not fit, show the group with
    /// the most land, and not the gap between groups. A frame zooms in no
    /// closer than a jump, and one location alone is shown as a jump shows it.
    /// Land that is not on the map leaves the view as it is.
    #[wasm_bindgen]
    pub fn frame_land(
        &mut self,
        land: Ts<LandGroups>,
        insets: Ts<WasmViewportInsets>,
    ) -> Result<(), JsError> {
        let mut groups = land.to_rust()?.groups;
        let insets: ViewportInsets = insets.to_rust()?.into();
        if let [group] = groups.as_slice()
            && let [color] = group.as_slice()
        {
            if let Some(target) = self.location_point(*color) {
                self.input.frame_point(target, insets, self.zooms.jump);
                self.apply_viewport();
            }
            return Ok(());
        }
        let world_width = self.map.hemisphere_size().world().width as f32;

        groups.sort_by_key(|group| Reverse(group.len()));
        let areas: Vec<_> = groups
            .iter()
            .filter_map(|group| {
                let points = group.iter().filter_map(|&color| self.location_point(color));
                main_land_extent(points.collect(), world_width)
            })
            .collect();
        let area = enclosing_extent(&areas, world_width)
            .filter(|&all| self.input.can_frame(all, insets))
            .or(areas.first().copied());
        if let Some(area) = area {
            self.input.frame(area, insets, self.zooms.jump.to());
            self.apply_viewport();
        }
        Ok(())
    }

    /// Highlight each location that has this app-level id.
    #[wasm_bindgen]
    pub fn highlight_app_location(&mut self, id: u32) {
        let mut locations = self.location_arrays.iter_mut();
        while let Some(mut location) = locations.next_location() {
            if location.location_id().value() == id {
                location.flags_mut().set(LocationFlags::HIGHLIGHTED);
            }
        }
        self.map.update_locations(&self.location_arrays);
    }

    /// Enable or disable owner border rendering
    #[wasm_bindgen]
    pub fn set_owner_borders(&mut self, enabled: bool) {
        self.map.set_owner_borders(enabled);
    }

    /// Show or hide the borders inside an owner's land: those of regions, and
    /// those of locations, which also need a close enough view.
    #[wasm_bindgen]
    pub fn set_inner_borders(&mut self, enabled: bool) {
        self.inner_borders = enabled;
        self.map.set_region_borders(enabled);
        self.apply_viewport();
    }

    /// Print the map on the page's paper, sea and ink from the atlas
    /// tokens: water takes the sea, a wash fades toward the paper, and the
    /// pick is stroked in ink and paper. Game colors do not change.
    #[wasm_bindgen]
    pub fn set_theme(&mut self, theme: Ts<WasmMapTheme>) -> Result<(), JsError> {
        self.map.set_theme(theme.to_rust()?.into());
        Ok(())
    }

    /// Zoom in (positive steps) or out about a point of the canvas, in
    /// logical pixels, which stays where it is. Each step zooms by a factor of
    /// 1.1, and a call takes six at most.
    #[wasm_bindgen]
    pub fn zoom_about(&mut self, x: f32, y: f32, steps: f32) {
        self.input.zoom_about(LogicalPoint::new(x, y), steps);
        self.apply_viewport();
    }

    /// Show the whole map.
    #[wasm_bindgen]
    pub fn fit_map(&mut self) {
        self.input.fit_map();
        self.apply_viewport();
    }
}

impl PdxMapRenderer {
    /// The middle of the location with `color_id`, where the map opens on it
    /// or jumps to it.
    fn location_point(&self, color_id: u16) -> Option<WorldPoint<f32>> {
        let point = self.spatial_index.point_of(R16::new(color_id))?;
        Some(WorldPoint::new(point.x as f32, point.y as f32))
    }

    /// Take the input viewport as the view the map draws, and show location
    /// borders only at zoom levels where they are legible. Call this after
    /// any change to the input viewport.
    fn apply_viewport(&mut self) {
        self.view = self.input.viewport_bounds();
        let borders = self.location_borders_at_zoom(self.view.zoom_level);
        self.map.set_location_borders(borders);
    }

    fn fill_locations_in_rect(&mut self, start: LogicalPoint<f32>, end: LogicalPoint<f32>) {
        let (primary, secondary) = self.input.canvas_rect_to_world_aabbs(start, end);
        let rects: &[Aabb] = match &secondary {
            Some(s) => &[primary, *s],
            None => std::slice::from_ref(&primary),
        };
        self.spatial_index
            .query_exact(rects, &mut self.spatial_scratch);
    }

    /// Mark every location that shares a group with a location in the rect.
    fn fill_preview_groups(&mut self, start: LogicalPoint<f32>, end: LogicalPoint<f32>) {
        self.fill_locations_in_rect(start, end);
        let hit: HashSet<GroupId> = self
            .spatial_scratch
            .drain()
            .filter_map(|location| group_of(&self.groups, location))
            .collect();

        self.preview_locations.clear();
        for (location, group) in self.groups.iter().enumerate() {
            if hit.contains(group) {
                self.preview_locations.set(R16::new(location as u16));
            }
        }
    }

    /// Mark every grouped location in the rect, without group expansion.
    fn fill_preview_locations(&mut self, start: LogicalPoint<f32>, end: LogicalPoint<f32>) {
        self.fill_locations_in_rect(start, end);
        self.preview_locations.clear();
        for location in self.spatial_scratch.drain() {
            if group_of(&self.groups, location).is_some() {
                self.preview_locations.set(location);
            }
        }
    }

    /// Move the preview to the committed areas, and return it as app-level
    /// location ids.
    fn commit_preview(&mut self) -> js_sys::Uint32Array {
        let mut app_ids = Vec::new();
        for r16 in self.preview_locations.drain() {
            self.committed_locations.set(r16);
            let gpu = GpuLocationIdx::from(r16);
            app_ids.push(self.location_arrays.get_location_id(gpu).value());
        }
        // The last pointer move can come in the same frame as the release,
        // so the final area can be different from the area on the map.
        self.upload_preview();
        js_sys::Uint32Array::from(app_ids.as_slice())
    }

    /// Write the preview bit of every location from the drag in progress and
    /// the committed areas.
    /// The other flags come from the game worker and stay untouched.
    fn compose_preview(&mut self) {
        let preview = &self.preview_locations;
        let committed = &self.committed_locations;
        for (index, flags) in self.location_arrays.flag_data_mut().iter_mut().enumerate() {
            let bit = LocationFlags::PREVIEW.bits();
            let location = R16::new(index as u16);
            if preview.contains(location) || committed.contains(location) {
                *flags |= bit;
            } else {
                *flags &= !bit;
            }
        }
    }

    fn upload_preview(&mut self) {
        self.compose_preview();
        self.map.update_locations(&self.location_arrays);
    }
}

/// The group of a location. None for every location of a game without groups.
fn group_of(groups: &[GroupId], location: R16) -> Option<GroupId> {
    let group = *groups.get(usize::from(location.value()))?;
    (group != GroupId::NONE).then_some(group)
}

#[wasm_bindgen]
pub fn setup_pdx_map_wasm(level: Ts<wasm_pdx_core::log_level::LogLevel>) -> Result<(), JsError> {
    let level = level.to_rust()?;
    wasm_pdx_core::console_error_panic_hook::set_once();
    wasm_pdx_core::console_writer::init_with_level(level.into());
    Ok(())
}
