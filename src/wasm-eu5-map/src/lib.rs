use eu5app::{
    GroupId, GroupingTable, JUMP_ZOOM, LandGroups, OpeningView,
    game_data::{BundleMap, OptimizedMapBundle},
    should_highlight_individual_locations,
};
use eu5save::hash::FnvHashSet;
use pdx_map::layers::{Label, LabelLayer};
use pdx_map::{
    Aabb, CanvasDimensions, Clock, GpuLocationIdx, GpuSurfaceContext, InteractionController,
    KeyboardKey, LocationArrays, LocationBitset, LocationFlags, LogicalPoint, LogicalSize,
    MouseButton, PhysicalSize, R16, SpatialIndex, SurfaceMapRenderer, ViewportBounds,
    ViewportInsets, WorldPoint, WorldRect, WorldSize, WorldTiles, default_clock, land_extent,
};
use std::time::Duration;
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;
use web_sys::OffscreenCanvas;

// Re-export common types from wasm-pdxmap
use wasm_pdx_map::create_screenshot_renderer;
pub use wasm_pdx_map::{
    CanvasDisplay, PdxScreenshotRenderer as WasmScreenshotRenderer, WasmViewportInsets,
    WorldScreenshotPlan, get_surface_target,
};

#[wasm_bindgen]
pub struct Eu5CanvasSurface {
    pipeline_components: GpuSurfaceContext,
    display: CanvasDisplay,
}

impl std::fmt::Debug for Eu5CanvasSurface {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Eu5CanvasSurface").finish()
    }
}

#[wasm_bindgen]
impl Eu5CanvasSurface {
    #[wasm_bindgen]
    pub async fn init(
        canvas: OffscreenCanvas,
        display: Ts<CanvasDisplay>,
    ) -> Result<Eu5CanvasSurface, JsError> {
        let display = display.to_rust()?;
        let surface = get_surface_target(canvas);
        let pipeline_components = pdx_map::GpuSurfaceContext::new(surface)
            .await
            .map_err(|e| JsError::new(&format!("Failed to initialize GPU and pipelines: {e}")))?;

        Ok(Eu5CanvasSurface {
            pipeline_components,
            display,
        })
    }
}

/// A canvas to draw the map on for a screenshot or a recording
#[wasm_bindgen]
pub struct Eu5ExportSurface {
    canvas: OffscreenCanvas,
    /// With WebGL2, a device draws on one canvas, so each export has its own.
    own_gpu: Option<GpuSurfaceContext>,
}

impl std::fmt::Debug for Eu5ExportSurface {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Eu5ExportSurface").finish()
    }
}

#[wasm_bindgen]
impl Eu5ExportSurface {
    #[wasm_bindgen]
    pub async fn init(canvas: OffscreenCanvas) -> Result<Eu5ExportSurface, JsError> {
        let own_gpu = if cfg!(feature = "webgl") {
            let gpu = GpuSurfaceContext::new(get_surface_target(canvas.clone())).await;
            Some(gpu.map_err(|e| JsError::new(&format!("Failed to start an export: {e}")))?)
        } else {
            None
        };
        Ok(Eu5ExportSurface { canvas, own_gpu })
    }
}

/// Whether the map at `zoom` draws the borders between locations. The same
/// rule the live map applies as the player zooms, for a surface that renders
/// at a zoom of its own.
#[wasm_bindgen]
pub fn location_borders_at_zoom(zoom: f32) -> bool {
    should_highlight_individual_locations(zoom)
}

#[wasm_bindgen]
pub struct Eu5WasmMapRenderer {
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
    location_arrays: LocationArrays,
    /// The locations inside the current box-select drag.
    preview_locations: LocationBitset,
    /// The areas of committed drags that the game worker has not applied.
    committed_locations: LocationBitset,
    grouping_table: GroupingTable,
    clock: Box<dyn Clock>,
    last_tick: Option<Duration>,
}

impl std::fmt::Debug for Eu5WasmMapRenderer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Eu5WasmMapRenderer").finish()
    }
}

