#[cfg(feature = "render")]
use crate::PhysicalSize;
use crate::{
    Aabb, LogicalPoint, LogicalRect, LogicalSize, Rect, WorldRect, WorldSize,
    units::{Length, Logical, WorldLength, WorldPoint},
};
use std::fmt;

/// Logical-pixel insets from canvas edges where DOM panels occlude the map.
///
/// Each field is the width of the panel on that edge in logical (CSS) pixels.
/// A value of zero means no panel on that side. The visible map region is the
/// canvas minus these insets; `resolve_pan` only pans when the target falls
/// outside this visible region.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct ViewportInsets {
    pub left: Length<Logical, f32>,
    pub right: Length<Logical, f32>,
    pub top: Length<Logical, f32>,
    pub bottom: Length<Logical, f32>,
}

/// The share of the free region on each side of a framed area.
const FRAME_MARGIN: f32 = 0.08;

/// A pan target in world coordinates.
#[derive(Debug, Clone, Copy)]
pub enum PanTarget {
    /// A single-location focus (e.g., a city marker or country capital).
    Point(WorldPoint<f32>),
}

/// The zoom levels of a jump to a target. A jump from a view below
/// `zoom_in_below` zooms in to `to`. A closer view keeps its zoom.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct JumpZoom {
    pub(crate) zoom_in_below: f32,
    pub(crate) to: f32,
}

impl JumpZoom {
    /// # Panics
    ///
    /// If `zoom_in_below` is not positive, or `to` is below `zoom_in_below`.
    /// Then a jump from a far view would end in a far view. In a `const`, this
    /// is a compile error.
    pub const fn new(zoom_in_below: f32, to: f32) -> Self {
        assert!(
            0.0 < zoom_in_below && zoom_in_below <= to,
            "a jump must zoom in to a close view"
        );
        Self { zoom_in_below, to }
    }

    /// The zoom of a jump that zooms in.
    pub const fn to(self) -> f32 {
        self.to
    }
}

/// The zooms at which a map changes how it looks and moves
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ZoomLevels {
    /// Borders between locations show from this zoom on.
    pub location_borders: f32,
    pub jump: JumpZoom,
    /// The zoom of a close view. Further out, borders get thinner and weaker.
    /// Closer, stripes get wider.
    pub close: f32,
    /// The closest zoom
    pub closest: f32,
}

impl ZoomLevels {
    /// The levels for a world of this width. They are at the same share of the
    /// world on the screen for every game, because the pixels of a larger
    /// picture show less of the world, not more detail of a place.
    pub const fn for_world(width: WorldLength<u32>) -> Self {
        // In a world 16384 pixels wide, a close view has a pixel for each
        // pixel of the map.
        let close = 16384.0 / width.value as f32;
        Self {
            location_borders: 0.85 * close,
            jump: JumpZoom::new(0.4 * close, close),
            close,
            closest: MapViewport::MAX_ZOOM * close,
        }
    }
}

/// Represents the bounds of the current viewport in world coordinates
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ViewportBounds {
    pub rect: WorldRect<f32>,
    pub zoom_level: f32,
}

impl ViewportBounds {
    pub fn new(rect: WorldRect<u32>) -> Self {
        Self {
            rect: rect.as_f32(),
            zoom_level: 1.0,
        }
    }

    /// Whether a world pixel covers more than one pixel of a target of `size`
    #[cfg(feature = "render")]
    pub(crate) fn is_upscaled(&self, size: PhysicalSize<u32>) -> bool {
        self.rect.size.width < size.width as f32
    }

    /// The view as the map is drawn on a target of `size`. Unless upscaled,
    /// it is in whole world pixels.
    #[cfg(feature = "render")]
    pub(crate) fn drawn_on(&self, size: PhysicalSize<u32>) -> Self {
        if self.is_upscaled(size) {
            return *self;
        }
        Self {
            rect: self.snapped().as_f32(),
            ..*self
        }
    }

    /// The view in whole world pixels
    pub fn snapped(&self) -> WorldRect<u32> {
        Rect::new(
            WorldPoint::new(
                self.rect.origin.x.round() as u32,
                self.rect.origin.y.round() as u32,
            ),
            WorldSize::new(self.rect.size.width as u32, self.rect.size.height as u32),
        )
    }
}

impl std::fmt::Display for ViewportBounds {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} z:{:.2}", self.rect, self.zoom_level)
    }
}

/// Platform-agnostic map navigation and viewport controller
///
/// Handles viewport positioning, zoom levels, coordinate transformations,
/// and map interaction logic without any rendering or platform-specific concerns.
#[derive(Debug, Clone)]
pub struct MapViewport {
    /// Current viewport position in world coordinates
    viewport_position: WorldPoint<f32>,

