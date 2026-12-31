use bytemuck::{Pod, Zeroable};
use std::collections::HashMap;
use std::fmt;
use std::iter;
use std::sync::{Arc, Mutex};
use wgpu::SurfaceTarget;

use crate::error::{RenderError, SurfaceError};
use crate::frame_tracker::FrameTracker;
use crate::{
    GpuColor, HemisphereSize, LocationArrays, LocationFlags, PhysicalSize, ViewportBounds,
    WorldTiles,
};

#[cfg(not(target_family = "wasm"))]
mod headless;
#[cfg(not(target_family = "wasm"))]
pub use headless::{HeadlessMapRenderer, PdxBufferView};

/// A drawable layer that can be composed into the main map render pass.
///
/// A layer shows the same picture for the same view and render target: a
/// surface renderer draws a new frame only when its own state changes.
pub trait RenderLayer: wgpu::WasmNotSendSync {
    /// Called when the render target is resized so layers can recreate GPU state
    fn resize(&mut self, _config: &wgpu::SurfaceConfiguration, _device: &wgpu::Device) {}

    /// Called before a frame of `viewport` renders, to upload its data to the GPU
    fn update(&mut self, _queue: &wgpu::Queue, _viewport: &ViewportBounds) {}

    /// Record draw commands for this layer
    fn draw(
        &self,
        pass: &mut wgpu::RenderPass<'_>,
        viewport: &ViewportBounds,
        size: PhysicalSize<u32>,
    );
}

/// Opaque handle to identify a layer
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct LayerId(u32);

struct LayerEntry {
    id: LayerId,
    layer: Box<dyn RenderLayer>,
    visible: bool,
}

impl LayerEntry {
    fn new(id: LayerId, layer: impl RenderLayer + 'static) -> Self {
        Self {
            id,
            layer: Box::new(layer),
            visible: true, // Default to visible
        }
    }
}

/// Leaves out the layer: `Debug` as a supertrait of [`RenderLayer`] would keep
/// the formatting code of every layer, and of wgpu, in the wasm.
impl fmt::Debug for LayerEntry {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("LayerEntry")
            .field("id", &self.id)
            .field("visible", &self.visible)
            .finish_non_exhaustive()
    }
}

/// The largest texture dimension to ask of a GPU. WebGL2 can have less.
const MAX_TEXTURE_DIMENSION: u32 = 8192;

/// Width of the textures that hold data arrays: the world tiles and the
/// locations. Shaders find texel `i` at `(i % W, i / W)`, so this must match
/// `DATA_WIDTH` in the shaders. Storage buffers would be simpler, but
/// WebGL2 has none.
const DATA_TEXTURE_WIDTH: u32 = 4096;

/// A texture of `format` that holds at least `texels` texels. Its height is
/// capped by the texture size limit, so it holds at most 32M texels: world
/// tiles of 128 MiB, where EU5 needs 11 MiB.
fn data_texture(
    device: &wgpu::Device,
    label: &str,
    format: wgpu::TextureFormat,
    texels: usize,
) -> wgpu::Texture {
    let rows = (texels as u32).div_ceil(DATA_TEXTURE_WIDTH).max(1);
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width: DATA_TEXTURE_WIDTH,
            height: rows,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
        texture_binding_view_dimension: None,
    })
}

/// Write `words` to the start of a data texture of `N` words a texel: the
/// whole rows, then the part of the last row
fn write_data_texture<const N: usize>(queue: &wgpu::Queue, texture: &wgpu::Texture, words: &[u32]) {
    let row_words = DATA_TEXTURE_WIDTH as usize * N;
    let (whole, rest) = words.split_at(words.len() / row_words * row_words);
    let write = |data: &[u32], y: u32, height: u32| {
        if data.is_empty() {
            return;
        }
        let width = (data.len() / N) as u32 / height;
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture,
                mip_level: 0,
                origin: wgpu::Origin3d { x: 0, y, z: 0 },
                aspect: wgpu::TextureAspect::All,
            },
            bytemuck::cast_slice(data),
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * N as u32 * 4),
                rows_per_image: Some(height),
            },
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
    };
    let rows = (whole.len() / row_words) as u32;
    write(whole, 0, rows.max(1));
    write(rest, rows, 1);
}

/// The location index of every pixel of one world on the GPU, as
/// [`WorldTiles`] hold it. Cloning is cheap: the clone shares the texture.
#[derive(Debug, Clone)]
pub struct GpuWorldTiles {
    view: wgpu::TextureView,
    hemisphere: HemisphereSize<u32>,
}

impl GpuWorldTiles {
    pub fn hemisphere_size(&self) -> HemisphereSize<u32> {
        self.hemisphere
    }
}

/// Rendering configuration - constants and user-configurable options
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct RenderConfig {
    hemisphere: HemisphereSize<u32>,

    pub enable_location_borders: bool,
    pub enable_owner_borders: bool,
    pub enable_region_borders: bool,
    /// The zoom from which borders have their full strength
    pub close_zoom: f32,
    pub interaction_mask: LocationFlags,
    pub theme: Option<MapTheme>,
}

/// The colors of the page around the map. Without a theme, water keeps each
/// location's own color, dimmed colors go into a dark band, and the stroke of
/// the pick is white, then black.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MapTheme {
    /// The page the map is printed on. Dimmed colors fade toward it, by day
    /// or by night, and it is the inner stroke of the pick.
    pub paper: GpuColor,
    /// The outer stroke of the pick
    pub ink: GpuColor,
    /// One color in place of [`GpuColor::WATER`], the color of water that
    /// nothing else fills. A lake painted in the color of the country
    /// around it keeps that color.
    pub sea: GpuColor,
}

impl RenderConfig {
    /// Create a new render configuration
    pub(crate) fn new(hemisphere: HemisphereSize<u32>) -> Self {
        Self {
            hemisphere,
            enable_location_borders: true,
            enable_owner_borders: true,
            enable_region_borders: true,
            close_zoom: 1.0,
            interaction_mask: LocationFlags::INTERACTION,
            theme: None,
        }
    }

    fn disable_interactions(&mut self) {
        self.interaction_mask = LocationFlags::empty();
    }

    fn set_interaction_mask(&mut self, mask: LocationFlags) {
        self.interaction_mask =
            LocationFlags::from_bits(mask.bits() & LocationFlags::INTERACTION.bits());
    }

    /// Get the hemisphere size
    pub fn hemisphere_size(&self) -> HemisphereSize<u32> {
        self.hemisphere
    }
}

/// Uniforms for the resolve pass: the map geometry
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
struct ResolveUniforms {
    tile_width: u32,
    tile_height: u32,
    // In world pixels. Whole numbers, unless the view is upscaled.
    view_x: f32,
    view_y: f32,

    view_width: f32,
    view_height: f32,
    surface_width: u32,
    surface_height: u32,

    guard_band_x: u32,
    guard_band_y: u32,
    _pad0: u32,
    _pad1: u32,
}

/// Physical pixels the resolved target extends past the output on each
/// side. The shade pass reads neighbors of edge pixels from this band, so
/// borders continue across the seams of tiled renders and do not pop at
/// the screen edge while panning. It holds the furthest edge that the shader
/// looks for, or a seam would cut the band or the stroke along that edge.
///
/// This is the upper limit. [`GuardBand`] shrinks it on an axis where the
/// output is near the largest texture of the GPU, down to zero at the limit.
pub(crate) const GUARD_BAND: u32 = MAX_EDGE_REACH;

/// Uniforms for the shade pass: the appearance
#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
struct ShadeUniforms {
    surface_width: u32,
    surface_height: u32,
    enable_location_borders: u32,
    enable_owner_borders: u32,

    interaction_mask: u32,
    stripe_width: f32,
    stripe_phase_x: f32,
    stripe_phase_y: f32,

    location_border_radius: u32,
    owner_border_radius: u32,
    owner_glow_radius: u32,
    // Strength of the owner border, coast, and impassable edge darkening
    edge_strength: f32,

