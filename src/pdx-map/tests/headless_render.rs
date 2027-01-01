//! Headless render tests. These tests need a GPU adapter (lavapipe is
//! sufficient) and skip when none is available. Set `PDX_REQUIRE_GPU=1` to
//! make a missing adapter fail the tests.

use pdx_map::layers::{Label, LabelLayer, LineLayer, LineStyle};
use pdx_map::{
    GpuColor, GpuContext, GpuLocationIdx, HeadlessMapRenderer, HemisphereLength, HemisphereSize,
    LocationArrays, LocationFlags, LocationId, PhysicalSize, R16, Rect, SpatialIndexBuilder,
    WorldBorders, WorldPoint, WorldRect, WorldRows, WorldSize, WorldTiles,
};
use std::sync::OnceLock;

const HEMI_W: u32 = 32;
const HEMI_H: u32 = 24;
const HEMI_WIDTH: HemisphereLength<u32> = HemisphereLength::new(HEMI_W);
const LOCATIONS: usize = 4;

/// Location index for a world pixel of the synthetic map.
///
/// Layout (world is 64x24):
/// - Location 0: x in 2..32, except the top-left corner block.
/// - Location 1: x in 32..62.
/// - Location 2: top-left corner block, x in 2..8 and y in 0..6. Touches
///   the top map edge.
/// - Location 3: a 4-pixel-wide vertical strip across the wrap seam,
///   x in 62..64 and 0..2.
fn synthetic_id(x: u32, y: u32) -> u16 {
    if !(2..62).contains(&x) {
        return 3;
    }
    if x < 8 && y < 6 {
        return 2;
    }
    if x < 32 { 0 } else { 1 }
}

fn hemisphere(offset_x: u32) -> Vec<R16> {
    (0..HEMI_H)
        .flat_map(|y| (0..HEMI_W).map(move |x| R16::new(synthetic_id(x + offset_x, y))))
        .collect()
}

fn palette() -> [GpuColor; LOCATIONS] {
    [
        GpuColor::from_rgb(200, 40, 40),
        GpuColor::from_rgb(40, 200, 40),
        GpuColor::from_rgb(40, 40, 200),
        GpuColor::from_rgb(200, 200, 40),
    ]
}

fn location_arrays(flags: [LocationFlags; LOCATIONS]) -> LocationArrays {
    let ids: Vec<LocationId> = (0..LOCATIONS as u32).map(LocationId::new).collect();
    let mut arrays = LocationArrays::from_locations(&ids);
    let colors = palette();
    arrays.set_primary_colors(&colors);
    arrays.set_secondary_colors(&colors);
    // Locations 0 and 1 share an owner so the diagonal is a location border
    // only. Locations 2 and 3 have their own owners.
    arrays.set_border_colors(&[colors[0], colors[0], colors[2], colors[3]]);
    arrays.set_flags(&flags);
    arrays
}

struct Frame {
    width: u32,
    rgba: Vec<u8>,
}

impl Frame {
    fn px(&self, x: u32, y: u32) -> [u8; 3] {
        let i = ((y * self.width + x) * 4) as usize;
        [self.rgba[i], self.rgba[i + 1], self.rgba[i + 2]]
    }

    #[track_caller]
    fn assert_px(&self, x: u32, y: u32, expected: [u8; 3], what: &str) {
        let actual = self.px(x, y);
        let close = actual.iter().zip(expected).all(|(a, e)| a.abs_diff(e) <= 3);
        assert!(
            close,
            "({x}, {y}) {what}: expected {expected:?}, got {actual:?}"
        );
    }
}

const RED: [u8; 3] = [200, 40, 40];
const GREEN: [u8; 3] = [40, 200, 40];
const BLUE: [u8; 3] = [40, 40, 200];
const YELLOW: [u8; 3] = [200, 200, 40];

fn srgb_to_linear(c: f64) -> f64 {
    if c > 0.04045 {
        ((c + 0.055) / 1.055).powf(2.4)
    } else {
        c / 12.92
    }
}

fn linear_to_srgb(c: f64) -> f64 {
    let c = c.clamp(0.0, 1.0);
    if c > 0.0031308 {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    } else {
        c * 12.92
    }
}

fn to_oklab(rgb: [u8; 3]) -> [f64; 3] {
    let [r, g, b] = rgb.map(|c| srgb_to_linear(c as f64 / 255.0));
    let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
    let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
    let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
    [
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ]
}

fn from_oklab([lab_l, lab_a, lab_b]: [f64; 3]) -> [u8; 3] {
    let l = (lab_l + 0.3963377774 * lab_a + 0.2158037573 * lab_b).powi(3);
    let m = (lab_l - 0.1055613458 * lab_a - 0.0638541728 * lab_b).powi(3);
    let s = (lab_l - 0.0894841775 * lab_a - 1.2914855480 * lab_b).powi(3);
    [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ]
    .map(|c| (linear_to_srgb(c) * 255.0).round() as u8)
}

/// Shift the Oklab lightness of a color, the way the shade pass does.
fn shift_lightness(rgb: [u8; 3], delta: f64) -> [u8; 3] {
    let [l, a, b] = to_oklab(rgb);
    from_oklab([(l + delta).clamp(0.0, 1.0), a, b])
}

/// Lighten a color the way the shade pass does for a rim or a band: the
/// part of the delta that lightness cannot absorb is spent on chroma.
fn lighten(rgb: [u8; 3], delta: f64) -> [u8; 3] {
    let [l, a, b] = to_oklab(rgb);
    let shortfall = (delta - (1.0 - l)).max(0.0);
    let chroma_scale = 1.0 - shortfall / delta;
    from_oklab([(l + delta).min(1.0), a * chroma_scale, b * chroma_scale])
}

/// Land out of the selection: a narrow band of lightness with a trace of
/// its hue
fn dimmed(rgb: [u8; 3]) -> [u8; 3] {
    let [l, a, b] = to_oklab(rgb);
    from_oklab([0.28 + l * 0.14, a * 0.32, b * 0.32])
}

/// Location border: the fill darkened a little
fn location_border(fill: [u8; 3]) -> [u8; 3] {
    shift_lightness(fill, -0.07)
}