    /// Canvas dimensions in logical pixels (display surface size)
    canvas_size: LogicalSize<u32>,

    /// Current zoom level (1.0 = 1:1 pixel mapping)
    zoom_level: f32,

    /// These represent the full logical game world size
    map_size: WorldSize<u32>,

    closest_zoom: f32,
}

impl MapViewport {
    /// The closest zoom until another is set. Past one world pixel per screen pixel, the
    /// renderer smooths the outlines, so the map stays sharp this close.
    const MAX_ZOOM: f32 = 6.0;

    /// Create a new MapController with the given canvas and tile dimensions
    pub fn new(canvas_size: LogicalSize<u32>, tile_size: WorldSize<u32>) -> Self {
        // Calculate world dimensions (always 2 horizontal tiles)
        let map_width = tile_size.width * 2;
        let map_height = tile_size.height;
        let map_size = WorldSize::new(map_width, map_height);

        // Calculate minimum zoom to ensure texture always fills viewport
        let min_zoom = Self::min_zoom_for_canvas(canvas_size, map_size).max(1.0);

        let mut result = Self {
            viewport_position: WorldPoint::new(0.0, 0.0),
            canvas_size,
            zoom_level: min_zoom,
            map_size,
            closest_zoom: Self::MAX_ZOOM,
        };

        // Center viewport on map initially
        let world = WorldPoint::new(tile_size.width as f32, tile_size.height as f32 / 2.0);
        let canvas = LogicalPoint::new(
            canvas_size.width as f32 / 2.0,
            canvas_size.height as f32 / 2.0,
        );
        result.set_world_point_under_cursor(world, canvas);

        result
    }

    /// Set how close the map zooms.
    pub fn set_closest_zoom(&mut self, zoom: f32) {
        self.closest_zoom = zoom;
        self.zoom_level = self.clamp_zoom(self.zoom_level);
    }

    /// Zoom at a specific point (Google Maps style cursor-centric zoom)
    ///
    /// # Arguments
    /// * `cursor` - Cursor position in canvas logical pixels
    /// * `zoom_delta` - Zoom multiplier (e.g., 1.1 to zoom in, 0.9 to zoom out)
    ///
    /// The world point under the cursor will remain stationary during the zoom
    pub fn zoom_at_point(&mut self, cursor: LogicalPoint<f32>, zoom_delta: f32) {
        let world = self.canvas_to_world(cursor);

        // Update zoom level with dynamic minimum zoom bounds checking
        self.zoom_level *= zoom_delta;
        self.zoom_level = self.clamp_zoom(self.zoom_level);
        self.set_world_point_under_cursor(world, cursor);
    }

    /// Resize the canvas and recalculate zoom constraints
    ///
    /// This will adjust the zoom level if necessary to maintain minimum zoom constraints
    /// and ensure the viewport position remains valid
    pub fn resize(&mut self, size: LogicalSize<u32>) {
        self.canvas_size = size;

        // Recalculate and apply minimum zoom constraints for new canvas dimensions
        self.zoom_level = self
            .zoom_level
            .max(Self::min_zoom_for_canvas(size, self.map_size));

        // Ensure viewport position is still valid with new dimensions
        self.set_position_clamped(self.viewport_position);
    }

    /// Show all of `rect`, as large as the zoom limits allow, centered on
    /// the canvas.
    pub fn fit(&mut self, rect: WorldRect<u32>) {
        let zoom_x = self.canvas_size.width as f32 / rect.size.width.max(1) as f32;
        let zoom_y = self.canvas_size.height as f32 / rect.size.height.max(1) as f32;
        self.zoom_level = self.clamp_zoom(zoom_x.min(zoom_y));

        let world = WorldPoint::new(
            rect.origin.x as f32 + rect.size.width as f32 / 2.0,
            rect.origin.y as f32 + rect.size.height as f32 / 2.0,
        );
        let canvas = LogicalPoint::new(
            self.canvas_size.width as f32 / 2.0,
            self.canvas_size.height as f32 / 2.0,
        );
        self.set_world_point_under_cursor(world, canvas);
    }

    /// Show the whole map, as large as the zoom limits allow.
    pub fn fit_map(&mut self) {
        self.fit(WorldRect::new(WorldPoint::new(0, 0), self.map_size));
    }

    /// Get current zoom level
    pub fn zoom_level(&self) -> f32 {
        self.zoom_level
    }

    /// Get the world area currently being displayed (in world coordinates)
    fn world_area(&self) -> WorldSize<f32> {
        WorldSize::new(
            self.canvas_size.width as f32 / self.zoom_level,
            self.canvas_size.height as f32 / self.zoom_level,
        )
    }

    /// Get viewport bounds in world coordinates
    pub fn viewport_bounds(&self) -> ViewportBounds {
        ViewportBounds {
            rect: Rect::new(self.viewport_position, self.world_area()),
            zoom_level: self.zoom_level,
        }
    }