    // Strength of the location border darkening
    location_edge_strength: f32,
    guard_band_x: u32,
    guard_band_y: u32,
    // How far the enabled borders, the pick's stroke and the bands reach from
    // an edge: 0 without any of them, and at most `MAX_EDGE_REACH`
    edge_reach: u32,

    // The theme sea, packed, or 0 to keep each water location's color
    sea_color: u32,
    // The water color the theme sea replaces
    water_color: u32,
    // The paper, packed, or 0 to dim into the dark band and stroke in black
    paper_color: u32,
    // The ink, packed, or 0 for white
    ink_color: u32,

    // Width in physical pixels of the ink stroke on the edge of the pick
    pick_ink_radius: u32,
    // Width in physical pixels of the paper stroke inside the ink
    pick_paper_radius: u32,
    enable_region_borders: u32,
    // How far the band of a banded location reaches from the edge, or 0 when
    // no location has one
    band_radius: u32,
}

/// Border widths in logical pixels, at the zoom of a close view. The owner border is a thin
/// line: at two pixels a side, small countries were mostly border. The
/// wider light band inside it carries the weight of the frontier.
const LOCATION_BORDER_WIDTH: f32 = 1.0;
const OWNER_BORDER_WIDTH: f32 = 1.0;
/// Logical width of the light band inside an owner border
const OWNER_GLOW_WIDTH: f32 = 2.0;
/// Logical width of a band, measured from the frontier. The owner border, when
/// shown, covers its outer pixel. Unlike a border, a band does not get thinner
/// when the map is zoomed out.
const BAND_WIDTH: f32 = 5.0;
/// The furthest an edge is looked for, in physical pixels. A wider border is
/// cut there. The edge passes in edges.wgsl store a distance in 4 bits, and
/// the last value means no edge.
const MAX_EDGE_REACH: u32 = 15;
/// Logical widths of the pick's double stroke: ink on its edge, then paper
/// inside it, so the pick reads on any fill and any neighbor
const PICK_INK_WIDTH: f32 = 1.5;
const PICK_PAPER_WIDTH: f32 = 1.5;
/// Logical width of a stripe and its gap, in a close view and further out
const STRIPE_WIDTH: f32 = 8.0;

/// Strength of the border darkening. `closeness` is the zoom divided by that
/// of a close view, see [`ZoomLevels::close`](crate::ZoomLevels::close).
///
/// Zoomed out, borders are one pixel wide and dense, so full-strength
/// lines darken the whole map. The strength eases from 1 in a close view to 0.6
/// at the smallest zoom, in the same spirit as the border radius.
fn edge_strength(closeness: f32) -> f32 {
    0.6 + 0.4 * closeness.clamp(0.0, 1.0)
}

/// Strength of the location border darkening.
///
/// Zoomed out, the location grid is texture, not information, so it fades
/// faster than the political borders: from 1 in a close view to 0.3
/// at the smallest zoom.
fn location_edge_strength(closeness: f32) -> f32 {
    0.3 + 0.7 * closeness.clamp(0.0, 1.0)
}

/// Physical pixel radius of a border.
///
/// In a close view and closer the border keeps its logical width. When zoomed out
/// it shrinks with the map so thick borders do not dominate the view, but
/// never below one logical pixel.
fn border_radius(logical_width: f32, closeness: f32, scale_factor: f32) -> u32 {
    let logical = (logical_width * closeness.min(1.0)).max(1.0);
    ((logical * scale_factor).round() as u32).max(1)
}

impl ShadeUniforms {
    fn new(
        config: &RenderConfig,
        bounds: ViewportBounds,
        size: PhysicalSize<u32>,
        band: GuardBand,
        edge_data: &EdgeData,
    ) -> Self {
        // Physical pixels per world pixel on each axis
        let px_scale_x = size.width as f32 / bounds.rect.size.width.max(1.0);
        let px_scale_y = size.height as f32 / bounds.rect.size.height.max(1.0);

        // The zoom level is logical pixels per world pixel, so the ratio to
        // the physical scale recovers the display scale factor. Deriving it
        // here keeps the shade pass correct for any surface size, including
        // screenshot and headless targets.
        let scale_factor = if bounds.zoom_level > 0.0 {
            px_scale_x / bounds.zoom_level
        } else {
            1.0
        };

        let closeness = bounds.zoom_level / config.close_zoom;
        let radius = |width| border_radius(width, closeness, scale_factor);
        let location_border_radius = radius(LOCATION_BORDER_WIDTH);
        let owner_border_radius = radius(OWNER_BORDER_WIDTH);
        let owner_glow_radius = radius(OWNER_GLOW_WIDTH);
        let pick_ink_radius = radius(PICK_INK_WIDTH);
        let pick_paper_radius = radius(PICK_PAPER_WIDTH);
        let band_radius = if edge_data.has_bands {
            ((BAND_WIDTH * scale_factor).round() as u32).min(MAX_EDGE_REACH)
        } else {
            0
        };
        let enable_region_borders = config.enable_region_borders && edge_data.has_regions;
        let reach = |enabled, radius| if enabled { radius } else { 0 };
        let stroked = LocationFlags::PICKED.union(LocationFlags::FOCUSED);
        let edge_reach = reach(
            config.enable_location_borders || enable_region_borders,
            location_border_radius,
        )
        .max(reach(
            config.enable_owner_borders,
            owner_border_radius + owner_glow_radius,
        ))
        .max(band_radius)
        .max(reach(
            config.interaction_mask.intersection(stroked) != LocationFlags::empty(),
            pick_ink_radius + pick_paper_radius,
        ))
        .min(MAX_EDGE_REACH);
        // A packed color has its alpha byte set, so zero is free to mean no
        // theme
        let [paper_color, ink_color, sea_color] = config.theme.map_or([0; 3], |theme| {
            [theme.paper, theme.ink, theme.sea].map(GpuColor::packed)
        });

        Self {
            surface_width: size.width,
            surface_height: size.height,
            enable_location_borders: config.enable_location_borders as u32,
            enable_owner_borders: config.enable_owner_borders as u32,
            interaction_mask: config.interaction_mask.bits(),
            // Closer, stripes grow with the square root of the zoom: enough
            // to stay a pattern on the land and not a fine hatch, not so much
            // that a small location shows a band or two
            stripe_width: STRIPE_WIDTH * closeness.max(1.0).sqrt() * scale_factor,
            stripe_phase_x: bounds.rect.origin.x * px_scale_x,
            stripe_phase_y: bounds.rect.origin.y * px_scale_y,
            location_border_radius,
            owner_border_radius,
            owner_glow_radius,
            edge_strength: edge_strength(closeness),
            location_edge_strength: location_edge_strength(closeness),
            guard_band_x: band.x,
            guard_band_y: band.y,
            edge_reach,
            sea_color,
            water_color: GpuColor::WATER.packed(),
            paper_color,
            ink_color,
            pick_ink_radius,
            pick_paper_radius,
            enable_region_borders: enable_region_borders as u32,
            band_radius,
        }
    }
}

/// Format of the offscreen targets: a location index, or 4 bits for each kind
/// of edge
const RESOLVED_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::R16Uint;

/// Core GPU resources shared across rendering components
#[derive(Debug, Clone)]
struct GpuResources {
    device: wgpu::Device,
    queue: wgpu::Queue,
    adapter: wgpu::Adapter,
}

/// GPU context containing all initialized GPU resources for map rendering
#[derive(Debug, Clone)]
pub struct GpuContext {
    gpu: GpuResources,
    instance: wgpu::Instance,
    pipelines: MapPipelines,
}