/// Location border at half zoom, where the darkening eases to 0.65
fn location_border_zoomed_out(fill: [u8; 3]) -> [u8; 3] {
    shift_lightness(fill, -0.07 * 0.65)
}

/// Owner border: the fill darkened a lot
fn owner_border(fill: [u8; 3]) -> [u8; 3] {
    shift_lightness(fill, -0.28)
}

/// Owner border at half zoom, where the darkening eases to 0.8
fn owner_border_zoomed_out(fill: [u8; 3]) -> [u8; 3] {
    shift_lightness(fill, -0.28 * 0.8)
}

/// The light band inside an owner border or along a coast
fn glow(fill: [u8; 3]) -> [u8; 3] {
    lighten(fill, 0.05)
}

/// Coast: the water darkened
fn coast(water: [u8; 3]) -> [u8; 3] {
    shift_lightness(water, -0.14)
}

/// Shallows: the water inside a coast lightened
fn shallows(water: [u8; 3]) -> [u8; 3] {
    lighten(water, 0.05)
}

/// The soft edge of a lake or of impassable terrain: the fill darkened a
/// little more than a location border
fn soft_edge(fill: [u8; 3]) -> [u8; 3] {
    shift_lightness(fill, -0.10)
}

/// Returns the GPU device that all tests share, or `None` when no adapter is
/// available.
///
/// The tests crashed with SIGSEGV on the Mesa software drivers in Linux CI. The
/// probable cause is that many devices were alive at the same time. Thus, the
/// tests make one device and share it.
fn shared_gpu() -> Option<GpuContext> {
    static GPU: OnceLock<Option<GpuContext>> = OnceLock::new();
    GPU.get_or_init(|| {
        tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap()
            .block_on(GpuContext::new())
            .ok()
    })
    .clone()
}

fn render(
    surface: PhysicalSize<u32>,
    rect: WorldRect<u32>,
    location_borders: bool,
    owner_borders: bool,
) -> Option<Frame> {
    render_scaled(surface, rect, location_borders, owner_borders, 1.0)
}

fn render_scaled(
    surface: PhysicalSize<u32>,
    rect: WorldRect<u32>,
    location_borders: bool,
    owner_borders: bool,
    scale_factor: f32,
) -> Option<Frame> {
    let flags = [LocationFlags::empty(); LOCATIONS];
    render_flagged(
        surface,
        rect,
        location_borders,
        owner_borders,
        scale_factor,
        flags,
    )
}

fn render_flagged(
    surface: PhysicalSize<u32>,
    rect: WorldRect<u32>,
    location_borders: bool,
    owner_borders: bool,
    scale_factor: f32,
    flags: [LocationFlags; LOCATIONS],
) -> Option<Frame> {
    render_arrays(
        &location_arrays(flags),
        surface,
        rect,
        location_borders,
        owner_borders,
        scale_factor,
    )
}

fn render_arrays(
    arrays: &LocationArrays,
    surface: PhysicalSize<u32>,
    rect: WorldRect<u32>,
    location_borders: bool,
    owner_borders: bool,
    scale_factor: f32,
) -> Option<Frame> {
    let mut renderer = headless(&hemisphere(0), &hemisphere(HEMI_W), arrays)?;
    renderer.set_location_borders(location_borders);
    renderer.set_owner_borders(owner_borders);
    renderer.set_scale_factor(scale_factor);

    Some(capture(&mut renderer, rect.as_f32(), surface))
}

/// Draw the view on a surface and read the frame back.
fn capture(
    renderer: &mut HeadlessMapRenderer,
    rect: WorldRect<f32>,
    surface: PhysicalSize<u32>,
) -> Frame {
    let buffer = renderer.capture_viewport(rect, surface).unwrap();
    let rgba: Vec<u8> = buffer.rows().flat_map(|r| r.iter().copied()).collect();
    Frame {
        width: surface.width,
        rgba,
    }
}

/// A renderer for a world of two hemispheres, or `None` without a GPU
fn headless(west: &[R16], east: &[R16], arrays: &LocationArrays) -> Option<HeadlessMapRenderer> {
    let gpu = shared_gpu()?;
    let tiles = gpu.upload_world_tiles(&WorldTiles::from_rows(WorldRows::new(
        0, west, east, HEMI_WIDTH,
    )));
    let mut renderer = HeadlessMapRenderer::new(gpu, tiles);
    renderer.update_locations(arrays);
    Some(renderer)
}

fn full_world() -> WorldRect<u32> {
    Rect::new(WorldPoint::new(0, 0), WorldSize::new(HEMI_W * 2, HEMI_H))
}

/// The value, or an early return from the test without a GPU
macro_rules! or_skip {
    ($e:expr) => {
        match $e {
            Some(value) => value,
            None if std::env::var("PDX_REQUIRE_GPU").as_deref() == Ok("1") => {
                panic!("no GPU adapter, and PDX_REQUIRE_GPU=1 requires one");
            }
            None => {
                eprintln!("no GPU adapter, skipping");
                return;
            }
        }
    };
}

