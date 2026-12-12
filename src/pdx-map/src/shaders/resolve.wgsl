// Resolve pass: find the location index under each output pixel.
//
// This pass owns all of the map geometry: the view rectangle, horizontal
// wraparound, and the tiles that the world's location indices are
// compressed into. It writes one location
// index per output pixel to an R16Uint target that the shade pass reads
// with screen-space offsets. The target is larger than the output by a
// guard band on each side, so the shade pass can read neighbors past the
// output edge and borders continue across tile seams.

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
}

// Fullscreen vertex shader. See:
// https://github.com/bevyengine/bevy/blob/ffc66f1b6485b8c7bef0436415df61aa81f9ff28/crates/bevy_core_pipeline/src/fullscreen_vertex_shader/fullscreen.wgsl
@vertex
fn vs_main(@builtin(vertex_index) vertex_index: u32) -> VertexOutput {
    let uv = vec2<f32>(f32(vertex_index >> 1u), f32(vertex_index & 1u)) * 2.0;
    let clip_position = vec4<f32>(uv * vec2<f32>(2.0, -2.0) + vec2<f32>(-1.0, 1.0), 0.0, 1.0);
    return VertexOutput(clip_position, uv);
}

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

    // Guard band in physical pixels around the output, per axis
    guard_band_x: u32,
    guard_band_y: u32,
    _pad0: u32,
    _pad1: u32,
}

// The world's location indices in 16x16 tiles: a table of tile entries,
// then each tile's packed pixel indices and its palette, as words of an
// R32Uint texture, row by row. See `world/tiles.rs`.
@group(0) @binding(0) var world_tiles: texture_2d<u32>;

// Width of the world tiles texture. Matches `DATA_TEXTURE_WIDTH`.
const DATA_WIDTH = 4096u;

fn tile_word(i: u32) -> u32 {
    return textureLoad(world_tiles, vec2<u32>(i % DATA_WIDTH, i / DATA_WIDTH), 0).r;
}

const TILE = 16u;
@group(0) @binding(2) var<uniform> uniforms: ResolveUniforms;

// Wrap x coordinate to handle world wraparound
fn wrap_x_coordinate(x: i32) -> i32 {
    let world_width = i32(uniforms.tile_width * 2u);
    let wrapped = x % world_width;
    if (wrapped < 0) {
        return wrapped + world_width;
    }
    return wrapped;
}

// Location index for a world pixel. X wraps around the world and y clamps
// to the map, so a read is never out of bounds.
fn id_at(global_x: i32, global_y: i32) -> u32 {
    let x = u32(wrap_x_coordinate(global_x));
    let y = u32(clamp(global_y, 0, i32(uniforms.tile_height) - 1));
    let tiles_per_row = (uniforms.tile_width * 2u + TILE - 1u) / TILE;
    let entry = tile_word((y / TILE) * tiles_per_row + x / TILE);
    let block = entry >> 3u;
    // Bit widths 0, 1, 2, 4, 8, 16 by code
    let bits = (1u << (entry & 7u)) >> 1u;
    let bit = ((y % TILE) * TILE + x % TILE) * bits;
    let word = tile_word(block + bit / 32u);
    let index = (word >> (bit % 32u)) & ((1u << bits) - 1u);
    if (bits == 16u) {
        return index;
    }
    let pair = tile_word(block + 8u * bits + index / 2u);
    return (pair >> ((index % 2u) * 16u)) & 0xFFFFu;
}

// Floor division for a positive divisor. Integer division rounds toward
// zero, which would pull the negative offsets of the guard band in by one.
fn floor_div(a: vec2<i32>, b: vec2<i32>) -> vec2<i32> {
    let q = a / b;
    let round_down = (a % b != vec2<i32>(0)) & (a < vec2<i32>(0));
    return select(q, q - vec2<i32>(1), round_down);
}

// World pixel under the top-left corner of an output pixel. The math is in
// integers, so at zoom 1 every output pixel lands on its own world pixel.
// The view splits into whole surfaces and a remainder, so that no product
// grows past the world coordinate it computes.
fn world_pixel(output: vec2<i32>) -> vec2<i32> {
    let surface = max(vec2<i32>(i32(uniforms.surface_width), i32(uniforms.surface_height)), vec2<i32>(1));
    let view_origin = vec2<i32>(i32(uniforms.view_x), i32(uniforms.view_y));
    let view_size = vec2<i32>(i32(uniforms.view_width), i32(uniforms.view_height));
    let whole = view_size / surface;
    let rest = view_size % surface;
    return output * whole + floor_div(output * rest, surface) + view_origin;
}

// How much the kernel blurs the outlines of locations: the B of the cubic
// filters of Mitchell and Netravali, from 0 for Catmull-Rom, which keeps the
// steps of the pixels, to 1 for the B-spline, which rounds them off. A pixel
// has (1 - B / 3)^2 of the weight at its center, which keeps the winner
// among the inner 2x2 texels.
const BLUR = 0.85;

// Radius of the core of a world pixel that always shows its location
const CORE = 0.3;