impl GpuContext {
    /// Open the GPU for headless rendering.
    ///
    /// Outside browsers, wgpu starts the driver before its futures return, so
    /// this blocks the thread that polls it.
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.gpu.acquire", skip_all, level = "info")
    )]
    pub async fn new() -> Result<Self, RenderError> {
        let instance = Self::create_instance();
        let adapter = Self::request_adapter(&instance, None).await?;
        Self::from_instance_and_adapter(instance, adapter).await
    }

    /// Upload the tiles of a world
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.gpu.upload-tiles", skip_all, level = "debug")
    )]
    pub fn upload_world_tiles(&self, tiles: &WorldTiles) -> GpuWorldTiles {
        let words = tiles.words();
        let texture = data_texture(
            &self.gpu.device,
            "World Tiles",
            wgpu::TextureFormat::R32Uint,
            words.len(),
        );
        write_data_texture::<1>(&self.gpu.queue, &texture, words);
        GpuWorldTiles {
            view: texture.create_view(&wgpu::TextureViewDescriptor::default()),
            hemisphere: tiles.hemisphere_size(),
        }
    }

    /// The largest width and height a render target can have
    pub fn max_texture_dimension(&self) -> u32 {
        self.gpu.device.limits().max_texture_dimension_2d
    }

    /// Create a new GPU instance
    pub fn create_instance() -> wgpu::Instance {
        // Use DX12 backend on Windows as it seems less susceptible to
        // swap-chain issues. and DX12 will become the default on windows
        // someday: https://github.com/gfx-rs/wgpu/issues/2719
        #[cfg(target_os = "windows")]
        let backends = wgpu::Backends::DX12;
        #[cfg(not(target_os = "windows"))]
        let backends = if cfg!(all(target_family = "wasm", feature = "webgl")) {
            wgpu::Backends::GL
        } else {
            wgpu::Backends::all()
        };
        wgpu::Instance::new(wgpu::InstanceDescriptor {
            // WGPU_BACKEND picks another, such as gl to run the tests on
            // the OpenGL ES backend that WebGL2 shares its shaders with
            backends: backends.with_env(),
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        })
    }

    /// Request a GPU adapter
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.gpu.request-adapter", skip_all, level = "debug")
    )]
    async fn request_adapter(
        instance: &wgpu::Instance,
        surface: Option<&wgpu::Surface<'_>>,
    ) -> Result<wgpu::Adapter, RenderError> {
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: surface,
                force_fallback_adapter: false,
                apply_limit_buckets: false,
            })
            .await?;

        Ok(adapter)
    }

    /// Initialize GPU device, adapter, buffers, and pipelines from an adapter
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.gpu.construct", skip_all, level = "info")
    )]
    async fn from_instance_and_adapter(
        instance: wgpu::Instance,
        adapter: wgpu::Adapter,
    ) -> Result<Self, RenderError> {
        // Ask for the limits of WebGL2 but for the texture size, so that a
        // native test fails when a change leans on more than WebGL2 offers.
        // Browsers raise requests below the WebGPU defaults to the defaults.
        // A GPU that cannot hold the data textures has no device.
        let limits = wgpu::Limits {
            max_texture_dimension_2d: adapter
                .limits()
                .max_texture_dimension_2d
                .clamp(DATA_TEXTURE_WIDTH, MAX_TEXTURE_DIMENSION),
            ..wgpu::Limits::downlevel_webgl2_defaults()
        };

        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                required_limits: limits,
                ..Default::default()
            })
            .await?;

        // Create GPU resources
        let gpu = GpuResources {
            device: device.clone(),
            queue: queue.clone(),
            adapter: adapter.clone(),
        };

        Ok(GpuContext {
            pipelines: MapPipelines::new(&gpu.device),
            gpu,
            instance,
        })
    }

    /// Create a new surface using the existing GPU instance
    pub fn create_surface(
        &self,
        target: SurfaceTarget<'static>,
    ) -> Result<wgpu::Surface<'static>, RenderError> {
        Ok(self.instance.create_surface(target)?)
    }

    /// Build a surface configuration for a target surface and physical size
    pub fn surface_config_for_surface(
        &self,
        surface: &wgpu::Surface<'static>,
        size: PhysicalSize<u32>,
    ) -> wgpu::SurfaceConfiguration {
        let surface_caps = surface.get_capabilities(&self.gpu.adapter);

        wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format: choose_texture_format(&surface_caps.formats),
            width: size.width,
            height: size.height,
            present_mode: choose_present_mode(&surface_caps.present_modes),
            alpha_mode: surface_caps.alpha_modes[0],
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
            color_space: wgpu::SurfaceColorSpace::Auto,
        }
    }
}

#[derive(Debug)]
pub struct GpuSurfaceContext {
    core: GpuContext,
    surface: wgpu::Surface<'static>,
}

impl GpuSurfaceContext {
    /// Create a new GPU surface context for rendering to a surface
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.gpu.new-surface", skip_all, level = "info")
    )]
    pub async fn new(surface: impl Into<SurfaceTarget<'static>>) -> Result<Self, RenderError> {
        let instance = GpuContext::create_instance();
        let surface = instance.create_surface(surface)?;
        let adapter = GpuContext::request_adapter(&instance, Some(&surface)).await?;
        let core = GpuContext::from_instance_and_adapter(instance, adapter).await?;
        Ok(GpuSurfaceContext { core, surface })
    }

    /// Upload the tiles of a world
    pub fn upload_world_tiles(&self, tiles: &WorldTiles) -> GpuWorldTiles {
        self.core.upload_world_tiles(tiles)
    }

    pub fn as_ref(&self) -> GpuSurfaceContextRef<'_> {
        GpuSurfaceContextRef {
            core: &self.core,
            surface: &self.surface,
        }
    }
}

#[derive(Debug)]
pub struct GpuSurfaceContextRef<'a> {
    core: &'a GpuContext,
    surface: &'a wgpu::Surface<'static>,
}

impl<'a> GpuSurfaceContextRef<'a> {
    /// Get surface configuration for the given physical size
    pub fn surface_config(&self, size: PhysicalSize<u32>) -> wgpu::SurfaceConfiguration {
        self.core.surface_config_for_surface(self.surface, size)
    }
}

/// GPU resource container - owns the world tiles and the location data
#[derive(Debug, Clone)]
pub(crate) struct MapResources {
    world: GpuWorldTiles,

    // One texel a location: the primary, border and secondary colors and
    // the state flags
    locations: wgpu::Texture,

    // What `locations` says of edges. A clone shares the texture, so it must
    // also see what was last written there.
    edge_data: Arc<Mutex<Arc<EdgeData>>>,

    // Incremented when the texture is reallocated so renderers rebuild their
    // bind groups
    generation: u64,
}

/// What the location data says of edges
#[derive(Debug, Default)]
struct EdgeData {
    /// The border color of each location, and its flags for terrain and the
    /// pick: all that `fs_edges` reads of a location. The rest of the location
    /// data only changes the shade pass.
    columns: Vec<(crate::GpuColor, LocationFlags)>,
    has_regions: bool,
    has_bands: bool,
}

impl EdgeData {
    fn new(arrays: &LocationArrays) -> Self {
        let buffers = arrays.buffers();
        let flags = buffers.state_flags();
        let read = LocationFlags::TERRAIN.union(LocationFlags::PICKED);
        let edge_flags = flags.iter().map(|flags| flags.intersection(read));
        Self {
            columns: iter::zip(buffers.border_colors().iter().copied(), edge_flags).collect(),
            has_regions: flags.iter().any(|flags| flags.region() != 0),
            has_bands: flags
                .iter()
                .any(|flags| flags.contains(LocationFlags::BANDED)),
        }
    }
}

impl MapResources {
    /// Create new map resources for a world
    pub fn new(ctx: &GpuContext, world: GpuWorldTiles) -> Self {
        Self {
            world,
            locations: Self::location_texture(&ctx.gpu.device, 1),
            edge_data: Arc::default(),
            generation: 0,
        }
    }

    /// Upload the location arrays
    pub fn update(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, arrays: &LocationArrays) {
        let locations = arrays.len();
        let size = self.locations.size();
        if locations > (size.width * size.height) as usize {
            self.locations = Self::location_texture(device, locations);
            // Clones keep the old texture, and so the old edges
            self.edge_data = Arc::default();
            self.generation += 1;
        }

        let buffers = arrays.buffers();
        let words = bytemuck::cast_slice::<crate::GpuColor, u32>;
        let primary = words(buffers.primary_colors());
        let border = words(buffers.border_colors());
        let secondary = words(buffers.secondary_colors());
        let states = bytemuck::cast_slice::<LocationFlags, u32>(buffers.state_flags());
        let mut texels = Vec::with_capacity(locations * 4);
        for i in 0..locations {
            texels.extend_from_slice(&[primary[i], border[i], secondary[i], states[i]]);
        }
        write_data_texture::<4>(queue, &self.locations, &texels);
        *self.edge_data.lock().unwrap() = Arc::new(EdgeData::new(arrays));
    }