/// A renderer reuses the edges of its last frame while they hold. After each
/// change, its picture must be the one that a new renderer draws.
#[test]
fn a_reused_renderer_shows_no_stale_edges() {
    struct State {
        arrays: LocationArrays,
        location_borders: bool,
        owner_borders: bool,
        scale_factor: f32,
        rect: WorldRect<u32>,
        size: PhysicalSize<u32>,
    }

    fn draw(renderer: &mut HeadlessMapRenderer, state: &State) -> Vec<u8> {
        renderer.update_locations(&state.arrays);
        renderer.set_interaction_mask(LocationFlags::INTERACTION);
        renderer.set_location_borders(state.location_borders);
        renderer.set_owner_borders(state.owner_borders);
        renderer.set_scale_factor(state.scale_factor);
        let view = renderer
            .capture_viewport(state.rect.as_f32(), state.size)
            .unwrap();
        view.rows().flatten().copied().collect()
    }

    let mut state = State {
        arrays: location_arrays([LocationFlags::empty(); LOCATIONS]),
        location_borders: true,
        owner_borders: true,
        scale_factor: 1.0,
        rect: Rect::new(WorldPoint::new(0, 0), WorldSize::new(48, HEMI_H)),
        size: PhysicalSize::new(48, HEMI_H),
    };
    let new_renderer = || headless(&hemisphere(0), &hemisphere(HEMI_W), &LocationArrays::new());
    let mut reused = or_skip!(new_renderer());
    let mut before = draw(&mut reused, &state);

    let green = palette()[1];
    type Change<'a> = (&'a str, &'a dyn Fn(&mut State));
    let changes: [Change; 11] = [
        ("hover", &|s| {
            let mut location = s.arrays.get_mut(GpuLocationIdx::new(1));
            location.flags_mut().set(LocationFlags::HIGHLIGHTED);
        }),
        ("owner", &|s| {
            let mut location = s.arrays.get_mut(GpuLocationIdx::new(1));
            location.set_border_color(green);
        }),
        ("terrain", &|s| {
            let mut location = s.arrays.get_mut(GpuLocationIdx::new(1));
            location.flags_mut().set(LocationFlags::WATER);
        }),
        ("owner borders off", &|s| s.owner_borders = false),
        ("all borders off", &|s| s.location_borders = false),
        ("location borders on", &|s| s.location_borders = true),
        ("owner borders on", &|s| s.owner_borders = true),
        ("display scale", &|s| s.scale_factor = 2.0),
        ("pan", &|s| s.rect.origin.x = 10),
        ("zoom", &|s| s.rect.size = WorldSize::new(24, HEMI_H / 2)),
        ("resize", &|s| s.size = PhysicalSize::new(96, HEMI_H * 2)),
    ];
    for (what, change) in changes {
        change(&mut state);
        let expected = draw(&mut or_skip!(new_renderer()), &state);
        assert!(expected != before, "{what}: the picture must change");
        assert!(draw(&mut reused, &state) == expected, "{what}: stale");

        // A world capture shares the targets of the viewport
        let strip = Rect::new(
            WorldPoint::new(5, 0),
            WorldSize::new(state.size.width, state.size.height),
        );
        reused.capture_world(strip).unwrap();
        assert!(
            draw(&mut reused, &state) == expected,
            "{what}: stale after a world capture"
        );
        before = expected;
    }
}

#[test]
fn zoom_one_borders_match_world_pixels() {
    let frame = or_skip!(render(
        PhysicalSize::new(HEMI_W * 2, HEMI_H),
        full_world(),
        true,
        true,
    ));

    // Location border between 0 and 1 is one pixel on each side
    frame.assert_px(30, 12, RED, "red fill");
    frame.assert_px(31, 12, location_border(RED), "red location border");
    frame.assert_px(32, 12, location_border(GREEN), "green location border");
    frame.assert_px(33, 12, GREEN, "green fill");

    // Owner border around the corner block is one pixel on each side,
    // with a two pixel light band inside. The block is six wide, so its
    // middle is all band.
    frame.assert_px(2, 2, owner_border(BLUE), "blue owner border");
    frame.assert_px(3, 2, glow(BLUE), "blue glow");
    frame.assert_px(4, 2, glow(BLUE), "blue glow");
    frame.assert_px(5, 2, glow(BLUE), "blue glow");
    frame.assert_px(6, 2, glow(BLUE), "blue glow");
    frame.assert_px(7, 2, owner_border(BLUE), "blue owner border");
    frame.assert_px(8, 2, owner_border(RED), "red owner border");
    frame.assert_px(9, 2, glow(RED), "red glow");
    frame.assert_px(10, 2, glow(RED), "red glow");
    frame.assert_px(11, 2, RED, "red fill");
}

#[test]
fn coasts_line_the_water_side() {
    // Location 1 is water. Its edge with location 0 is a coast: a dark
    // line and shallows on the water side, a light band on the land side,
    // and no owner border on either.
    let mut flags = [LocationFlags::empty(); LOCATIONS];
    flags[1] = LocationFlags::WATER;
    let frame = or_skip!(render_flagged(
        PhysicalSize::new(HEMI_W * 2, HEMI_H),
        full_world(),
        true,
        true,
        1.0,
        flags,
    ));

    frame.assert_px(28, 12, RED, "red fill");
    frame.assert_px(29, 12, glow(RED), "red glow at coast");
    frame.assert_px(30, 12, glow(RED), "red glow at coast");
    frame.assert_px(
        31,
        12,
        location_border(glow(RED)),
        "red location border at coast",
    );
    frame.assert_px(32, 12, coast(GREEN), "coast");
    frame.assert_px(33, 12, shallows(GREEN), "shallows");
    frame.assert_px(34, 12, shallows(GREEN), "shallows");
    frame.assert_px(35, 12, GREEN, "water fill");
}

#[test]
fn lake_shores_are_not_coasts() {
    // Location 1 is a lake. Its edge with location 0 is drawn like the
    // edge of impassable terrain: a soft line on the lake side only, no
    // shallows, and no light band on the land side.
    let mut flags = [LocationFlags::empty(); LOCATIONS];
    flags[1] = LocationFlags::LAKE.union(LocationFlags::NO_LOCATION_BORDERS);
    let frame = or_skip!(render_flagged(
        PhysicalSize::new(HEMI_W * 2, HEMI_H),
        full_world(),
        true,
        true,
        1.0,
        flags,
    ));

    frame.assert_px(29, 12, RED, "red fill, no glow at a lake");
    frame.assert_px(30, 12, RED, "red fill, no glow at a lake");
    frame.assert_px(31, 12, location_border(RED), "red location border at lake");
    frame.assert_px(32, 12, soft_edge(GREEN), "lake edge");
    frame.assert_px(33, 12, GREEN, "lake fill, no shallows");
    frame.assert_px(34, 12, GREEN, "lake fill, no shallows");
}

