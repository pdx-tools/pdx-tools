#[cfg(feature = "bundle")]
mod bundle;
mod color;
mod hash;
mod land_extent;
mod loc_arrays;
mod main_body;
mod pixel;
mod units;
mod viewport;
mod world;

#[cfg(feature = "render")]
mod error;
#[cfg(feature = "render")]
mod frame_tracker;
#[cfg(feature = "render")]
mod image;
#[cfg(feature = "interaction")]
mod interaction;
#[cfg(feature = "render")]
pub mod layers;
#[cfg(feature = "render")]
mod renderer;

#[cfg(feature = "bundle")]
pub use bundle::{
    BUNDLE_WINDOW_LOG_MAX, BundleMap, MapBundle, MapBundleError, TILES_ENTRY, WORLD_METADATA_ENTRY,
    WorldMetadata,
};
pub use color::GpuColor;
pub use land_extent::{enclosing_extent, main_land_extent};
pub use loc_arrays::*;
pub use main_body::MainBody;
pub use pixel::{R16, R16Palette, R16SecondaryMap, Rgb};
pub use units::*;
pub use viewport::{JumpZoom, MapViewport, PanTarget, ViewportBounds, ViewportInsets, ZoomLevels};
pub use world::{
    Aabb, BorderLine, Hemisphere, InvalidTiles, LocationBitset, SpatialIndex, SpatialIndexBuilder,
    TopologyIndex, World, WorldBorders, WorldRows, WorldTiles,
};

#[cfg(feature = "render")]
pub use error::{RenderError, RenderErrorKind, SurfaceError};
#[cfg(feature = "render")]
pub use image::{Strip, StripPlan};
#[cfg(feature = "interaction")]
pub use interaction::{
    CameraView, Clock, InteractionController, KeyboardKey, MouseButton, default_clock,
};
#[cfg(feature = "render")]
pub use renderer::{
    GpuContext, GpuSurfaceContext, GpuWorldTiles, LayerId, MapTheme, QueuedWorkFuture, RenderLayer,
    ScreenshotRenderer, SurfaceMapRenderer,
};
#[cfg(all(feature = "render", not(target_family = "wasm")))]
pub use renderer::{HeadlessMapRenderer, PdxBufferView};
#[cfg(feature = "render")]
pub use wgpu;

/// Canvas dimensions with a logical size and scale factor.
///
/// Helper type bundling logical size and scale factor.
/// Used by WASM bindings and platform integration layers for convenience.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CanvasDimensions {
    size: LogicalSize<u32>,
    scale_factor: f32,
}

impl CanvasDimensions {
    /// Create a new CanvasDimensions from a logical size.
    pub fn new(width: u32, height: u32, scale_factor: f32) -> Self {
        Self {
            size: LogicalSize::new(width, height),
            scale_factor,
        }
    }

    pub fn scale_factor(&self) -> f32 {
        self.scale_factor
    }

    pub fn logical_size(&self) -> LogicalSize<u32> {
        self.size
    }

    pub fn physical_size(&self) -> PhysicalSize<u32> {
        self.size.to_physical(self.scale_factor)
    }
}

impl std::fmt::Display for CanvasDimensions {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let physical = self.physical_size();
        write!(
            f,
            "{}x{} @ {:.2}x = {}x{}",
            self.size.width, self.size.height, self.scale_factor, physical.width, physical.height
        )
    }
}