    fn location_texture(device: &wgpu::Device, locations: usize) -> wgpu::Texture {
        data_texture(
            device,
            "Locations",
            wgpu::TextureFormat::Rgba32Uint,
            locations,
        )
    }
}

/// Shader modules and bind group layouts for the map passes.
/// Shared between renderers that use the same device.
#[derive(Debug, Clone)]
struct MapPipelines {
    resolve_layout: wgpu::BindGroupLayout,
    resolve_pipeline: wgpu::RenderPipeline,
    /// The resolve pass for a view where a world pixel covers more than one
    /// output pixel
    upscale_pipeline: wgpu::RenderPipeline,
    edges_pipeline: wgpu::RenderPipeline,
    edge_rows_pipeline: wgpu::RenderPipeline,
    shade_shader: wgpu::ShaderModule,
    /// Layout of the edge and shade passes
    shade_layout: wgpu::BindGroupLayout,
}

impl MapPipelines {
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.map-shader.compile", skip_all, level = "debug")
    )]
    fn new(device: &wgpu::Device) -> Self {
        let resolve_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Map Resolve Shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("./shaders/resolve.wgsl").into()),
        });
        let shade_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Map Shade Shader"),
            source: wgpu::ShaderSource::Wgsl(
                concat!(
                    include_str!("./shaders/shade.wgsl"),
                    include_str!("./shaders/edges.wgsl")
                )
                .into(),
            ),
        });

        let resolve_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Map Resolve Bind Group Layout"),
            entries: &[
                // Binding 0: World tiles
                uint_texture_entry(0),
                // Binding 2: Resolve uniforms
                uniform_entry(2),
            ],
        });

        let shade_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Map Shade Bind Group Layout"),
            entries: &[
                // Binding 0: Resolved location index texture
                uint_texture_entry(0),
                // Binding 1: Shade uniforms
                uniform_entry(1),
                // Binding 2: Location data
                uint_texture_entry(2),
                // Binding 3: What the pass before wrote
                uint_texture_entry(3),
            ],
        });

        // The format of the offscreen targets never changes, so their
        // pipelines are built once
        let offscreen_pipeline = |label, shader, entry, layout| {
            fullscreen_pipeline(device, label, shader, entry, layout, RESOLVED_FORMAT)
        };
        let resolve_pipeline =
            |label, entry| offscreen_pipeline(label, &resolve_shader, entry, &resolve_layout);
        let edge_pipeline =
            |label, entry| offscreen_pipeline(label, &shade_shader, entry, &shade_layout);

        Self {
            resolve_pipeline: resolve_pipeline("Map Resolve Pipeline", "fs_main"),
            upscale_pipeline: resolve_pipeline("Map Upscale Pipeline", "fs_upscale"),
            edges_pipeline: edge_pipeline("Map Edges Pipeline", "fs_edges"),
            edge_rows_pipeline: edge_pipeline("Map Edge Rows Pipeline", "fs_edge_rows"),
            resolve_layout,
            shade_shader,
            shade_layout,
        }
    }
}

fn uint_texture_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Uint,
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

fn uniform_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

/// Create a fullscreen triangle pipeline for a shader with a `vs_main` entry
/// point and the fragment entry point `fragment`
fn fullscreen_pipeline(
    device: &wgpu::Device,
    label: &str,
    shader: &wgpu::ShaderModule,
    fragment: &str,
    layout: &wgpu::BindGroupLayout,
    format: wgpu::TextureFormat,
) -> wgpu::RenderPipeline {
    // Integer formats do not support blending
    let blend = if format.sample_type(None, None)
        == Some(wgpu::TextureSampleType::Float { filterable: true })
        || format.sample_type(None, None)
            == Some(wgpu::TextureSampleType::Float { filterable: false })
    {
        Some(wgpu::BlendState::REPLACE)
    } else {
        None
    };
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some(label),
        bind_group_layouts: &[Some(layout)],
        immediate_size: 0,
    });

    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some(label),
        layout: Some(&pipeline_layout),
        vertex: wgpu::VertexState {
            module: shader,
            entry_point: Some("vs_main"),
            buffers: &[],
            compilation_options: Default::default(),
        },
        fragment: Some(wgpu::FragmentState {
            module: shader,
            entry_point: Some(fragment),
            targets: &[Some(wgpu::ColorTargetState {
                format,
                blend,
                write_mask: wgpu::ColorWrites::ALL,
            })],
            compilation_options: Default::default(),
        }),
        primitive: wgpu::PrimitiveState {
            topology: wgpu::PrimitiveTopology::TriangleList,
            strip_index_format: None,
            front_face: wgpu::FrontFace::Ccw,
            cull_mode: None,
            polygon_mode: wgpu::PolygonMode::Fill,
            unclipped_depth: false,
            conservative: false,
        },
        depth_stencil: None,
        multisample: wgpu::MultisampleState {
            count: 1,
            mask: !0,
            alpha_to_coverage_enabled: false,
        },
        multiview_mask: None,
        cache: None,
    })
}

/// All that the resolve and edge passes read. While it stays the same, so
/// does what they write. The world is not here, as a renderer only ever draws
/// one. Nor is the choice of resolve pipeline, as it follows from the view and
/// surface widths in `resolve`.
#[derive(Debug)]
struct OffscreenInputs {
    resolve: ResolveUniforms,
    edge_reach: u32,
    edge_data: Arc<EdgeData>,
}

impl PartialEq for OffscreenInputs {
    fn eq(&self, other: &Self) -> bool {
        self.resolve == other.resolve
            && self.edge_reach == other.edge_reach
            && self.edge_data.columns == other.edge_data.columns
    }
}

/// The targets that the passes before the shade pass write. Sized to the
/// render target plus the guard band.
#[derive(Debug)]
struct ResolvedTarget {
    /// What the targets were last drawn from
    drawn: Option<OffscreenInputs>,
    /// Output size, without the guard band
    size: PhysicalSize<u32>,
    /// Location index of each pixel
    locations: wgpu::TextureView,
    /// The kinds of edge that each pixel touches
    edges: wgpu::TextureView,
    /// The distances from each pixel to the nearest edges in its row
    edge_rows: wgpu::TextureView,
}

impl ResolvedTarget {
    fn new(device: &wgpu::Device, size: PhysicalSize<u32>, band: GuardBand) -> Self {
        let target = |label| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d {
                        width: size.width.max(1) + band.x * 2,
                        height: size.height.max(1) + band.y * 2,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: RESOLVED_FORMAT,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                        | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                    texture_binding_view_dimension: None,
                })
                .create_view(&wgpu::TextureViewDescriptor::default())
        };
        Self {
            drawn: None,
            size,
            locations: target("Resolved Location Texture"),
            edges: target("Edges Texture"),
            edge_rows: target("Edge Rows Texture"),
        }
    }
}

/// The guard band on each axis that fits around an output.
///
/// The resolved target grows by the band on each side, so an axis near the
/// largest texture of the GPU uses a smaller band to stay inside it. Each
/// axis has its own band, so a tall, narrow strip keeps the full band at
/// its left and right.
#[derive(Debug, Clone, Copy)]
struct GuardBand {
    x: u32,
    y: u32,
}

impl GuardBand {
    fn around(size: PhysicalSize<u32>, max_texture: u32) -> Self {
        let fit = |length: u32| GUARD_BAND.min(max_texture.saturating_sub(length.max(1)) / 2);
        Self {
            x: fit(size.width),
            y: fit(size.height),
        }
    }
}

