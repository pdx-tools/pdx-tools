use eu5app::{
    Eu5AnySaveLoader, Eu5Workspace, MapMode, OpeningView,
    game_data::{GameDataError, OptimizedGameBundle},
    should_highlight_individual_locations,
};
use pdx_map::layers::DateLayer;
use pdx_map::{
    BundleMap, GpuColor, GpuContext, GpuWorldTiles, HeadlessMapRenderer, LocationArrays, MapBundle,
    MapTheme, PhysicalSize, WorldPoint, WorldRect, WorldSize,
};
use std::sync::{Arc, Mutex, PoisonError};

const OUTPUT_SIZE: PhysicalSize<u32> = PhysicalSize::new(1200, 630);

/// The light theme's `--paper`, `--ink` and `--sea` from the app's
/// `atlas.css`. Every viewer gets the same picture, because a link embed
/// takes one image and does not tell the viewer's theme.
const THEME: MapTheme = MapTheme {
    paper: GpuColor::from_rgb(0xf2, 0xf3, 0xf0),
    ink: GpuColor::from_rgb(0x16, 0x19, 0x1d),
    sea: GpuColor::from_rgb(0xd6, 0xde, 0xe3),
};

#[derive(Debug, thiserror::Error)]
pub enum ScreenshotError {
    #[error("EU5 screenshots are not available: no EU5 assets were embedded in this build")]
    NoAssets,
    #[error("failed to parse EU5 save: {0}")]
    Parse(String),
    #[error("failed to load EU5 game data: {0}")]
    GameData(#[from] GameDataError),
    #[error("failed to render EU5 map: {0}")]
    Render(#[from] pdx_map::RenderError),
    #[error(transparent)]
    Encode(#[from] crate::encode::EncodeError),
}

struct PatchAssets {
    major: u32,
    minor: u32,
    game: &'static [u8],
    map: &'static [u8],
}

// `PATCH_ASSETS`, sorted by version. Empty when the build had no EU5 assets.
include!(concat!(env!("OUT_DIR"), "/eu5_assets.rs"));

/// Index into `PATCH_ASSETS`. A version that has no embedded patch falls back
/// to the latest patch.
fn patch_slot(major: u32, minor: u32) -> Result<usize, ScreenshotError> {
    let latest = PATCH_ASSETS
        .len()
        .checked_sub(1)
        .ok_or(ScreenshotError::NoAssets)?;
    Ok(PATCH_ASSETS
        .iter()
        .position(|patch| (patch.major, patch.minor) == (major, minor))
        .unwrap_or(latest))
}

/// The map data of one patch that a render needs.
#[derive(Clone)]
struct PatchMap {
    tiles: GpuWorldTiles,
    /// The [`pdx_map::SpatialIndex::point_of`] every location, where the live
    /// map opens on it. The index is dropped before the save is parsed, so
    /// the point of every location is kept, not only the capital's.
    points: Arc<[Option<WorldPoint<u32>>]>,
}

/// The map data for one patch, with the world tiles uploaded to the GPU.
/// Only the map of the most recent patch stays in the cache. The lock is
/// held for the whole load, so only one patch is loaded at a time.
fn patch_map(gpu: &GpuContext, slot: usize) -> Result<PatchMap, ScreenshotError> {
    static CACHED: Mutex<Option<(usize, PatchMap)>> = Mutex::new(None);

    let mut cached = CACHED.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((cached_slot, map)) = cached.as_ref()
        && *cached_slot == slot
    {
        return Ok(map.clone());
    }

    // Release the tiles of the previous patch before the new patch is
    // decoded. A render that is in progress keeps its own reference.
    *cached = None;
    let BundleMap { tiles, index } =
        MapBundle::open(PATCH_ASSETS[slot].map, eu5app::hemisphere_size())
            .and_then(|bundle| bundle.load())
            .map_err(GameDataError::from)?;
    let map = PatchMap {
        tiles: gpu.upload_world_tiles(&tiles),
        points: index.points().collect(),
    };
    *cached = Some((slot, map.clone()));
    Ok(map)
}

/// What [`draw`] needs from a save, without the memory of the parse.
struct PreparedSave {
    tiles: GpuWorldTiles,
    locations: LocationArrays,
    date: String,
    capital: Option<WorldPoint<u32>>,
}

/// Render an EU5 save file to a WebP image. Returns the WebP-encoded bytes.
///
/// The parse, the draw, and the encode run on the calling thread, which can
/// take seconds. The call can also wait for another thread to load the map.
pub fn render(gpu: &GpuContext, data: &[u8]) -> Result<Vec<u8>, ScreenshotError> {
    let save = prepare(gpu, data)?;
    draw(gpu, save)
}

#[tracing::instrument(name = "eu5.screenshot.prepare", skip_all, fields(request_bytes = data.len()))]
fn prepare(gpu: &GpuContext, data: &[u8]) -> Result<PreparedSave, ScreenshotError> {
    let tokens = pdx_tokens::Eu5FlatTokens::new();
    let parser = Eu5AnySaveLoader::open(data, tokens)
        .map_err(|error| ScreenshotError::Parse(error.to_string()))?;
    let version = parser.meta().version;
    let slot = patch_slot(version.major, version.minor)?;

    // Load the map before the gamestate is parsed, so that the memory to
    // decode the map is not needed at the same time as the parse memory.
    let PatchMap { tiles, points } = patch_map(gpu, slot)?;
    let arena = bumpalo::Bump::new();
    let save = parser
        .parse(&arena)
        .map_err(|error| ScreenshotError::Parse(error.to_string()))?;

    let game_data = OptimizedGameBundle::open(PATCH_ASSETS[slot].game)?.into_game_data()?;
    let mut workspace = Eu5Workspace::new(save.gamestate, game_data);
    workspace.set_map_mode(MapMode::Political);
    let date = workspace.gamestate().metadata.date.date_fmt().to_string();
    let capital = match workspace.opening_view() {
        OpeningView::Capital { color_id } => {
            points.get(usize::from(color_id.value())).copied().flatten()
        }
        OpeningView::World => None,
    };
    Ok(PreparedSave {
        tiles,
        locations: workspace.location_arrays().clone(),
        date,
        capital,
    })
}

const CAPITAL_ZOOM_OUT: f32 = std::f32::consts::SQRT_2;

fn centered_viewport(center: WorldPoint<u32>) -> WorldRect<u32> {
    let world = eu5app::hemisphere_size().world();
    let size = WorldSize::new(
        (OUTPUT_SIZE.width as f32 * CAPITAL_ZOOM_OUT) as u32,
        (OUTPUT_SIZE.height as f32 * CAPITAL_ZOOM_OUT) as u32,
    );
    let half = size / 2;
    let x = (center.x as i64 - half.width as i64).rem_euclid(world.width as i64) as u32;
    let y = center
        .y
        .saturating_sub(half.height)
        .min(world.height.saturating_sub(size.height));
    WorldRect::new(WorldPoint::new(x, y), size)
}

fn world_viewport() -> WorldRect<u32> {
    let world = eu5app::hemisphere_size().world();
    let viewport_width = world.height * OUTPUT_SIZE.width / OUTPUT_SIZE.height;
    WorldRect::new(
        WorldPoint::new((world.width - viewport_width) / 2, 0),
        WorldSize::new(viewport_width, world.height),
    )
}

#[tracing::instrument(name = "eu5.screenshot.render", skip_all)]
fn draw(gpu: &GpuContext, save: PreparedSave) -> Result<Vec<u8>, ScreenshotError> {
    let mut renderer = HeadlessMapRenderer::new(gpu.clone(), save.tiles);
    renderer.update_locations(&save.locations);
    renderer.set_theme(THEME);
    renderer.add_layer(DateLayer::new(save.date, 2, THEME));

    let viewport = save
        .capital
        .map(centered_viewport)
        .unwrap_or_else(world_viewport);

    let zoom = OUTPUT_SIZE.width as f32 / viewport.size.width as f32;
    renderer.set_location_borders(should_highlight_individual_locations(zoom));
    let capture = renderer.capture_viewport(viewport.as_f32(), OUTPUT_SIZE)?;
    let stride = OUTPUT_SIZE.width as usize * 4;
    let mut rgba = vec![0; OUTPUT_SIZE.area() as usize * 4];
    for (source, destination) in capture.rows().zip(rgba.chunks_exact_mut(stride)) {
        destination.copy_from_slice(source);
    }

    Ok(crate::encode::encode_webp(rgba, OUTPUT_SIZE)?)
}