// Weights of the four texels around a position `t` past the second of them
fn cubic(t: f32) -> vec4<f32> {
    let t2 = t * t;
    let catmull_rom = vec4<f32>(
        t * (-0.5 + t * (1.0 - 0.5 * t)),
        1.0 + t2 * (-2.5 + 1.5 * t),
        t * (0.5 + t * (2.0 - 1.5 * t)),
        t2 * (-0.5 + 0.5 * t),
    );
    let s = 1.0 - t;
    let b_spline = vec4<f32>(
        s * s * s,
        4.0 + t2 * (-6.0 + 3.0 * t),
        4.0 + s * s * (-6.0 + 3.0 * s),
        t2 * t,
    ) / 6.0;
    return mix(catmull_rom, b_spline, BLUR);
}

// Location index at a world position between pixel centers, for a view
// where a world pixel covers more than one output pixel: the center of the
// output pixel `output`, in a view from `origin` with output pixels `pixel`
// world pixels wide.
//
// Nearest-pixel lookup would show each world pixel as a block, and a
// border as a staircase. Instead, each location's indicator is blurred over
// the 4x4 texels around the position, and the location with the most weight
// wins. The result is still a location index, never a blend, so the shade
// pass draws its borders along the smoothed shapes.
//
// The winner is one of the inner 2x2 texels: the nearest of them has more
// weight than the whole outer ring. So the shader keeps a total for each
// inner texel's location and no arrays, which keeps its register use, and
// so the GPU's occupancy, close to the plain lookup.
//
// A blur outvotes what is thin: a location one pixel across, or the corner
// where the pixels of a one-pixel diagonal touch. Two rules keep those.
// `SpatialIndex::location_drawn_at` follows the same steps, so that the
// map picks the location it draws.
fn upscaled_id(output: vec2<i32>, origin: vec2<f32>, pixel: vec2<f32>) -> u32 {
    let world = origin + (vec2<f32>(output) + 0.5) * pixel;
    let p = world - 0.5;
    let base = vec2<i32>(floor(p));
    let t = p - floor(p);

    let a = id_at(base.x, base.y);
    let b = id_at(base.x + 1, base.y);
    let c = id_at(base.x, base.y + 1);
    let d = id_at(base.x + 1, base.y + 1);
    if (a == b && a == c && a == d) {
        return a;
    }

    // A world pixel keeps a round core, and the output pixel that holds its
    // center, so that no location is too small to see. Every output pixel
    // around the center works out the second the same way, so one of them
    // always matches. The core stays inside the line that smooths a
    // staircase, which passes 0.35 from the center of each step.
    let near = vec2<i32>(t >= vec2<f32>(0.5));
    let offset = t - vec2<f32>(near);
    let center = vec2<f32>(base + near) + 0.5;
    if (dot(offset, offset) < CORE * CORE
        || all(vec2<i32>(floor((center - origin) / pixel)) == output)) {
        let right = near.x > 0;
        return select(select(a, b, right), select(c, d, right), near.y > 0);
    }

    let wx = cubic(t.x);
    let wy = cubic(t.y);
    var total = vec4<f32>(0.0);
    var count_a = 0u;
    var count_b = 0u;
    for (var j = 0; j < 4; j++) {
        for (var i = 0; i < 4; i++) {
            let id = id_at(base.x + i - 1, base.y + j - 1);
            let w = wx[i] * wy[j];
            total += select(vec4<f32>(0.0), vec4<f32>(w), vec4<u32>(id) == vec4<u32>(a, b, c, d));
            count_a += u32(id == a);
            count_b += u32(id == b);
        }
    }

    // Two locations that meet only at corners, as a line one pixel wide on
    // a diagonal does. The one with fewer pixels around is the line, and
    // it keeps a band one pixel wide along its diagonal.
    if (a == d && b == c && a != b && count_a != count_b) {
        if (count_a < count_b) {
            return select(b, a, abs(t.x - t.y) < 0.5);
        }
        return select(a, b, abs(t.x + t.y - 1.0) < 0.5);
    }

    var best = a;
    var best_weight = total.x;
    if (total.y > best_weight) {
        best = b;
        best_weight = total.y;
    }
    if (total.z > best_weight) {
        best = c;
        best_weight = total.z;
    }
    if (total.w > best_weight) {
        best = d;
    }
    return best;
}

// Fragment position relative to the output, which the guard band shifts.
// Fragments in the band fall outside the output.
fn output_pixel(position: vec4<f32>) -> vec2<i32> {
    let band = vec2<i32>(i32(uniforms.guard_band_x), i32(uniforms.guard_band_y));
    return vec2<i32>(floor(position.xy)) - band;
}

// The location under each output pixel, for a view where a world pixel
// covers at most one output pixel
@fragment
fn fs_main(in: VertexOutput) -> @location(0) u32 {
    let world = world_pixel(output_pixel(in.position));
    return id_at(world.x, world.y);
}

// The smoothed location under each output pixel, for a view where a world
// pixel covers more than one. A pipeline of its own, so that the plain
// lookup does not pay for its registers.
@fragment
fn fs_upscale(in: VertexOutput) -> @location(0) u32 {
    let origin = vec2<f32>(uniforms.view_x, uniforms.view_y);
    let view = vec2<f32>(uniforms.view_width, uniforms.view_height);
    let surface = vec2<f32>(f32(uniforms.surface_width), f32(uniforms.surface_height));
    return upscaled_id(output_pixel(in.position), origin, view / surface);
}