#[test]
fn owners_across_a_narrow_lake_share_no_border() {
    // Location 3 is a lake between two owners, two output pixels wide at
    // this zoom. The far owner is within reach of the light band, but its land
    // does not touch the near owner's.
    let colors = palette();
    let mut flags = [LocationFlags::empty(); LOCATIONS];
    flags[3] = LocationFlags::LAKE;
    let mut arrays = location_arrays(flags);
    arrays.set_border_colors(&colors);

    let surface = PhysicalSize::new(HEMI_W, HEMI_H / 2);
    let frame = or_skip!(render_arrays(
        &arrays,
        surface,
        full_world(),
        false,
        true,
        2.0,
    ));

    frame.assert_px(30, 8, GREEN, "green fill west of the lake");
    frame.assert_px(1, 8, RED, "red fill east of the lake");
    // The border between red and blue ends at the lake, opposite green
    frame.assert_px(30, 2, GREEN, "green fill across from blue");
    frame.assert_px(30, 3, GREEN, "green fill across from red");
    let owner_border = shift_lightness(RED, -0.28 * 0.7);
    frame.assert_px(15, 8, owner_border, "owner border where the land meets");
}

#[test]
fn filled_impassable_terrain_takes_no_outline_from_its_neighbors() {
    // Location 2 is impassable and shows the red of the country around it.
    // Location 3 is impassable with a color of its own, so its edge with the
    // red land is an outline. On a 2x display that edge is within an outline's
    // width of (4, 11), where all three meet, but it is not location 2's.
    let mut flags = [LocationFlags::empty(); LOCATIONS];
    flags[2] = LocationFlags::IMPASSABLE;
    flags[3] = LocationFlags::IMPASSABLE;
    let mut colors = palette();
    colors[2] = colors[0];
    let mut arrays = location_arrays(flags);
    arrays.set_primary_colors(&colors);
    arrays.set_secondary_colors(&colors);

    let surface = PhysicalSize::new(HEMI_W * 4, HEMI_H * 2);
    let frame = or_skip!(render_arrays(
        &arrays,
        surface,
        full_world(),
        false,
        true,
        2.0,
    ));

    frame.assert_px(4, 11, RED, "filled terrain");
    frame.assert_px(3, 12, soft_edge(YELLOW), "outline of the other terrain");
}

#[test]
fn screen_edges_are_not_borders() {
    let frame = or_skip!(render(
        PhysicalSize::new(HEMI_W * 2, HEMI_H),
        full_world(),
        true,
        true,
    ));

    // Top and bottom map rows are plain fill, not borders against the
    // out-of-bounds texels above and below the map.
    frame.assert_px(48, 0, GREEN, "green fill at top edge");
    frame.assert_px(48, HEMI_H - 1, GREEN, "green fill at bottom edge");
    frame.assert_px(4, 0, glow(BLUE), "blue glow at top edge");
    frame.assert_px(16, 0, RED, "red fill at top edge");
}

#[test]
fn view_wraps_around_the_world() {
    // View starts at world x 48 and spans 32 pixels, so screen x 16 is
    // world x 64, which wraps to 0.
    let rect = Rect::new(WorldPoint::new(48, 0), WorldSize::new(32, HEMI_H));
    let frame = or_skip!(render(PhysicalSize::new(32, HEMI_H), rect, false, false));

    frame.assert_px(13, 12, GREEN, "world x 61");
    frame.assert_px(14, 12, YELLOW, "world x 62");
    frame.assert_px(15, 12, YELLOW, "world x 63");
    frame.assert_px(16, 12, YELLOW, "world x 0");
    frame.assert_px(17, 12, YELLOW, "world x 1");
    frame.assert_px(18, 12, RED, "world x 2");
}

#[test]
fn borders_continue_across_tile_seams() {
    // Each hemisphere rendered as its own tile, as screenshots do. The
    // location boundary at world x 32 is the seam, and the owner strip at
    // world x 62..2 straddles the wrap. Tiles as tall as the largest
    // texture must still see across their left and right edges. Their view
    // runs past the bottom of the map, which repeats its last row.
    for height in [HEMI_H, 8192] {
        let surface = PhysicalSize::new(HEMI_W, height);
        let west = Rect::new(WorldPoint::new(0, 0), WorldSize::new(HEMI_W, height));
        let west = or_skip!(render(surface, west, true, true));
        west.assert_px(30, 12, RED, "red fill");
        west.assert_px(31, 12, location_border(RED), "red location border at seam");
        west.assert_px(0, 12, glow(YELLOW), "yellow glow at wrap");
        west.assert_px(1, 12, owner_border(YELLOW), "yellow owner border at wrap");

        let east = Rect::new(WorldPoint::new(HEMI_W, 0), WorldSize::new(HEMI_W, height));
        let east = or_skip!(render(surface, east, true, true));
        east.assert_px(
            0,
            12,
            location_border(GREEN),
            "green location border at seam",
        );
        east.assert_px(1, 12, GREEN, "green fill");
        // Yellow strip: x 30..32 of the east tile. The owner border is one
        // pixel in from green on the left, and the light band reaches across
        // the wrap from red on the right. Green shares red's owner, and its
        // line takes its own fill.
        east.assert_px(29, 12, owner_border(GREEN), "owner border on green");
        east.assert_px(30, 12, owner_border(YELLOW), "yellow owner border");
        east.assert_px(31, 12, glow(YELLOW), "yellow glow across wrap");
    }
}

#[test]
fn borders_scale_with_the_display_scale_factor() {
    // Twice the physical pixels at the same logical size is a 2x display
    let frame = or_skip!(render_scaled(
        PhysicalSize::new(HEMI_W * 4, HEMI_H * 2),
        full_world(),
        true,
        true,
        2.0,
    ));

    // Location border is one logical pixel: two physical pixels each side
    frame.assert_px(61, 24, RED, "red fill");
    frame.assert_px(62, 24, location_border(RED), "red location border");
    frame.assert_px(63, 24, location_border(RED), "red location border");
    frame.assert_px(64, 24, location_border(GREEN), "green location border");
    frame.assert_px(65, 24, location_border(GREEN), "green location border");
    frame.assert_px(66, 24, GREEN, "green fill");

    // Owner border is one logical pixel: two physical pixels each side,
    // with a four physical pixel band inside. The corner block spans
    // world x 2..8, so physical x 4..16.
    frame.assert_px(4, 4, owner_border(BLUE), "blue owner border");
    frame.assert_px(5, 4, owner_border(BLUE), "blue owner border");
    frame.assert_px(6, 4, glow(BLUE), "blue glow");
    frame.assert_px(13, 4, glow(BLUE), "blue glow");
    frame.assert_px(14, 4, owner_border(BLUE), "blue owner border");
    frame.assert_px(15, 4, owner_border(BLUE), "blue owner border");
    frame.assert_px(16, 4, owner_border(RED), "red owner border");
    frame.assert_px(17, 4, owner_border(RED), "red owner border");
    frame.assert_px(18, 4, glow(RED), "red glow");
    frame.assert_px(21, 4, glow(RED), "red glow");
    frame.assert_px(22, 4, RED, "red fill");
}