/// Bind groups for one frame. Cached until the resources or the resolved
/// target change.
#[derive(Debug, Clone)]
struct FrameBindGroups {
    resources_generation: u64,
    resolve: wgpu::BindGroup,
    edges: wgpu::BindGroup,
    edge_rows: wgpu::BindGroup,
    shade: wgpu::BindGroup,
}

/// A fullscreen pass that writes a target of its own
#[derive(Debug)]
struct OffscreenPass {
    target: wgpu::TextureView,
    pipeline: wgpu::RenderPipeline,
    bind_group: wgpu::BindGroup,
}

/// GPU handles a frame needs to record its passes
#[derive(Debug)]
pub(crate) struct MapFrame {
    /// The resolve pass, then the passes that mark edges and measure along
    /// rows if a border, a pick or a band can need them. Empty when their targets are
    /// up to date.
    offscreen: Vec<OffscreenPass>,
    shade_bind_group: wgpu::BindGroup,
    shade_pipeline: wgpu::RenderPipeline,
}

/// Records the map passes. Owns the per-renderer state: the uniform
/// buffers, the resolved target, and a pipeline cache for the shade
/// pass keyed by output format.
#[derive(Debug)]
pub(crate) struct MapRenderer {
    // Need device for creating pipelines and bind groups
    device: wgpu::Device,

    pipelines: MapPipelines,

    resolve_uniforms: wgpu::Buffer,
    shade_uniforms: wgpu::Buffer,

    resolved: Option<ResolvedTarget>,
    frame_bind_groups: Option<FrameBindGroups>,

    // Shade pipeline cache: TextureFormat -> RenderPipeline
    shade_pipelines: HashMap<wgpu::TextureFormat, wgpu::RenderPipeline>,

    // Rendering configuration
    config: RenderConfig,
}

impl MapRenderer {
    /// Create a new renderer with the given tile dimensions
    pub fn new(ctx: &GpuContext, hemisphere: HemisphereSize<u32>) -> Self {
        Self::with_pipelines(
            &ctx.gpu.device,
            ctx.pipelines.clone(),
            RenderConfig::new(hemisphere),
        )
    }

    /// Create a new renderer that reuses an existing device and pipelines
    /// but has its own uniforms, resolved target, and caches
    pub fn from_existing(renderer: &MapRenderer) -> Self {
        Self::with_pipelines(
            &renderer.device,
            renderer.pipelines.clone(),
            renderer.config,
        )
    }

    fn with_pipelines(
        device: &wgpu::Device,
        pipelines: MapPipelines,
        config: RenderConfig,
    ) -> Self {
        Self {
            device: device.clone(),
            pipelines,
            resolve_uniforms: uniform_buffer::<ResolveUniforms>(device, "Resolve Uniform Buffer"),
            shade_uniforms: uniform_buffer::<ShadeUniforms>(device, "Shade Uniform Buffer"),
            resolved: None,
            frame_bind_groups: None,
            shade_pipelines: HashMap::new(),
            config,
        }
    }

    /// Get the size of the hemisphere
    pub fn hemisphere_size(&self) -> HemisphereSize<u32> {
        self.config.hemisphere_size()
    }

    /// Upload the frame uniforms and return the handles the passes need.
    ///
    /// `size` is the physical size and `format` the texture format of the
    /// output. The resolved target is recreated when the size differs.
    ///
    /// Submit the passes of every frame: the next one counts on their targets.
    pub fn prepare_frame(
        &mut self,
        queue: &wgpu::Queue,
        resources: &MapResources,
        bounds: ViewportBounds,
        size: PhysicalSize<u32>,
        format: wgpu::TextureFormat,
    ) -> MapFrame {
        let hemisphere = self.config.hemisphere_size();
        let band = GuardBand::around(size, self.device.limits().max_texture_dimension_2d);
        let upscale = bounds.is_upscaled(size);
        let bounds = bounds.drawn_on(size);
        let resolve_uniforms = ResolveUniforms {
            tile_width: hemisphere.width,
            tile_height: hemisphere.height,
            view_x: bounds.rect.origin.x,
            view_y: bounds.rect.origin.y,
            view_width: bounds.rect.size.width,
            view_height: bounds.rect.size.height,
            surface_width: size.width,
            surface_height: size.height,
            guard_band_x: band.x,
            guard_band_y: band.y,
            _pad0: 0,
            _pad1: 0,
        };
        queue.write_buffer(
            &self.resolve_uniforms,
            0,
            bytemuck::cast_slice(&[resolve_uniforms]),
        );

        let edge_data = resources.edge_data.lock().unwrap().clone();
        let shade_uniforms = ShadeUniforms::new(&self.config, bounds, size, band, &edge_data);
        queue.write_buffer(
            &self.shade_uniforms,
            0,
            bytemuck::cast_slice(&[shade_uniforms]),
        );

        self.ensure_resolved_target(size, band);
        let bind_groups = self.ensure_bind_groups(resources);
        let resolved = self
            .resolved
            .as_mut()
            .expect("resolved target to be created");
        let resolve_pipeline = if upscale {
            &self.pipelines.upscale_pipeline
        } else {
            &self.pipelines.resolve_pipeline
        };
        let pass = |target: &wgpu::TextureView, pipeline: &wgpu::RenderPipeline, bind_group| {
            OffscreenPass {
                target: target.clone(),
                pipeline: pipeline.clone(),
                bind_group,
            }
        };

        let inputs = OffscreenInputs {
            resolve: resolve_uniforms,
            edge_reach: shade_uniforms.edge_reach,
            edge_data,
        };
        let mut offscreen = Vec::new();
        if resolved.drawn.as_ref() != Some(&inputs) {
            offscreen.push(pass(
                &resolved.locations,
                resolve_pipeline,
                bind_groups.resolve,
            ));
            if inputs.edge_reach > 0 {
                offscreen.push(pass(
                    &resolved.edges,
                    &self.pipelines.edges_pipeline,
                    bind_groups.edges,
                ));
                offscreen.push(pass(
                    &resolved.edge_rows,
                    &self.pipelines.edge_rows_pipeline,
                    bind_groups.edge_rows,
                ));
            }
            resolved.drawn = Some(inputs);
        }

        MapFrame {
            offscreen,
            shade_bind_group: bind_groups.shade,
            shade_pipeline: self.shade_pipeline_for_format(format),
        }
    }

    fn ensure_resolved_target(&mut self, size: PhysicalSize<u32>, band: GuardBand) {
        if self
            .resolved
            .as_ref()
            .is_none_or(|target| target.size != size)
        {
            self.resolved = Some(ResolvedTarget::new(&self.device, size, band));
            // The bind groups hold the old views
            self.frame_bind_groups = None;
        }
    }

    fn ensure_bind_groups(&mut self, resources: &MapResources) -> FrameBindGroups {
        let generation = resources.generation;
        if let Some(groups) = &self.frame_bind_groups
            && groups.resources_generation == generation
        {
            // wgpu objects are essentially Arcs, so cloning handles is cheap.
            return groups.clone();
        }

        let resolve = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Map Resolve Bind Group"),
            layout: &self.pipelines.resolve_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&resources.world.view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.resolve_uniforms.as_entire_binding(),
                },
            ],
        });

        let resolved = self
            .resolved
            .as_ref()
            .expect("resolved target to be created");
        let locations = resources
            .locations
            .create_view(&wgpu::TextureViewDescriptor::default());
        // `input` is what the pass before wrote
        let shade_group = |input: &wgpu::TextureView| {
            self.device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Map Shade Bind Group"),
                layout: &self.pipelines.shade_layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&resolved.locations),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: self.shade_uniforms.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::TextureView(&locations),
                    },
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: wgpu::BindingResource::TextureView(input),
                    },
                ],
            })
        };
        let groups = FrameBindGroups {
            resources_generation: generation,
            resolve,
            edges: shade_group(&resolved.locations),
            edge_rows: shade_group(&resolved.edges),
            shade: shade_group(&resolved.edge_rows),
        };
        self.frame_bind_groups = Some(groups.clone());
        groups
    }

    /// Record the passes before the shade pass: the resolve pass, which
    /// writes the location index of each output pixel, then the edge passes.
    /// Records nothing when the frame reuses their targets.
    pub fn resolve(&self, encoder: &mut wgpu::CommandEncoder, frame: &MapFrame) {
        for offscreen in &frame.offscreen {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Map Offscreen Pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &offscreen.target,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        // The fullscreen triangle overwrites every pixel, and a
                        // clear is cheaper than a load on tiled GPUs
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                    depth_slice: None,
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });

            pass.set_pipeline(&offscreen.pipeline);
            pass.set_bind_group(0, &offscreen.bind_group, &[]);
            pass.draw(0..3, 0..1); // Full-screen triangle
        }
    }

    /// Record the shade pass into an existing render pass
    pub fn draw(&self, pass: &mut wgpu::RenderPass<'_>, frame: &MapFrame) {
        pass.set_pipeline(&frame.shade_pipeline);
        pass.set_bind_group(0, &frame.shade_bind_group, &[]);
        pass.draw(0..3, 0..1); // Full-screen triangle
    }

    /// Get or create a shade pipeline for the given output format
    fn shade_pipeline_for_format(&mut self, format: wgpu::TextureFormat) -> wgpu::RenderPipeline {
        self.shade_pipelines
            .entry(format)
            .or_insert_with(|| {
                fullscreen_pipeline(
                    &self.device,
                    "Map Shade Pipeline",
                    &self.pipelines.shade_shader,
                    "fs_main",
                    &self.pipelines.shade_layout,
                    format,
                )
            })
            .clone()
    }
}