    /// Pan the viewport by a world-space delta.
    pub fn pan_by(&mut self, delta: WorldPoint<f32>) {
        if delta.x.abs() < f32::EPSILON && delta.y.abs() < f32::EPSILON {
            return;
        }

        self.set_position_clamped(WorldPoint::new(
            self.viewport_position.x + delta.x,
            self.viewport_position.y + delta.y,
        ));
    }

    /// Convert canvas coordinates to world coordinates
    ///
    /// # Arguments
    /// * `canvas` - Position in canvas logical pixels
    ///
    /// # Returns
    /// World coordinates
    pub fn canvas_to_world(&self, canvas: LogicalPoint<f32>) -> WorldPoint<f32> {
        let world_x = self.viewport_position.x + canvas.x / self.zoom_level;
        let world_y = self.viewport_position.y + canvas.y / self.zoom_level;

        WorldPoint::new(world_x, world_y)
    }

    /// Position a world point under a specific canvas cursor position
    ///
    /// # Arguments
    /// * `world` - World coordinate to position
    /// * `canvas` - Canvas coordinate (logical pixels) where the world point should appear
    pub fn set_world_point_under_cursor(
        &mut self,
        world: WorldPoint<f32>,
        canvas: LogicalPoint<f32>,
    ) {
        self.set_position_clamped(WorldPoint::new(
            world.x - canvas.x / self.zoom_level,
            world.y - canvas.y / self.zoom_level,
        ));
    }

    /// Convert a canvas-space rectangle to one or two world-space AABBs,
    /// handling map wrap-around when the rectangle crosses the antimeridian.
    pub fn canvas_rect_to_world_aabbs(
        &self,
        start: LogicalPoint<f32>,
        end: LogicalPoint<f32>,
    ) -> (Aabb, Option<Aabb>) {
        let world_start = self.canvas_to_world(start);
        let world_end = self.canvas_to_world(end);

        let world_width = self.map_size.width as f32;
        let max_x = (self.map_size.width - 1) as f32;
        let max_y_f = (self.map_size.height - 1) as f32;

        let min_y = world_start.y.min(world_end.y).floor().clamp(0.0, max_y_f) as u16;
        let max_y = world_start.y.max(world_end.y).ceil().clamp(0.0, max_y_f) as u16;
        let raw_min_x = world_start.x.min(world_end.x);
        let raw_max_x = world_start.x.max(world_end.x);

        if raw_max_x - raw_min_x >= world_width - 1.0 {
            let aabb = Aabb::new(
                WorldPoint::new(0u16, min_y),
                WorldPoint::new(max_x as u16, max_y),
            );
            (aabb, None)
        } else {
            let x0 = raw_min_x.rem_euclid(world_width).floor().clamp(0.0, max_x) as u16;
            let x1 = raw_max_x.rem_euclid(world_width).ceil().clamp(0.0, max_x) as u16;

            if x0 <= x1 {
                let aabb = Aabb::new(WorldPoint::new(x0, min_y), WorldPoint::new(x1, max_y));
                (aabb, None)
            } else {
                let right = Aabb::new(
                    WorldPoint::new(x0, min_y),
                    WorldPoint::new(max_x as u16, max_y),
                );
                let left = Aabb::new(WorldPoint::new(0u16, min_y), WorldPoint::new(x1, max_y));
                (right, Some(left))
            }
        }
    }

    /// Get current viewport position in world coordinates.
    pub fn viewport_position(&self) -> WorldPoint<f32> {
        self.viewport_position
    }

    /// Get the full map size in world coordinates.
    pub fn map_size(&self) -> WorldSize<u32> {
        self.map_size
    }

    /// The size of the canvas in logical pixels.
    pub fn canvas_size(&self) -> LogicalSize<u32> {
        self.canvas_size
    }

    /// Set viewport position: x wraps around the map, and y stops at its
    /// edges.
    pub fn set_position_clamped(&mut self, pos: WorldPoint<f32>) {
        let max_y = (self.map_size.height as f32 - self.world_area().height).max(0.0);
        self.viewport_position.x = pos.x.rem_euclid(self.map_size.width as f32);
        self.viewport_position.y = pos.y.clamp(0.0, max_y);
    }