#[test]
fn borders_leave_the_fill_alone_on_a_dense_display() {
    // The light band ends 18 physical pixels in, past the farthest edge that
    // the shader can measure. Land without an edge near still has none.
    let scale = 6;
    let frame = or_skip!(render_scaled(
        PhysicalSize::new(HEMI_W * 2 * scale, HEMI_H * scale),
        full_world(),
        true,
        true,
        scale as f32,
    ));

    frame.assert_px(8 * scale + 5, 6, owner_border(RED), "red owner border");
    frame.assert_px(8 * scale + 6, 6, glow(RED), "red glow");
    frame.assert_px(20 * scale, 12 * scale, RED, "red fill");
}

#[test]
fn borders_keep_their_width_when_zoomed_out() {
    // Half the physical pixels: two world pixels per screen pixel
    let frame = or_skip!(render(
        PhysicalSize::new(HEMI_W, HEMI_H / 2),
        full_world(),
        true,
        true,
    ));

    // Location border stays one pixel, and eases with the zoom
    frame.assert_px(14, 6, RED, "red fill");
    frame.assert_px(
        15,
        6,
        location_border_zoomed_out(RED),
        "red location border",
    );
    frame.assert_px(
        16,
        6,
        location_border_zoomed_out(GREEN),
        "green location border",
    );
    frame.assert_px(17, 6, GREEN, "green fill");

    // Owner border shrinks with the map to one pixel. The corner block is
    // world x 2..8, so screen x 1..4.
    frame.assert_px(0, 1, owner_border_zoomed_out(YELLOW), "yellow owner border");
    frame.assert_px(1, 1, owner_border_zoomed_out(BLUE), "blue owner border");
    frame.assert_px(2, 1, glow(BLUE), "blue glow");
    frame.assert_px(3, 1, owner_border_zoomed_out(BLUE), "blue owner border");
    frame.assert_px(4, 1, owner_border_zoomed_out(RED), "red owner border");
    frame.assert_px(5, 1, glow(RED), "red glow");
    frame.assert_px(6, 1, RED, "red fill");
}

#[test]
fn zoom_one_shows_every_world_column() {
    // Every world column is its own location with its own color, and the
    // view is wider than the world, so it wraps. Widths that are not a
    // power of two once put some columns one pixel off, and the wider one
    // renders in two strips.
    let columns = HEMI_W * 2;
    let rgb = |column: u32| [(column * 4) as u8, 100, 160];
    let hemisphere = |offset: u32| -> Vec<R16> {
        (0..HEMI_H)
            .flat_map(|_| (0..HEMI_W).map(move |x| R16::new((x + offset) as u16)))
            .collect()
    };
    let ids: Vec<LocationId> = (0..columns).map(LocationId::new).collect();
    let colors: Vec<GpuColor> = (0..columns)
        .map(|column| {
            let [r, g, b] = rgb(column);
            GpuColor::from_rgb(r, g, b)
        })
        .collect();
    let mut arrays = LocationArrays::from_locations(&ids);
    arrays.set_primary_colors(&colors);
    arrays.set_secondary_colors(&colors);
    arrays.set_border_colors(&colors);

    for width in [1200, 8177] {
        let frame = {
            let mut renderer = or_skip!(headless(&hemisphere(0), &hemisphere(HEMI_W), &arrays));
            renderer.set_location_borders(false);
            renderer.set_owner_borders(false);
            let rect = Rect::new(WorldPoint::new(0, 0), WorldSize::new(width, HEMI_H));
            let rgba = renderer.capture_world(rect).unwrap();
            Frame { width, rgba }
        };

        for x in 0..width {
            frame.assert_px(x, 12, rgb(x % columns), "world column");
        }
    }
}

#[test]
fn filter_dims_what_it_leaves_out_and_borders_take_the_fill() {
    // A filter washes out red land and leaves the rest as it is. Red and
    // green share the red owner, so the owner border on green shows that a
    // line takes the fill, not the border color, and goes lighter on a dark
    // fill.
    let mut flags = [LocationFlags::empty(); LOCATIONS];
    flags[0] = LocationFlags::DIMMED;
    // A green so dark that a darker line would not show
    let dark_green = [10, 30, 10];
    for green in [GREEN, dark_green] {
        let mut arrays = location_arrays(flags);
        let colors = palette();
        let [r, g, b] = green;
        let fills = [colors[0], GpuColor::from_rgb(r, g, b), colors[2], colors[3]];
        arrays.set_primary_colors(&fills);
        arrays.set_secondary_colors(&fills);
        let frame = {
            let mut renderer = or_skip!(headless(&hemisphere(0), &hemisphere(HEMI_W), &arrays));
            renderer.set_interaction_mask(LocationFlags::INTERACTION);
            renderer.set_location_borders(false);
            let surface = PhysicalSize::new(HEMI_W * 2, HEMI_H);
            capture(&mut renderer, full_world().as_f32(), surface)
        };

        frame.assert_px(20, 15, dimmed(RED), "dimmed land");
        frame.assert_px(45, 15, green, "land the filter keeps has its color");
        // Washed out, an edge has half its strength
        frame.assert_px(
            2,
            15,
            shift_lightness(dimmed(RED), -0.14),
            "dimmed owner border",
        );
        let line = if green == GREEN {
            owner_border(GREEN)
        } else {
            shift_lightness(green, 0.28)
        };
        frame.assert_px(61, 15, line, "owner border on land the filter keeps");
    }
}