fn uniform_buffer<T>(device: &wgpu::Device, label: &str) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(label),
        size: std::mem::size_of::<T>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

/// Shared scene state for both onscreen and headless rendering
#[derive(Debug)]
pub(crate) struct MapScene {
    base_renderer: MapRenderer,
    resources: MapResources,
    layers: Vec<LayerEntry>,
    next_layer_id: u32,
}

impl MapScene {
    pub fn new(base_renderer: MapRenderer, resources: MapResources) -> Self {
        Self {
            base_renderer,
            resources,
            layers: Vec::new(),
            next_layer_id: 0,
        }
    }

    /// Add a layer and return a stable Handle to control it later
    pub fn add_layer(
        &mut self,
        mut layer: impl RenderLayer + 'static,
        config: &wgpu::SurfaceConfiguration,
    ) -> LayerId {
        layer.resize(config, &self.base_renderer.device);
        let id = LayerId(self.next_layer_id);
        self.next_layer_id += 1;
        self.layers.push(LayerEntry::new(id, layer));
        id
    }

    /// Whether a layer is drawn, to toggle at no cost compared to adding or
    /// removing it
    pub fn layer_visible_mut(&mut self, id: LayerId) -> Option<&mut bool> {
        let entry = self.layers.iter_mut().find(|e| e.id == id)?;
        Some(&mut entry.visible)
    }

    /// Upload the frame uniforms and return the handles the passes need
    pub fn prepare_frame(
        &mut self,
        queue: &wgpu::Queue,
        bounds: ViewportBounds,
        size: PhysicalSize<u32>,
        format: wgpu::TextureFormat,
    ) -> MapFrame {
        self.base_renderer
            .prepare_frame(queue, &self.resources, bounds, size, format)
    }

    /// Record the shade pass and the visible layers
    pub fn draw(
        &self,
        pass: &mut wgpu::RenderPass<'_>,
        frame: &MapFrame,
        viewport: &ViewportBounds,
        size: PhysicalSize<u32>,
    ) {
        self.base_renderer.draw(pass, frame);

        for entry in &self.layers {
            if entry.visible {
                entry.layer.draw(pass, viewport, size);
            }
        }
    }

    pub fn update_locations(&mut self, queue: &wgpu::Queue, arrays: &LocationArrays) {
        let device = &self.base_renderer.device;
        self.resources.update(device, queue, arrays);
    }

    pub fn update_layers(&mut self, queue: &wgpu::Queue, viewport: &ViewportBounds) {
        for entry in &mut self.layers {
            entry.layer.update(queue, viewport);
        }
    }

    pub fn resize_layers(&mut self, config: &wgpu::SurfaceConfiguration) {
        for entry in &mut self.layers {
            entry.layer.resize(config, &self.base_renderer.device);
        }
    }

    pub fn hemisphere_size(&self) -> HemisphereSize<u32> {
        self.base_renderer.hemisphere_size()
    }

    pub fn config(&self) -> &RenderConfig {
        &self.base_renderer.config
    }

    pub fn config_mut(&mut self) -> &mut RenderConfig {
        &mut self.base_renderer.config
    }

    pub fn device(&self) -> &wgpu::Device {
        &self.base_renderer.device
    }

    pub fn resources(&self) -> &MapResources {
        &self.resources
    }

    pub fn renderer(&self) -> &MapRenderer {
        &self.base_renderer
    }
}

#[derive(Debug)]
pub struct QueuedWorkFuture {
    receiver: futures_channel::oneshot::Receiver<()>,
}

impl QueuedWorkFuture {
    pub async fn wait(self) {
        let _ = self.receiver.await;
    }
}

/// Draws the map on a window or canvas surface, and knows whether the
/// surface still shows the current picture. Every change to what it draws
/// goes through its methods, which make a frame due.
#[derive(Debug)]
pub struct SurfaceMapRenderer {
    scene: MapScene,
    surface: wgpu::Surface<'static>,
    surface_config: wgpu::SurfaceConfiguration,
    gpu: GpuContext,
    frame: FrameTracker,
}