    /// Return the viewport position that would make `target` fully visible in the
    /// region not occluded by `insets`, or `None` if it already is.
    pub fn resolve_pan(
        &self,
        target: PanTarget,
        insets: ViewportInsets,
    ) -> Option<WorldPoint<f32>> {
        let canvas_w = self.canvas_size.width as f32;
        let canvas_h = self.canvas_size.height as f32;
        debug_assert!(
            canvas_w > 0.0 && canvas_h > 0.0,
            "canvas dimensions must be positive"
        );

        let visible = self.visible_region(insets);
        let (vis_left, vis_top) = (visible.origin.x, visible.origin.y);
        let vis_right = vis_left + visible.size.width;
        let vis_bottom = vis_top + visible.size.height;
        let vis_center = visible.center();

        let PanTarget::Point(target) = target;

        let zoom = self.zoom_level;
        let map_w = self.map_size.width as f32;
        let map_w_canvas = map_w * zoom;

        // Raw canvas position of target (may be off-screen due to wrap).
        let raw_canvas_x = (target.x - self.viewport_position.x) * zoom;
        let raw_canvas_y = (target.y - self.viewport_position.y) * zoom;

        // Choose the horizontal wrap variant closest to the visible region center.
        let canvas_x = [
            raw_canvas_x - map_w_canvas,
            raw_canvas_x,
            raw_canvas_x + map_w_canvas,
        ]
        .into_iter()
        .min_by(|a, b| {
            (a - vis_center.x)
                .abs()
                .partial_cmp(&(b - vis_center.x).abs())
                .unwrap()
        })
        .unwrap();

        // Already visible — nothing to do.
        if canvas_x >= vis_left
            && canvas_x <= vis_right
            && raw_canvas_y >= vis_top
            && raw_canvas_y <= vis_bottom
        {
            return None;
        }

        // New viewport position that places the target at the visible region center.
        let new_viewport_x = target.x - vis_center.x / zoom;
        let new_viewport_y = target.y - vis_center.y / zoom;

        let world_height = canvas_h / zoom;
        let max_y = (self.map_size.height as f32 - world_height).max(0.0);

        Some(WorldPoint::new(
            new_viewport_x.rem_euclid(map_w),
            new_viewport_y.clamp(0.0, max_y),
        ))
    }

    /// Set the zoom, within the zoom limits, and show `target` in the center of
    /// the region that the insets do not cover.
    pub fn zoom_to(&mut self, target: WorldPoint<f32>, zoom: f32, insets: ViewportInsets) {
        let center = self.visible_region(insets).center();
        self.set_zoom_with_point_at(zoom, target, center);
    }

    /// Show all of `rect` in the region that the insets do not cover, with a
    /// margin around it. The zoom stays at or below `max_zoom`, so a small
    /// area does not fill the map.
    pub fn frame(&mut self, rect: WorldRect<f32>, insets: ViewportInsets, max_zoom: f32) {
        let zoom = self.frame_zoom(rect, insets, FRAME_MARGIN).min(max_zoom);
        self.zoom_to(rect.center(), zoom, insets);
    }

    /// Whether all of `rect` fits in the region that the insets do not cover,
    /// within the zoom limits. The margin can be less than a frame gives.
    pub fn can_frame(&self, rect: WorldRect<f32>, insets: ViewportInsets) -> bool {
        self.frame_zoom(rect, insets, 0.0)
            >= Self::min_zoom_for_canvas(self.canvas_size, self.map_size)
    }

    /// The zoom that fits `rect` and a `margin` on each side in the region
    /// that the insets do not cover, without the zoom limits.
    fn frame_zoom(&self, rect: WorldRect<f32>, insets: ViewportInsets, margin: f32) -> f32 {
        let region = self.visible_region(insets);
        let fit = |free: f32, size: f32| free * (1.0 - 2.0 * margin) / size.max(1.0);
        fit(region.size.width, rect.size.width).min(fit(region.size.height, rect.size.height))
    }

    /// Set the zoom, within the zoom limits, and put `world` under `canvas`.
    pub(crate) fn set_zoom_with_point_at(
        &mut self,
        zoom: f32,
        world: WorldPoint<f32>,
        canvas: LogicalPoint<f32>,
    ) {
        self.zoom_level = self.clamp_zoom(zoom);
        self.set_world_point_under_cursor(world, canvas);
    }

    /// The canvas region that the insets do not cover. If the insets cover all
    /// of one axis, that axis uses the full canvas.
    pub(crate) fn visible_region(&self, insets: ViewportInsets) -> LogicalRect<f32> {
        let span = |start: f32, end_inset: f32, full: f32| {
            let end = full - end_inset;
            if start < end {
                (start, end - start)
            } else {
                (0.0, full)
            }
        };
        let (x, width) = span(
            insets.left.value,
            insets.right.value,
            self.canvas_size.width as f32,
        );
        let (y, height) = span(
            insets.top.value,
            insets.bottom.value,
            self.canvas_size.height as f32,
        );
        LogicalRect::new(LogicalPoint::new(x, y), LogicalSize::new(width, height))
    }

    /// Whether `target` is currently fully contained in the visible region.
    pub fn is_target_visible(&self, target: PanTarget, insets: ViewportInsets) -> bool {
        self.resolve_pan(target, insets).is_none()
    }