#[test]
fn dimmed_sea_stays_below_dimmed_land() {
    // The yellow strip is a bright sea, as a market can paint it
    let mut flags = [LocationFlags::DIMMED; LOCATIONS];
    flags[3] = LocationFlags::DIMMED.union(LocationFlags::WATER);
    let arrays = location_arrays(flags);
    let frame = {
        let mut renderer = or_skip!(headless(&hemisphere(0), &hemisphere(HEMI_W), &arrays));
        renderer.set_interaction_mask(LocationFlags::INTERACTION);
        let surface = PhysicalSize::new(HEMI_W * 2, HEMI_H);
        capture(&mut renderer, full_world().as_f32(), surface)
    };

    let [land, ..] = to_oklab(frame.px(20, 15));
    let [sea, ..] = to_oklab(frame.px(63, 15));
    assert!(sea < land, "sea L {sea} is not below land L {land}");
}

/// The world tiles and the location data are textures 4096 texels wide, so
/// a real map spans several rows of each. A world where every pixel is its
/// own location fills two rows of locations and part of a third, and its
/// tiles, which need 16 bits a pixel, fill more than a row of words.
#[test]
fn locations_past_the_first_texture_row_keep_their_colors() {
    const WIDTH: u32 = 100;
    const HEIGHT: u32 = 60;
    let id = |x: u32, y: u32| (y * WIDTH * 2 + x) as u16;
    let color = |id: u16| GpuColor::from_rgb(id as u8, (id >> 8) as u8, 100);
    let half = |offset: u32| -> Vec<R16> {
        (0..HEIGHT)
            .flat_map(|y| (0..WIDTH).map(move |x| R16::new(id(x + offset, y))))
            .collect()
    };
    let (west, east) = (half(0), half(WIDTH));
    let tiles = WorldTiles::from_rows(WorldRows::new(
        0,
        &west,
        &east,
        HemisphereLength::new(WIDTH),
    ));
    assert!(tiles.words().len() > 4096, "the tiles fill more than a row");

    let locations = (WIDTH * 2 * HEIGHT) as usize;
    assert!(locations > 2 * 4096 && !locations.is_multiple_of(4096));
    let ids: Vec<LocationId> = (0..locations as u32).map(LocationId::new).collect();
    let mut arrays = LocationArrays::from_locations(&ids);
    let colors: Vec<GpuColor> = (0..locations).map(|i| color(i as u16)).collect();
    arrays.set_primary_colors(&colors);
    arrays.set_secondary_colors(&colors);
    arrays.set_border_colors(&colors);

    let frame = {
        let gpu = or_skip!(shared_gpu());
        let mut renderer = HeadlessMapRenderer::new(gpu.clone(), gpu.upload_world_tiles(&tiles));
        renderer.update_locations(&arrays);
        renderer.set_location_borders(false);
        renderer.set_owner_borders(false);
        let rect = Rect::new(WorldPoint::new(0, 0), WorldSize::new(WIDTH * 2, HEIGHT));
        let rgba = renderer.capture_world(rect).unwrap();
        Frame {
            width: WIDTH * 2,
            rgba,
        }
    };

    for y in 0..HEIGHT {
        for x in 0..WIDTH * 2 {
            let (r, g, b) = color(id(x, y)).rgb();
            assert_eq!(frame.px(x, y), [r, g, b], "location at ({x}, {y})");
        }
    }
}

/// Draw a map of `id` with location fills only, zoomed in to `scale`
/// screen pixels per world pixel, with the view's corner at `(x, y)`.
fn upscaled(id: fn(u32, u32) -> u16, x: f32, y: f32, scale: u32) -> Option<Frame> {
    const VIEW: u32 = 12;
    let half = |offset: u32| -> Vec<R16> {
        (0..HEMI_H)
            .flat_map(|y| (0..HEMI_W).map(move |x| R16::new(id(x + offset, y))))
            .collect()
    };
    let arrays = location_arrays([LocationFlags::empty(); LOCATIONS]);
    let mut renderer = headless(&half(0), &half(HEMI_W), &arrays)?;
    renderer.set_location_borders(false);
    renderer.set_owner_borders(false);
    let rect = Rect::new(
        WorldPoint::new(x, y),
        WorldSize::new(VIEW as f32, VIEW as f32),
    );
    let surface = PhysicalSize::new(VIEW * scale, VIEW * scale);
    Some(capture(&mut renderer, rect, surface))
}

/// Location 1 below the diagonal, 0 above it
fn diagonal(x: u32, y: u32) -> u16 {
    u16::from(x > y)
}

/// Zoomed in, a diagonal of world pixels draws as a slope instead of a
/// staircase, and it moves by fractions of a world pixel.
#[test]
fn upscaled_views_smooth_the_map() {
    // The line between the locations runs through the points halfway
    // between the centers of their pixels. As blocks, it would be off by up
    // to half a world pixel.
    for (origin, edge) in [(8.0, 4), (8.25, 2), (8.5, 0)] {
        let frame = or_skip!(upscaled(diagonal, origin, 8.0, 8));
        for y in 0..frame.width - 8 {
            let red = (0..frame.width).filter(|&x| frame.px(x, y) == RED).count() as i32;
            let expected = y as i32 + edge;
            assert!(
                red.abs_diff(expected) <= 1,
                "row {y} at {origin}: the edge is at {red}, not {expected}"
            );
        }
    }
}

/// Zooms just past one world pixel per screen pixel, at views that do not
/// line up with the world pixels
const SMALL_ZOOMS: [(u32, f32, f32); 6] = [
    (2, 14.0, 0.0),
    (2, 14.25, 0.5),
    (3, 14.1, 0.3),
    (3, 14.4, 0.7),
    (4, 14.125, 0.375),
    (5, 14.3, 0.1),
];