impl SurfaceMapRenderer {
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.surface.new", skip_all, level = "info", fields(width = size.width, height = size.height))
    )]
    pub fn new(
        components: GpuSurfaceContext,
        world: GpuWorldTiles,
        size: PhysicalSize<u32>,
    ) -> Self {
        // Get surface configuration before consuming components
        let surface_ctx_ref = components.as_ref();
        let surface_config = surface_ctx_ref.surface_config(size);
        surface_ctx_ref
            .surface
            .configure(&surface_ctx_ref.core.gpu.device, &surface_config);

        let renderer = MapRenderer::new(&components.core, world.hemisphere_size());
        let resources = MapResources::new(&components.core, world);
        let scene = MapScene::new(renderer, resources);

        Self {
            scene,
            surface: components.surface,
            surface_config,
            gpu: components.core,
            frame: FrameTracker::new(),
        }
    }

    /// Whether a frame of `bounds` would change what the surface shows:
    /// something drawn has changed since the last frame, or the view is
    /// not the one it drew.
    pub fn frame_due(&self, bounds: ViewportBounds) -> bool {
        self.frame.is_due(bounds)
    }

    /// Make the next frame due even if nothing has changed, as for a
    /// surface that may have lost its picture.
    pub fn request_frame(&mut self) {
        self.frame.invalidate();
    }

    /// Draw `bounds`, whether or not a frame is due.
    ///
    /// The frame stays due when it fails, and also when it is skipped because
    /// the surface has no texture to draw on, as for a minimized or covered
    /// window. Draw a skipped frame again on the next window event, not in a
    /// loop.
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.render", skip(self), level = "trace", fields(%bounds))
    )]
    pub fn render(&mut self, bounds: ViewportBounds) -> Result<(), RenderError> {
        let Some(output) = self.acquire_texture()? else {
            return Ok(());
        };
        let format = output.texture.format();
        let size = PhysicalSize::new(output.texture.width(), output.texture.height());
        let view = output
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());

        let mut encoder =
            self.scene
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("Map Render Encoder"),
                });

        let queue = &self.gpu.gpu.queue;
        self.scene.update_layers(queue, &bounds);
        let frame = self.scene.prepare_frame(queue, bounds, size, format);
        self.scene.renderer().resolve(&mut encoder, &frame);

        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Map Render Pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &view,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                    store: wgpu::StoreOp::Store,
                },
                depth_slice: None,
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });

        self.scene.draw(&mut pass, &frame, &bounds, size);
        drop(pass);

        queue.submit(Some(encoder.finish()));
        queue.present(output);

        self.frame.drawn(bounds);
        Ok(())
    }

    /// The texture of the next frame, or `None` when the surface has none to
    /// give for now
    fn acquire_texture(&self) -> Result<Option<wgpu::SurfaceTexture>, RenderError> {
        use wgpu::CurrentSurfaceTexture as Current;

        let mut current = self.surface.get_current_texture();
        if matches!(current, Current::Outdated) {
            self.surface
                .configure(self.scene.device(), &self.surface_config);
            current = self.surface.get_current_texture();
        }

        match current {
            Current::Success(texture) | Current::Suboptimal(texture) => Ok(Some(texture)),
            // Still outdated when the window has a size that `resize` has yet
            // to be told
            Current::Timeout | Current::Occluded | Current::Outdated => Ok(None),
            Current::Lost => Err(SurfaceError::Lost.into()),
            Current::Validation => Err(SurfaceError::Validation.into()),
        }
    }

    /// Add a layer drawn over the map, visible until hidden
    pub fn add_layer(&mut self, layer: impl RenderLayer + 'static) -> LayerId {
        self.frame.invalidate();
        self.scene.add_layer(layer, &self.surface_config)
    }

    pub fn set_layer_visible(&mut self, id: LayerId, visible: bool) {
        if let Some(shown) = self.scene.layer_visible_mut(id) {
            self.frame.update(shown, visible);
        }
    }

    pub fn hemisphere_size(&self) -> HemisphereSize<u32> {
        self.scene.hemisphere_size()
    }

    pub fn gpu(&self) -> &GpuContext {
        &self.gpu
    }

    pub fn update_locations(&mut self, arrays: &LocationArrays) {
        self.scene.update_locations(&self.gpu.gpu.queue, arrays);
        self.frame.invalidate();
    }

    /// The size of the surface
    pub fn size(&self) -> PhysicalSize<u32> {
        PhysicalSize::new(self.surface_config.width, self.surface_config.height)
    }

    /// Reconfigure the surface. This clears it, so a frame is always due.
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.surface.resize", skip(self), level = "debug")
    )]
    pub fn resize(&mut self, size: PhysicalSize<u32>) {
        self.surface_config.width = size.width;
        self.surface_config.height = size.height;
        self.surface
            .configure(self.scene.device(), &self.surface_config);
        self.scene.resize_layers(&self.surface_config);
        self.frame.invalidate();
    }

    pub fn set_location_borders(&mut self, enabled: bool) {
        self.change_config(|config| config.enable_location_borders = enabled);
    }

    pub fn set_owner_borders(&mut self, enabled: bool) {
        self.change_config(|config| config.enable_owner_borders = enabled);
    }

    /// Show or hide the borders where a region ends inside an owner's land
    pub fn set_region_borders(&mut self, enabled: bool) {
        self.change_config(|config| config.enable_region_borders = enabled);
    }

    /// Set the zoom of a close view, see [`ZoomLevels::close`](crate::ZoomLevels::close).
    pub fn set_close_zoom(&mut self, zoom: f32) {
        self.change_config(|config| config.close_zoom = zoom);
    }

    pub fn set_interaction_mask(&mut self, mask: LocationFlags) {
        self.change_config(|config| config.set_interaction_mask(mask));
    }

    /// Print the map on another ground. Only uniforms change, so the
    /// location data and the tiles stay on the GPU.
    pub fn set_theme(&mut self, theme: MapTheme) {
        self.change_config(|config| config.theme = Some(theme));
    }

    /// Change the render settings, and make a frame due if they differ
    fn change_config(&mut self, change: impl FnOnce(&mut RenderConfig)) {
        let mut config = *self.scene.config();
        change(&mut config);
        self.frame.update(self.scene.config_mut(), config);
    }

    /// Queue work and return a future that completes when the GPU work is done
    pub fn queued_work(&self) -> QueuedWorkFuture {
        let (sender, receiver) = futures_channel::oneshot::channel();
        self.queue().on_submitted_work_done(|| {
            let _ = sender.send(());
        });

        QueuedWorkFuture { receiver }
    }

    /// Create an independent screenshot renderer that shares GPU resources but
    /// operates with a separate surface.
    ///
    /// This does not work with WebGL2, where a device draws on the canvas of
    /// its context and on no other. See
    /// [`SurfaceMapRenderer::create_detached_screenshot_renderer`].
    pub fn create_screenshot_renderer(
        &self,
        screenshot_target: SurfaceTarget<'static>,
        size: PhysicalSize<u32>,
    ) -> Result<ScreenshotRenderer, RenderError> {
        let surface = self.gpu.create_surface(screenshot_target)?;
        let surface_config = self.gpu.surface_config_for_surface(&surface, size);
        surface.configure(self.scene.device(), &surface_config);

        let mut renderer = MapRenderer::from_existing(self.scene.renderer());
        renderer.config.disable_interactions();
        let resources = self.scene.resources().clone();
        let scene = MapScene::new(renderer, resources);

        let renderer = Self {
            scene,
            surface,
            surface_config,
            gpu: self.gpu.clone(),
            frame: FrameTracker::new(),
        };
        Ok(ScreenshotRenderer { renderer })
    }

    /// Create a screenshot renderer on a device of its own, with the settings
    /// of this renderer. `world` is the world that this renderer draws.
    ///
    /// Its locations are blank until
    /// [`ScreenshotRenderer::update_locations`].
    pub fn create_detached_screenshot_renderer(
        &self,
        components: GpuSurfaceContext,
        world: &WorldTiles,
        size: PhysicalSize<u32>,
    ) -> ScreenshotRenderer {
        let tiles = components.upload_world_tiles(world);
        let mut renderer = Self::new(components, tiles, size);
        let config = renderer.scene.config_mut();
        *config = *self.scene.config();
        config.disable_interactions();
        ScreenshotRenderer { renderer }
    }

    fn queue(&self) -> &wgpu::Queue {
        &self.gpu.gpu.queue
    }
}

/// Draws on a surface of its own from the location data of the renderer
/// that made it, unless it is detached.
#[derive(Debug)]
pub struct ScreenshotRenderer {
    renderer: SurfaceMapRenderer,
}

impl ScreenshotRenderer {
    /// Show or hide the borders between locations. The renderer starts with
    /// the settings of the one that made it.
    pub fn set_location_borders(&mut self, enabled: bool) {
        self.renderer.set_location_borders(enabled);
    }

    /// Draw a layer over the map. The layers of the renderer that made this
    /// one are not part of it.
    pub fn add_layer(&mut self, layer: impl RenderLayer + 'static) -> LayerId {
        self.renderer.add_layer(layer)
    }

    /// Upload the location data of a detached renderer.
    pub fn update_locations(&mut self, arrays: &LocationArrays) {
        self.renderer.update_locations(arrays);
    }

    /// Draw `bounds` to the screenshot surface
    pub fn render(&mut self, bounds: ViewportBounds) -> Result<(), RenderError> {
        self.renderer.render(bounds)
    }
}

fn choose_present_mode(available_modes: &[wgpu::PresentMode]) -> wgpu::PresentMode {
    // Mailbox is preferred for an input-based application as we only care about
    // the latest frame.
    let preferred = wgpu::PresentMode::Mailbox;
    let result = if available_modes.contains(&preferred) {
        preferred
    } else {
        // Fallback to FIFO as it's supported everywhere and similar to mailbox,
        // won't have tearing.
        wgpu::PresentMode::Fifo
    };

    #[cfg(feature = "tracing")]
    tracing::debug!(name: "renderer.present_mode.selected", present_mode = ?result, available_options = ?available_modes);
    result
}