    /// The nearest zoom in the limits. A canvas larger than the map at its
    /// closest zoom is filled all the same.
    fn clamp_zoom(&self, zoom: f32) -> f32 {
        zoom.min(self.closest_zoom)
            .max(Self::min_zoom_for_canvas(self.canvas_size, self.map_size))
    }

    fn min_zoom_for_canvas(canvas_size: LogicalSize<u32>, map_size: WorldSize<u32>) -> f32 {
        let min_zoom_x = canvas_size.width as f32 / map_size.width as f32;
        let min_zoom_y = canvas_size.height as f32 / map_size.height as f32;
        min_zoom_x.max(min_zoom_y)
    }
}

impl fmt::Display for MapViewport {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let world_area = self.world_area();
        write!(
            f,
            "MapController(viewport={}, canvas={}, zoom={:.2}, world={})",
            self.viewport_position, self.canvas_size, self.zoom_level, world_area,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_new_controller_centers_viewport() {
        let controller = MapViewport::new(LogicalSize::new(1024, 768), WorldSize::new(8192, 8192));
        assert!(controller.zoom_level() >= 1.0);
    }

    #[test]
    fn test_zoom_at_point() {
        let mut controller =
            MapViewport::new(LogicalSize::new(1024, 768), WorldSize::new(8192, 8192));
        let initial_zoom = controller.zoom_level();

        // Zoom in at center
        controller.zoom_at_point(LogicalPoint::new(512.0, 384.0), 2.0);
        assert!(controller.zoom_level() > initial_zoom);

        // Zoom out
        controller.zoom_at_point(LogicalPoint::new(512.0, 384.0), 0.5);
        assert!(controller.zoom_level() < initial_zoom * 2.0);

        controller.set_closest_zoom(3.0);
        controller.zoom_at_point(LogicalPoint::new(512.0, 384.0), 100.0);
        assert_eq!(controller.zoom_level(), 3.0);
    }

    #[test]
    fn test_resize() {
        let mut controller =
            MapViewport::new(LogicalSize::new(1024, 768), WorldSize::new(8192, 8192));

        controller.resize(LogicalSize::new(2048, 1536));

        // Zoom should adjust if minimum constraints changed
        let map_width = 8192 * 2;
        let map_height = 8192;
        let min_zoom_x = 2048.0 / map_width as f32;
        let min_zoom_y = 1536.0 / map_height as f32;
        let expected_min = min_zoom_x.max(min_zoom_y);
        assert!(controller.zoom_level() >= expected_min);
    }

    #[test]
    fn test_fit_map() {
        let mut controller =
            MapViewport::new(LogicalSize::new(1024, 768), WorldSize::new(8192, 8192));
        assert_eq!(controller.zoom_level(), 1.0);

        controller.fit_map();

        // The map (16384 x 8192) is wider than the canvas, so fitting its
        // width would leave the canvas partly empty; the minimum zoom wins
        // and the full map height is in view.
        assert_eq!(controller.zoom_level(), 768.0 / 8192.0);
        assert_eq!(controller.viewport_position().y, 0.0);
        let center = controller.canvas_to_world(LogicalPoint::new(512.0, 384.0));
        assert_eq!(center.x, 8192.0);
        assert_eq!(center.y, 4096.0);

        // Zooming out further is a no-op.
        controller.zoom_at_point(LogicalPoint::new(512.0, 384.0), 0.5);
        assert_eq!(controller.zoom_level(), 768.0 / 8192.0);
    }

    #[test]
    fn test_fit_rect() {
        let mut controller =
            MapViewport::new(LogicalSize::new(1024, 768), WorldSize::new(8192, 8192));

        // A 2048 x 1024 region: width limits the zoom.
        let rect = WorldRect::new(WorldPoint::new(1000, 2000), WorldSize::new(2048, 1024));
        controller.fit(rect);
        assert_eq!(controller.zoom_level(), 0.5);
        let center = controller.canvas_to_world(LogicalPoint::new(512.0, 384.0));
        assert_eq!(center.x, 2024.0);
        assert_eq!(center.y, 2512.0);

        // A tiny region clamps at the maximum zoom.
        controller.fit(WorldRect::new(WorldPoint::new(0, 0), WorldSize::new(4, 4)));
        assert_eq!(controller.zoom_level(), MapViewport::MAX_ZOOM);
    }

    #[test]
    fn test_set_world_point_under_cursor() {
        let mut controller =
            MapViewport::new(LogicalSize::new(1024, 768), WorldSize::new(8192, 8192));

        // Get world coordinates of center of canvas
        let world_coords = controller.canvas_to_world(LogicalPoint::new(512.0, 384.0));

        // Move that world point to upper-left corner of canvas
        controller.set_world_point_under_cursor(world_coords, LogicalPoint::new(100.0, 100.0));

        // Now that world point should appear at (100, 100) on canvas
        let new_world_coords = controller.canvas_to_world(LogicalPoint::new(100.0, 100.0));

        // Should be approximately the same world coordinates (within floating point precision)
        assert!((new_world_coords.x - world_coords.x).abs() < 1.0);
        assert!((new_world_coords.y - world_coords.y).abs() < 1.0);
    }

    #[test]
    fn test_viewport_bounds_display() {
        let bounds = ViewportBounds {
            rect: crate::units::WorldRect::new(
                crate::units::WorldPoint::new(100.5, 200.0),
                crate::units::WorldSize::new(1920.0, 1080.0),
            ),
            zoom_level: 1.5,
        };
        assert_eq!(format!("{}", bounds), "1920x1080@(100.5,200) z:1.50");
    }

    fn make_viewport_at(
        canvas: LogicalSize<u32>,
        tile: WorldSize<u32>,
        world_pos: WorldPoint<f32>,
        zoom: f32,
    ) -> MapViewport {
        let mut vp = MapViewport::new(canvas, tile);
        vp.zoom_level = zoom;
        vp.viewport_position = world_pos;
        vp
    }

    #[test]
    fn test_canvas_rect_non_wrapping() {
        // Simple 1:1 zoom, viewport at origin
        let vp = make_viewport_at(
            LogicalSize::new(100, 100),
            WorldSize::new(500, 500),
            WorldPoint::new(10.0, 10.0),
            1.0,
        );

        let (primary, secondary) = vp
            .canvas_rect_to_world_aabbs(LogicalPoint::new(5.0, 5.0), LogicalPoint::new(20.0, 20.0));
        assert_eq!(secondary, None);
        assert_eq!(primary.min(), WorldPoint::new(15u16, 15u16));
        assert_eq!(primary.max(), WorldPoint::new(30u16, 30u16));
    }

    #[test]
    fn test_canvas_rect_symmetry() {
        let vp = make_viewport_at(
            LogicalSize::new(100, 100),
            WorldSize::new(500, 500),
            WorldPoint::new(10.0, 10.0),
            1.0,
        );

        let (p1, s1) = vp
            .canvas_rect_to_world_aabbs(LogicalPoint::new(5.0, 5.0), LogicalPoint::new(20.0, 20.0));
        let (p2, s2) = vp
            .canvas_rect_to_world_aabbs(LogicalPoint::new(20.0, 20.0), LogicalPoint::new(5.0, 5.0));
        assert_eq!(p1, p2);
        assert_eq!(s1, s2);
    }

    #[test]
    fn test_canvas_rect_y_clamping() {
        // Viewport near top edge so one canvas point maps to negative world Y
        let vp = make_viewport_at(
            LogicalSize::new(100, 100),
            WorldSize::new(500, 500),
            WorldPoint::new(100.0, 2.0),
            1.0,
        );

        let (primary, secondary) = vp.canvas_rect_to_world_aabbs(
            LogicalPoint::new(0.0, -50.0), // maps to world y = 2 - 50 = -48 → clamped to 0
            LogicalPoint::new(10.0, 10.0),
        );
        assert_eq!(secondary, None);
        assert_eq!(primary.min().y, 0u16);
    }

    #[test]
    fn test_canvas_rect_full_width() {
        // Rect wide enough to cover the whole world width
        let tile_w = 500u32;
        let world_w = tile_w * 2; // 1000
        let vp = make_viewport_at(
            LogicalSize::new(2000, 100),
            WorldSize::new(tile_w, 500),
            WorldPoint::new(0.0, 0.0),
            1.0,
        );

        // Canvas [0, 0] → [1000, 10] spans entire world width
        let (primary, secondary) = vp.canvas_rect_to_world_aabbs(
            LogicalPoint::new(0.0, 5.0),
            LogicalPoint::new(world_w as f32, 10.0),
        );
        assert_eq!(secondary, None);
        assert_eq!(primary.min().x, 0u16);
        assert_eq!(primary.max().x, (world_w - 1) as u16);
    }

    #[test]
    fn test_canvas_rect_antimeridian_wrap() {
        let tile_w = 500u32;
        // Position viewport near the right edge so the rect wraps
        let vp = make_viewport_at(
            LogicalSize::new(200, 100),
            WorldSize::new(tile_w, 500),
            WorldPoint::new(990.0, 0.0), // world_width = 1000, so viewport starts at 990
            1.0,
        );

        // Canvas [0, 0] → [20, 10]: world x from 990 to 1010, which wraps to [990,999] + [0,10]
        let (primary, secondary) = vp
            .canvas_rect_to_world_aabbs(LogicalPoint::new(0.0, 0.0), LogicalPoint::new(20.0, 10.0));
        assert!(secondary.is_some(), "expected two AABBs for wrapping rect");
        // Primary should be right segment, secondary the left
        assert!(primary.min().x > secondary.as_ref().unwrap().max().x);
    }

    // --- resolve_pan / is_target_visible tests ---

    fn vp_at(
        canvas: LogicalSize<u32>,
        tile: WorldSize<u32>,
        pos: WorldPoint<f32>,
        zoom: f32,
    ) -> MapViewport {
        make_viewport_at(canvas, tile, pos, zoom)
    }

    fn insets(left: f32, right: f32, top: f32, bottom: f32) -> ViewportInsets {
        ViewportInsets {
            left: Length::new(left),
            right: Length::new(right),
            top: Length::new(top),
            bottom: Length::new(bottom),
        }
    }

    fn no_insets() -> ViewportInsets {
        ViewportInsets::default()
    }

    #[test]
    fn test_resolve_pan_target_inside_no_insets_returns_none() {
        // 1:1 zoom, viewport at origin, target at canvas center → no pan needed
        let vp = vp_at(
            LogicalSize::new(1000, 600),
            WorldSize::new(500, 600),
            WorldPoint::new(0.0, 0.0),
            1.0,
        );
        // canvas center world = (500, 300)
        let result = vp.resolve_pan(PanTarget::Point(WorldPoint::new(500.0, 300.0)), no_insets());
        assert_eq!(result, None);
    }

    #[test]
    fn test_resolve_pan_target_inside_asymmetric_insets_returns_none() {
        // Visible region is [100, 900] x [0, 600]. Target at canvas (500, 300) world → still inside.
        let vp = vp_at(
            LogicalSize::new(1000, 600),
            WorldSize::new(500, 600),
            WorldPoint::new(0.0, 0.0),
            1.0,
        );
        let insets = insets(100.0, 100.0, 0.0, 0.0);
        // world (500, 300) → canvas x = (500 - 0)*1 = 500 → inside [100, 900]
        let result = vp.resolve_pan(PanTarget::Point(WorldPoint::new(500.0, 300.0)), insets);
        assert_eq!(result, None);
    }

    #[test]
    fn test_resolve_pan_target_behind_right_panel_returns_some_visible() {
        // Canvas 1000x600, right panel 300px wide → visible x [0, 700]
        // Target at world x=800 → canvas x 800 > vis_right 700 → not visible
        let vp = vp_at(
            LogicalSize::new(1000, 600),
            WorldSize::new(500, 600),
            WorldPoint::new(0.0, 0.0),
            1.0,
        );
        let insets = insets(0.0, 300.0, 0.0, 0.0);
        let target = PanTarget::Point(WorldPoint::new(800.0, 150.0));
        let new_pos = vp.resolve_pan(target, insets);
        assert!(new_pos.is_some(), "expected a pan to be needed");
        // Verify the returned position actually makes the target visible.
        let mut vp2 = vp;
        vp2.viewport_position = new_pos.unwrap();
        assert!(
            vp2.is_target_visible(target, insets),
            "resolved position should make target visible"
        );
    }

    #[test]
    fn test_resolve_pan_target_fully_off_screen_returns_some() {
        let vp = vp_at(
            LogicalSize::new(1000, 600),
            WorldSize::new(5000, 5000),
            WorldPoint::new(0.0, 0.0),
            1.0,
        );
        // Target at world x=8000, way outside canvas [0, 1000]
        let result = vp.resolve_pan(
            PanTarget::Point(WorldPoint::new(8000.0, 5000.0)),
            no_insets(),
        );
        assert!(result.is_some());
    }

    #[test]
    fn test_resolve_pan_antimeridian_wrap_picks_short_path() {
        // tile=(500, 500), world_width=1000. Viewport at x=990, target at world x=5.
        // Without wrap: canvas_cx = (5-990)*1 = -985 (off left). With wrap: -985+1000 = 15 (visible).
        let vp = vp_at(
            LogicalSize::new(200, 100),
            WorldSize::new(500, 500),
            WorldPoint::new(990.0, 200.0),
            1.0,
        );
        let target = PanTarget::Point(WorldPoint::new(5.0, 250.0));
        // canvas y = (250-200)*1 = 50 → inside [0,100]. canvas x via wrap = 15 → inside [0,200].
        let result = vp.resolve_pan(target, no_insets());
        assert_eq!(result, None, "target should appear visible via wrap");
    }

    #[test]
    fn test_resolve_pan_degenerate_insets_falls_back_to_full_canvas() {
        // Insets sum >= canvas width → degenerate; should produce identical result to zero insets.
        let vp = vp_at(
            LogicalSize::new(200, 200),
            WorldSize::new(500, 500),
            WorldPoint::new(0.0, 0.0),
            1.0,
        );
        let degenerate = insets(300.0, 300.0, 0.0, 0.0);
        let target = PanTarget::Point(WorldPoint::new(100.0, 100.0));
        let pathological = vp.resolve_pan(target, degenerate);
        let fallback = vp.resolve_pan(target, ViewportInsets::default());
        assert_eq!(
            pathological, fallback,
            "degenerate insets should fall back to full-canvas behavior"
        );
    }

    #[test]
    fn test_is_target_visible_agrees_with_resolve_pan() {
        let vp = vp_at(
            LogicalSize::new(1000, 600),
            WorldSize::new(500, 600),
            WorldPoint::new(0.0, 0.0),
            1.0,
        );
        let insets = insets(50.0, 50.0, 0.0, 0.0);

        let cases = [
            PanTarget::Point(WorldPoint::new(500.0, 300.0)), // center — visible
            PanTarget::Point(WorldPoint::new(5.0, 5.0)),     // near top-left — might be hidden
        ];

        for t in cases {
            assert_eq!(
                vp.is_target_visible(t, insets),
                vp.resolve_pan(t, insets).is_none(),
                "is_target_visible and resolve_pan disagree for {:?}",
                t
            );
        }
    }

    #[test]
    fn test_resolve_pan_point_near_edge_with_insets() {
        // Point at canvas (5, 5) but top/left insets are 100px → outside visible region.
        let vp = vp_at(
            LogicalSize::new(400, 400),
            WorldSize::new(500, 500),
            WorldPoint::new(0.0, 0.0),
            1.0,
        );
        let insets = insets(100.0, 0.0, 100.0, 0.0);
        // world (5, 5) → canvas x = 5 < vis_left=100 → not visible
        let result = vp.resolve_pan(PanTarget::Point(WorldPoint::new(5.0, 5.0)), insets);
        assert!(result.is_some());
    }

    #[test]
    fn zoom_to_centers_the_target_in_the_region_the_insets_leave() {
        let mut vp = MapViewport::new(LogicalSize::new(1000, 500), WorldSize::new(8192, 8192));

        // The left inset covers half the canvas, so the target is at x = 750.
        vp.zoom_to(
            WorldPoint::new(4000.0, 4000.0),
            0.5,
            insets(500.0, 0.0, 0.0, 0.0),
        );
        assert_eq!(vp.zoom_level(), 0.5);
        let center = vp.canvas_to_world(LogicalPoint::new(750.0, 250.0));
        assert_eq!(center, WorldPoint::new(4000.0, 4000.0));

        // A zoom past the limit stops at the limit.
        vp.zoom_to(WorldPoint::new(4000.0, 4000.0), 10.0, no_insets());
        assert_eq!(vp.zoom_level(), MapViewport::MAX_ZOOM);
    }

    #[test]
    fn frame_fits_the_area_in_the_region_the_insets_leave() {
        let mut vp = MapViewport::new(LogicalSize::new(1000, 500), WorldSize::new(8192, 8192));
        let rect = WorldRect::new(
            WorldPoint::new(3500.0, 3900.0),
            WorldSize::new(1000.0, 200.0),
        );

        // The free region is 500 wide, and the area is 1000 wide.
        vp.frame(rect, insets(500.0, 0.0, 0.0, 0.0), 1.0);
        assert_eq!(vp.zoom_level(), 0.5 * (1.0 - 2.0 * FRAME_MARGIN));
        let center = vp.canvas_to_world(LogicalPoint::new(750.0, 250.0));
        assert_eq!(center, WorldPoint::new(4000.0, 4000.0));

        // An area wider than the free region at the farthest zoom does not fit.
        let wide = WorldRect::new(WorldPoint::new(0.0, 0.0), WorldSize::new(12000.0, 10.0));
        assert!(vp.can_frame(rect, insets(500.0, 0.0, 0.0, 0.0)));
        assert!(!vp.can_frame(wide, insets(500.0, 0.0, 0.0, 0.0)));

        // A small area stops at the most zoom that the caller gives.
        let small = WorldRect::new(WorldPoint::new(4000.0, 4000.0), WorldSize::new(1.0, 1.0));
        vp.frame(small, no_insets(), 0.4);
        assert_eq!(vp.zoom_level(), 0.4);
    }

    #[test]
    fn test_pan_accumulates_subpixel_deltas() {
        let canvas_size = LogicalSize::new(200, 100);
        let tile_size = WorldSize::new(200, 100);
        let mut viewport = MapViewport::new(canvas_size, tile_size);

        let initial = viewport.viewport_bounds();

        for _ in 0..10 {
            viewport.pan_by(WorldPoint::new(0.1, 0.0));
        }

        let moved = viewport.viewport_bounds();
        let panned = moved.rect.origin.x - initial.rect.origin.x;
        assert!((panned - 1.0).abs() < 1e-4, "{panned}");
    }
}