/// A location of one world pixel still shows when a blur of its
/// neighbors would outvote it everywhere.
#[test]
fn a_one_pixel_location_shows_at_every_zoom() {
    let id = |x, y| if (x, y) == (20, 4) { 2 } else { 0 };
    for (scale, x, y) in SMALL_ZOOMS {
        let frame = or_skip!(upscaled(id, x, y, scale));
        let shown = frame.rgba.chunks(4).filter(|p| p[..3] == BLUE).count();
        assert!(shown > 0, "lost at {scale}x from ({x}, {y})");
    }

    // Closer, it is a dot, not a speck
    let frame = or_skip!(upscaled(id, 14.0, 0.0, 8));
    let shown = frame.rgba.chunks(4).filter(|p| p[..3] == BLUE).count();
    assert!(shown >= 12, "{shown} pixels at 8x");
}

/// A location one world pixel wide along a diagonal stays one piece: its
/// pixels touch only at their corners, which a vote would hand to the
/// location around it.
#[test]
fn a_one_pixel_diagonal_stays_connected() {
    let id = |x: u32, y: u32| {
        if x == y + 14 && (16..26).contains(&x) {
            2
        } else {
            0
        }
    };
    for (scale, x, y) in SMALL_ZOOMS.into_iter().chain([(8, 14.0, 6.0)]) {
        let frame = or_skip!(upscaled(id, x, y, scale));
        let width = frame.width;
        let blue: Vec<bool> = frame.rgba.chunks(4).map(|p| p[..3] == BLUE).collect();
        let Some(start) = blue.iter().position(|&b| b) else {
            panic!("no line at {scale}x from ({x}, {y})");
        };
        let mut seen = vec![false; blue.len()];
        let mut stack = vec![start];
        seen[start] = true;
        while let Some(i) = stack.pop() {
            let (px, py) = (i as u32 % width, i as u32 / width);
            // Diagonal steps count: a line one pixel wide on a diagonal
            // reads as one line, as it does drawn with blocks.
            for (dx, dy) in (-1..=1).flat_map(|dy| (-1..=1).map(move |dx| (dx, dy))) {
                let (nx, ny) = (px as i64 + dx, py as i64 + dy);
                let inside = (0..width as i64).contains(&nx) && (0..width as i64).contains(&ny);
                let j = (ny * width as i64 + nx) as usize;
                if inside && blue[j] && !seen[j] {
                    seen[j] = true;
                    stack.push(j);
                }
            }
        }
        let pieces = blue.iter().zip(&seen).filter(|&(&b, &s)| b && !s).count();
        assert_eq!(pieces, 0, "the line breaks at {scale}x from ({x}, {y})");
    }
}

/// Hover and clicks pick the location drawn under the cursor, also where
/// the smoothed outlines leave the world pixels.
#[test]
fn picks_land_on_the_drawn_location() {
    let id = |x: u32, y: u32| match (x, y) {
        (20, 4) => 2,
        _ if x + y == 26 && x < 12 => 3,
        _ if x == y + 14 && (16..26).contains(&x) => 3,
        _ => u16::from(x > y),
    };
    let half = |offset: u32| -> Vec<R16> {
        (0..HEMI_H)
            .flat_map(|y| (0..HEMI_W).map(move |x| R16::new(id(x + offset, y))))
            .collect()
    };
    let (west, east) = (half(0), half(HEMI_W));
    let mut builder = SpatialIndexBuilder::new(HemisphereSize::new(HEMI_W, HEMI_H));
    builder.push(WorldRows::new(0, &west, &east, HEMI_WIDTH));
    let index = builder.finish();

    for (scale, x, y) in [
        (2, 3.0, 1.0),
        (3, 4.3, 2.1),
        (4, 14.125, 0.375),
        (6, 6.4, 7.7),
    ] {
        let frame = or_skip!(upscaled(id, x, y, scale));
        let view = WorldRect::new(WorldPoint::new(x, y), WorldSize::new(12.0, 12.0));
        let surface = PhysicalSize::new(frame.width, frame.width);
        for py in 0..frame.width {
            for px in 0..frame.width {
                let point = WorldPoint::new(
                    x + (px as f32 + 0.5) / scale as f32,
                    y + (py as f32 + 0.5) / scale as f32,
                );
                let picked = index.location_drawn_at(point, view, surface);
                let expected = [RED, GREEN, BLUE, YELLOW][usize::from(picked.value())];
                assert_eq!(
                    frame.px(px, py),
                    expected,
                    "({px}, {py}) at {scale}x from ({x}, {y})"
                );
            }
        }
    }
}

#[test]
fn labels_stand_in_the_world() {
    let layer = LabelLayer::default();
    // The left half of the picture is opaque white, and the right is half-transparent black.
    let row = [[255; 4].repeat(8), [0, 0, 0, 128].repeat(8)].concat();
    layer.load(40, 100, 16, row.repeat(8));
    let label = |x: f32, angle: f32| Label {
        center: WorldPoint::new(x, 12.0),
        // Half the size of its picture
        size: [8.0, 4.0],
        angle,
        alpha: 1.0,
        picture: [40.0, 100.0, 16.0, 8.0],
    };

    let frame = {
        let arrays = location_arrays([LocationFlags::empty(); LOCATIONS]);
        let mut renderer = or_skip!(headless(&hemisphere(0), &hemisphere(HEMI_W), &arrays));
        renderer.add_layer(layer.clone());
        layer.show(vec![
            label(20.0, 0.0),
            label(40.0, std::f32::consts::FRAC_PI_2),
        ]);
        // A view that starts inside the world, at two pixels per world pixel
        let rect = Rect::new(WorldPoint::new(10.0, 4.0), WorldSize::new(40.0, 16.0));
        let surface = PhysicalSize::new(80, 32);
        capture(&mut renderer, rect, surface)
    };

    // The world's (20, 12) is at (20, 16), and the size of a label does not zoom.
    frame.assert_px(18, 16, [255; 3], "left half");
    frame.assert_px(22, 16, RED.map(|c| c / 2), "map through the right half");
    frame.assert_px(26, 16, RED, "right of the label");
    // Clockwise, so the left half of the turned label is at its top.
    frame.assert_px(60, 14, [255; 3], "top half of the turned label");
    frame.assert_px(
        60,
        18,
        GREEN.map(|c| c / 2),
        "bottom half of the turned label",
    );
    frame.assert_px(64, 16, GREEN, "right of the turned label");
}