#[wasm_bindgen]
impl Eu5WasmMapRenderer {
    /// Start the map from a map bundle: its tiles go to the GPU, and the
    /// location index is built from them.
    #[wasm_bindgen]
    pub fn load(surface: Eu5CanvasSurface, map_bundle: &[u8]) -> Result<Self, JsError> {
        let bundle = OptimizedMapBundle::open(map_bundle)
            .map_err(|e| JsError::new(&format!("Failed to open map bundle: {e}")))?;
        let BundleMap {
            tiles,
            index: spatial_index,
        } = bundle
            .load()
            .map_err(|e| JsError::new(&format!("Failed to load map: {e}")))?;
        let gpu_tiles = surface.pipeline_components.upload_world_tiles(&tiles);

        let display: CanvasDimensions = surface.display.into();
        let mut renderer = SurfaceMapRenderer::new(
            surface.pipeline_components,
            gpu_tiles,
            display.physical_size(),
        );
        let labels = LabelLayer::default();
        renderer.add_layer(labels.clone());
        let map_size = renderer.hemisphere_size().world();

        // Initialize input controller with map size
        let input = InteractionController::new(display.logical_size(), map_size);

        let mut app = Eu5WasmMapRenderer {
            map: renderer,
            labels,
            view: input.viewport_bounds(),
            input,
            tiles: cfg!(feature = "webgl").then_some(tiles),
            spatial_index,
            spatial_scratch: LocationBitset::new(),
            location_arrays: LocationArrays::new(),
            preview_locations: LocationBitset::new(),
            committed_locations: LocationBitset::new(),
            grouping_table: GroupingTable::empty(),
            clock: default_clock(),
            last_tick: None,
        };
        app.apply_viewport();
        Ok(app)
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

    /// Update the grouping table used for box-select preview highlighting.
    /// `raw` is the flat array returned by the game worker's `grouping_table()` method.
    #[wasm_bindgen]
    pub fn sync_grouping_table(&mut self, raw: js_sys::Uint32Array) {
        let groups: Vec<GroupId> = raw.to_vec().into_iter().map(GroupId::from_raw).collect();
        self.grouping_table = GroupingTable::new(groups);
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
        surface: Eu5ExportSurface,
    ) -> Result<WasmScreenshotRenderer, JsError> {
        let (Some(gpu), Some(tiles)) = (surface.own_gpu, &self.tiles) else {
            return create_screenshot_renderer(&self.map, surface.canvas)
                .map_err(|e| JsError::new(&format!("Failed to create screenshot renderer: {e}")));
        };

        let size = PhysicalSize::new(surface.canvas.width(), surface.canvas.height());
        let renderer = self
            .map
            .create_detached_screenshot_renderer(gpu, tiles, size);
        let mut renderer = WasmScreenshotRenderer::new(renderer, size);
        self.sync_screenshot_renderer(&mut renderer);
        Ok(renderer)
    }

    /// Bring an export up to date with the locations of this map.
    #[wasm_bindgen]
    pub fn sync_screenshot_renderer(&self, renderer: &mut WasmScreenshotRenderer) {
        // Without its own GPU device, an export shares the locations.
        if self.tiles.is_some() {
            renderer.update_locations(&self.location_arrays);
        }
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

    /// Open the map on the view the save calls for.
    #[wasm_bindgen]
    pub fn open_view(&mut self, view: Ts<OpeningView>) -> Result<(), JsError> {
        let capital = match view.to_rust()? {
            OpeningView::Capital { color_id } => self.location_point(color_id.value()),
            OpeningView::World => None,
        };
        match capital {
            Some(point) => self.input.center_on(point),
            None => self.input.fit_map(),
        }
        self.apply_viewport();
        Ok(())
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
        self.input.jump_to(target, insets, JUMP_ZOOM);
        self.apply_viewport();
        Ok(())
    }

    /// Show the main land of each group in the region that the insets do not
    /// cover. When the land of all groups does not fit, show the group with
    /// the most land, and not the gap between groups. A frame zooms in no
    /// closer than a jump. Land that is not on the map leaves the view as it is.
    #[wasm_bindgen]
    pub fn frame_land(
        &mut self,
        land: Ts<LandGroups>,
        insets: Ts<WasmViewportInsets>,
    ) -> Result<(), JsError> {
        let land = land.to_rust()?;
        let insets: ViewportInsets = insets.to_rust()?.into();
        let groups: Vec<Vec<WorldPoint<f32>>> = land
            .groups
            .iter()
            .map(|group| {
                group
                    .iter()
                    .filter_map(|color| self.location_point(color.value()))
                    .collect()
            })
            .collect();
        let world_width = self.map.hemisphere_size().world().width as f32;
        let Some(mut rect) = land_extent(groups.iter().map(Vec::as_slice), world_width) else {
            return Ok(());
        };
        if !self.input.can_frame(rect, insets) {
            let largest = groups.iter().max_by_key(|group| group.len());
            if let Some(largest) = largest.and_then(|g| land_extent([g.as_slice()], world_width)) {
                rect = largest;
            }
        }
        self.input.frame(rect, insets, JUMP_ZOOM.to());
        self.apply_viewport();
        Ok(())
    }

    /// Enable or disable owner border rendering
    #[wasm_bindgen]
    pub fn set_owner_borders(&mut self, enabled: bool) {
        self.map.set_owner_borders(enabled);
    }
}

impl Eu5WasmMapRenderer {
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
        self.map
            .set_location_borders(should_highlight_individual_locations(self.view.zoom_level));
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
        let groups: FnvHashSet<GroupId> = self
            .spatial_scratch
            .drain()
            .map(|r16| self.grouping_table.get(GpuLocationIdx::new(r16.value())))
            .filter(|group| !group.is_none())
            .collect();

        self.preview_locations.clear();
        for (gpu, group) in self.grouping_table.iter() {
            if groups.contains(&group) {
                self.preview_locations.set(R16::new(gpu.value()));
            }
        }
    }

    /// Mark every grouped location in the rect, without group expansion.
    fn fill_preview_locations(&mut self, start: LogicalPoint<f32>, end: LogicalPoint<f32>) {
        self.fill_locations_in_rect(start, end);
        self.preview_locations.clear();
        for r16 in self.spatial_scratch.drain() {
            if !self
                .grouping_table
                .get(GpuLocationIdx::new(r16.value()))
                .is_none()
            {
                self.preview_locations.set(r16);
            }
        }
    }

    /// Move the preview to the committed areas, and return it as app-level
    /// location ids.
    fn commit_preview(&mut self) -> js_sys::Uint32Array {
        let mut app_ids = Vec::new();
        for r16 in self.preview_locations.drain() {
            self.committed_locations.set(r16);
            let gpu = GpuLocationIdx::new(r16.value());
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

#[wasm_bindgen]
pub fn setup_eu5_map_wasm(level: Ts<wasm_pdx_core::log_level::LogLevel>) -> Result<(), JsError> {
    let level = level.to_rust()?;
    wasm_pdx_core::console_error_panic_hook::set_once();
    wasm_pdx_core::console_writer::init_with_level(level.into());
    Ok(())
}