fn choose_texture_format(available_textures: &[wgpu::TextureFormat]) -> wgpu::TextureFormat {
    // Our input colors are already gamma-corrected, so prefer non-sRGB formats.
    // (eg. if we england's map color is #FF0000, we want it to appear as pure
    // red on the screen too).
    let result = available_textures
        .iter()
        .find(|x| !x.has_srgb_suffix())
        .copied()
        .unwrap_or(available_textures[0]);

    #[cfg(feature = "tracing")]
    tracing::debug!(name: "renderer.texture_format.selected", texture_format = ?result, available_options = ?available_textures);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        GpuLocationIdx, HemisphereLength, LocationId, R16, WorldPoint, WorldRect, WorldRows,
        WorldSize,
    };

    #[test]
    fn offscreen_passes_run_only_for_what_they_read() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let gpu = match runtime.block_on(GpuContext::new()) {
            Ok(gpu) => gpu,
            Err(e) if std::env::var("PDX_REQUIRE_GPU").as_deref() == Ok("1") => {
                panic!("PDX_REQUIRE_GPU=1 requires a GPU adapter: {e}")
            }
            Err(_) => return,
        };
        let (west, east) = ([R16::new(0); 32 * 24], [R16::new(1); 32 * 24]);
        let rows = WorldRows::new(0, &west, &east, HemisphereLength::new(32));
        let world = gpu.upload_world_tiles(&WorldTiles::from_rows(rows));
        let renderer = MapRenderer::new(&gpu, world.hemisphere_size());
        let export = MapRenderer::from_existing(&renderer);
        let resources = MapResources::new(&gpu, world);
        // An export shares the location texture of the map it came from
        let mut export = MapScene::new(export, resources.clone());
        let mut map = MapScene::new(renderer, resources);

        let queue = &gpu.gpu.queue;
        let passes = |scene: &mut MapScene| {
            let view = WorldRect::new(WorldPoint::new(0, 0), WorldSize::new(64, 24));
            let size = PhysicalSize::new(64, 24);
            let format = wgpu::TextureFormat::Rgba8Unorm;
            let frame = scene.prepare_frame(queue, ViewportBounds::new(view), size, format);
            frame.offscreen.len()
        };
        let mut arrays = LocationArrays::from_locations(&[LocationId::new(0), LocationId::new(1)]);
        map.update_locations(queue, &arrays);
        assert_eq!((passes(&mut map), passes(&mut export)), (3, 3));

        // A hover, a filter, a focused location and a map mode
        let shade_only = LocationFlags::HIGHLIGHTED
            .union(LocationFlags::PREVIEW)
            .union(LocationFlags::DIMMED)
            .union(LocationFlags::FOCUSED)
            .union(LocationFlags::NO_LOCATION_BORDERS);
        arrays.set_flags(&[shade_only, LocationFlags::empty()]);
        arrays.set_primary_colors(&[GpuColor::from_rgb(1, 2, 3); 2]);
        arrays.set_secondary_colors(&[GpuColor::from_rgb(4, 5, 6); 2]);
        map.update_locations(queue, &arrays);
        assert_eq!((passes(&mut map), passes(&mut export)), (0, 0));

        arrays.set_border_colors(&[GpuColor::from_rgb(1, 2, 3), GpuColor::EMPTY]);
        map.update_locations(queue, &arrays);
        assert_eq!((passes(&mut map), passes(&mut export)), (3, 3));

        // The pick, then each flag that `terrain_class` in shade.wgsl reads,
        // added to the last
        for flag in [
            LocationFlags::PICKED,
            LocationFlags::WATER,
            LocationFlags::IMPASSABLE,
            LocationFlags::UNOWNED,
            LocationFlags::LAKE,
        ] {
            let mut location = arrays.get_mut(GpuLocationIdx::new(0));
            location.flags_mut().set(flag);
            map.update_locations(queue, &arrays);
            let passes = (passes(&mut map), passes(&mut export));
            assert_eq!(passes, (3, 3), "{flag:?}");
        }
    }

    #[test]
    fn shade_uniforms_follow_the_display_and_the_zoom() {
        let mut config = RenderConfig::new(HemisphereSize::new(32, 24));
        let shade = |config: &RenderConfig, bounds, size| {
            ShadeUniforms::new(
                config,
                bounds,
                size,
                GuardBand::around(size, 4096),
                &EdgeData::default(),
            )
        };

        // Logical 64x24 at zoom 1 on a 2x display is a 128x48 surface
        let bounds = ViewportBounds::new(WorldRect::new(
            WorldPoint::new(16, 0),
            WorldSize::new(64, 24),
        ));
        let hidpi = shade(&config, bounds, PhysicalSize::new(128, 48));
        assert_eq!(hidpi.owner_border_radius, 2);
        assert_eq!(hidpi.stripe_width, 2.0 * STRIPE_WIDTH);
        assert_eq!(hidpi.stripe_phase_x, 32.0);
        assert_eq!(hidpi.stripe_phase_y, 0.0);

        // Stripes grow with the zoom, more slowly than the map, and do not
        // shrink with it: too thin to tell apart, their two colors would
        // blend into a third.
        for (zoom, owner_border, stripe) in [(0.5, 1, 1.0), (4.0, 1, 2.0)] {
            let bounds = ViewportBounds {
                rect: WorldRect::new(
                    WorldPoint::new(0.0, 0.0),
                    WorldSize::new(64.0 / zoom, 24.0 / zoom),
                ),
                zoom_level: zoom,
            };
            let uniforms = shade(&config, bounds, PhysicalSize::new(64, 24));
            assert_eq!(uniforms.owner_border_radius, owner_border);
            assert_eq!(uniforms.stripe_width, stripe * STRIPE_WIDTH);
        }

        // A smaller world is as close at a larger zoom.
        config.close_zoom = 4.0;
        let close = ViewportBounds {
            rect: WorldRect::new(WorldPoint::new(0.0, 0.0), WorldSize::new(16.0, 6.0)),
            zoom_level: 4.0,
        };
        let uniforms = shade(&config, close, PhysicalSize::new(64, 24));
        assert_eq!(uniforms.edge_strength, 1.0);
        assert_eq!(uniforms.location_edge_strength, 1.0);
        assert_eq!(uniforms.stripe_width, STRIPE_WIDTH);
    }

    #[test]
    fn guard_band_fits_the_texture_limit_per_axis() {
        let band = |width, height| {
            let band = GuardBand::around(PhysicalSize::new(width, height), 4096);
            (band.x, band.y)
        };
        assert_eq!(band(1024, 1024), (GUARD_BAND, GUARD_BAND));
        assert_eq!(band(4096 - GUARD_BAND, 1024), (GUARD_BAND / 2, GUARD_BAND));

        // A full-height strip keeps its band at the left and right
        assert_eq!(band(4096 - 2 * GUARD_BAND, 4096), (GUARD_BAND, 0));
    }

    #[test]
    fn border_radius_shrinks_when_zoomed_out_to_one_logical_pixel() {
        // At zoom 1 and above, the logical width holds
        assert_eq!(border_radius(2.0, 1.0, 1.0), 2);
        assert_eq!(border_radius(2.0, 2.0, 1.0), 2);
        assert_eq!(border_radius(2.0, 1.0, 2.0), 4);
        assert_eq!(border_radius(1.0, 1.0, 3.0), 3);

        // Zoomed out, the border follows the map down to one logical pixel
        assert_eq!(border_radius(2.0, 0.5, 1.0), 1);
        assert_eq!(border_radius(2.0, 0.25, 1.0), 1);
        assert_eq!(border_radius(2.0, 0.5, 2.0), 2);
        assert_eq!(border_radius(1.0, 0.25, 1.0), 1);

        // Never zero, even at fractional scale factors
        assert_eq!(border_radius(1.0, 1.0, 0.4), 1);
    }

    #[test]
    fn live_renderer_enables_interaction_effects() {
        let mut config = RenderConfig::new(HemisphereSize::new(1, 1));

        assert_eq!(config.interaction_mask, LocationFlags::INTERACTION);

        config.disable_interactions();

        assert_eq!(config.interaction_mask, LocationFlags::empty());
    }

    #[test]
    fn interaction_masks_exclude_structural_flags() {
        let mut config = RenderConfig::new(HemisphereSize::new(1, 1));

        config.set_interaction_mask(LocationFlags::from_bits(
            LocationFlags::NO_LOCATION_BORDERS.bits() | LocationFlags::FOCUSED.bits(),
        ));

        assert_eq!(config.interaction_mask, LocationFlags::FOCUSED);
    }
}