/// Regions 1 and 2 of one owner meet at x = 32. Location 0 has a band.
#[test]
fn regions_and_bands_draw_inside_an_owners_land() {
    let region = |id| LocationFlags::empty().with_region(id);
    let mut arrays = location_arrays([
        region(1).union(LocationFlags::BANDED),
        region(2),
        LocationFlags::WATER,
        LocationFlags::empty(),
    ]);
    arrays.set_secondary_colors(
        &[YELLOW, GREEN, BLUE, YELLOW].map(|[r, g, b]| GpuColor::from_rgb(r, g, b)),
    );
    let mut renderer = or_skip!(headless(&hemisphere(0), &hemisphere(HEMI_W), &arrays));
    renderer.set_location_borders(false);
    let size = PhysicalSize::new(HEMI_W * 2, HEMI_H);
    let frame = capture(&mut renderer, full_world().as_f32(), size);

    let region_border = |fill| shift_lightness(fill, -0.16);
    frame.assert_px(9, 3, YELLOW, "band along a coast");
    frame.assert_px(31, 12, region_border(RED), "end of region 1");
    frame.assert_px(32, 12, region_border(GREEN), "end of region 2");
    frame.assert_px(30, 12, RED, "no band where only the region ends");
    frame.assert_px(
        2,
        12,
        owner_border(RED),
        "owner border in the color of the owner",
    );
    frame.assert_px(3, 12, YELLOW, "start of the band");
    frame.assert_px(6, 12, YELLOW, "end of the band");
    frame.assert_px(7, 12, RED, "fill past the band");

    renderer.set_owner_borders(false);
    let frame = capture(&mut renderer, full_world().as_f32(), size);
    frame.assert_px(2, 12, YELLOW, "band without owner borders");
    frame.assert_px(61, 12, GREEN, "no region border on a frontier");

    renderer.set_region_borders(false);
    let frame = capture(&mut renderer, full_world().as_f32(), size);
    frame.assert_px(31, 12, RED, "hidden region border");
}

#[test]
fn lines_keep_their_width_and_leave_out_short_borders() {
    let [west, east] = [hemisphere(0), hemisphere(HEMI_W)];
    let arrays = location_arrays([LocationFlags::empty(); LOCATIONS]);
    let mut renderer = or_skip!(headless(&west, &east, &arrays));
    renderer.set_location_borders(false);
    renderer.set_owner_borders(false);
    let layer = LineLayer::new(full_world().size.width_length());
    renderer.add_layer(layer.clone());
    let rows = WorldRows::new(0, &west, &east, HEMI_WIDTH);
    let borders = WorldBorders::from_tiles(&WorldTiles::from_rows(rows)).unwrap();
    // The border at x = 32 is 24 long, those at x = 2 and x = 62 too. That of
    // the corner block is 12 long.
    let lines = borders.lines(|_, _| true);
    let style = LineStyle {
        color: GpuColor::from_rgb(0, 0, 0),
        width: 4.0,
        casing_color: GpuColor::from_rgb(255, 255, 255),
        casing_width: 1.0,
        min_open: 0.0,
        min_closed: 0.0,
    };
    layer.show(&lines, style);

    // One pixel per world pixel, then four. The second view crosses the edge
    // of the world.
    for (left, zoom, line) in [(24.0, 1, 8), (56.0, 4, 24), (56.0, 4, 40)] {
        let rect = Rect::new(WorldPoint::new(left, 10.0), WorldSize::new(16.0, 8.0));
        let frame = capture(&mut renderer, rect, PhysicalSize::new(16 * zoom, 8 * zoom));
        let y = 4 * zoom;
        frame.assert_px(line - 3, y, [255; 3], "casing");
        for x in line - 2..line + 2 {
            frame.assert_px(x, y, [0; 3], "line");
        }
        frame.assert_px(line + 2, y, [255; 3], "casing");
        assert_ne!(frame.px(line + 3, y), [255; 3], "past the casing");
    }

    // The corner block's border joins the one at x = 2, so it stays with it.
    // The middle border is alone.
    layer.show(
        &lines,
        LineStyle {
            min_open: 30.0,
            ..style
        },
    );
    let size = PhysicalSize::new(HEMI_W * 2, HEMI_H);
    let frame = capture(&mut renderer, full_world().as_f32(), size);
    frame.assert_px(8, 3, [0; 3], "a joined border");
    frame.assert_px(31, 12, RED, "a border that is too short");
}

#[test]
fn a_line_around_a_pocket_has_corners_and_its_own_least_length() {
    // A block of 8 by 8 in the middle of the west, whose border is 32 long
    let west: Vec<R16> = (0..HEMI_H)
        .flat_map(|y| (0..HEMI_W).map(move |x| (x, y)))
        .map(|(x, y)| R16::new(((12..20).contains(&x) && (8..16).contains(&y)) as u16))
        .collect();
    let east = vec![R16::new(0); west.len()];
    let arrays = location_arrays([LocationFlags::empty(); LOCATIONS]);
    let mut renderer = or_skip!(headless(&west, &east, &arrays));
    renderer.set_location_borders(false);
    renderer.set_owner_borders(false);
    let layer = LineLayer::new(full_world().size.width_length());
    renderer.add_layer(layer.clone());
    let tiles = WorldTiles::from_rows(WorldRows::new(0, &west, &east, HEMI_WIDTH));
    let lines = WorldBorders::from_tiles(&tiles).unwrap().lines(|_, _| true);

    let mut draw = |min_open, min_closed| {
        let black = GpuColor::from_rgb(0, 0, 0);
        let style = LineStyle {
            color: black,
            width: 2.0,
            casing_color: black,
            casing_width: 0.0,
            min_open,
            min_closed,
        };
        layer.show(&lines, style);
        capture(
            &mut renderer,
            full_world().as_f32(),
            PhysicalSize::new(HEMI_W * 2, HEMI_H),
        )
    };
    let shown = draw(100.0, 0.0);
    shown.assert_px(12, 12, [0; 3], "a side");
    shown.assert_px(12, 8, [0; 3], "a corner");
    let hidden = draw(0.0, 100.0);
    hidden.assert_px(12, 12, GREEN, "a pocket that is too small");
}
