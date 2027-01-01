// Edge passes: find how far each pixel is from the edges around it.
//
// Two fullscreen passes run between resolve and shade. The first marks the
// pixels that touch an edge, and the second finds the nearest marks along
// each row. The shade pass then looks along its column with `edges_around`.
// Split this way, a pixel reads a few texels for each pixel of border width.
// A search of the area around it reads the square of that.
//
// The renderer skips these passes while their input stays the same. An input
// they read must be part of `OffscreenInputs` there.
//
// The renderer appends this file to shade.wgsl, whose declarations it uses.

// What the pass before wrote: location indices for `fs_edges`, its marks for
// `fs_edge_rows`, and the distances along rows for the shade pass
@group(0) @binding(3) var edge_input: texture_2d<u32>;

// Every position here is in the resolved texture, guard band included
fn edge_input_at(p: vec2<i32>) -> u32 {
    let last = vec2<i32>(textureDimensions(edge_input)) - vec2<i32>(1);
    return textureLoad(edge_input, clamp(p, vec2<i32>(0), last), 0).r;
}

// The kinds of edge between two locations.
//
// Only owned land has an owner, and its frontier with unowned land counts as
// an owner edge. Owners that only face each other across water, a lake or
// impassable terrain have none. A coast is an edge between water and anything
// else. The pick has an edge where it ends.
const EDGE_LOCATION = 1u;
const EDGE_OWNER = 2u;
const EDGE_COAST = 4u;
const EDGE_PICK = 8u;
const EDGE_KINDS = vec4<u32>(EDGE_LOCATION, EDGE_OWNER, EDGE_COAST, EDGE_PICK);

fn edges_between(a: Location, b: Location) -> u32 {
    // Marked whatever the interaction mask, which only the shade pass reads
    let pick_ends = ((a.state_flags ^ b.state_flags) & STATE_PICKED) != 0u;
    let edge = EDGE_LOCATION | select(0u, EDGE_PICK, pick_ends);

    let terrain_a = terrain_class(a.state_flags);
    let terrain_b = terrain_class(b.state_flags);
    if (terrain_a == terrain_b) {
        let owner = terrain_a == TERRAIN_LAND && a.border_color != b.border_color;
        return edge | select(0u, EDGE_OWNER, owner);
    }

    let terrain = vec2<u32>(terrain_a, terrain_b);
    let coast = any(terrain == vec2<u32>(TERRAIN_WATER));
    let frontier = any(terrain == vec2<u32>(TERRAIN_LAND))
        && any(terrain == vec2<u32>(TERRAIN_UNOWNED));
    return edge
        | select(0u, EDGE_COAST, coast)
        | select(0u, EDGE_OWNER, frontier);
}

// The distances from a pixel to the nearest pixel that touches an edge of
// each kind, in the order of `EDGE_KINDS`, take 4 bits each in a texel.
// `MAX_EDGE_REACH` in the renderer keeps them below `NO_EDGE`.
const NO_EDGE = 15u;
const DISTANCE_SHIFTS = vec4<u32>(0u, 4u, 8u, 12u);

fn owner_at(p: vec2<i32>) -> u32 {
    let band = vec2<i32>(i32(uniforms.guard_band_x), i32(uniforms.guard_band_y));
    return location_at(resolved_id(p - band)).border_color;
}

@fragment
fn fs_edges(in: VertexOutput) -> @location(0) u32 {
    let p = vec2<i32>(in.position.xy);
    let id = edge_input_at(p);
    let around = vec4<u32>(
        edge_input_at(p + vec2<i32>(1, 0)),
        edge_input_at(p + vec2<i32>(0, 1)),
        edge_input_at(p - vec2<i32>(1, 0)),
        edge_input_at(p - vec2<i32>(0, 1)),
    );
    if (all(around == vec4<u32>(id))) {
        return 0u;
    }
    let location = location_at(id);
    var edges = 0u;
    for (var i = 0; i < 4; i++) {
        if (around[i] != id) {
            edges |= edges_between(location, location_at(around[i]));
        }
    }
    return edges;
}

@fragment
fn fs_edge_rows(in: VertexOutput) -> @location(0) u32 {
    let p = vec2<i32>(in.position.xy);
    var distances = vec4<u32>(NO_EDGE);
    for (var d = i32(uniforms.edge_reach) - 1; d >= 0; d--) {
        let edges = edge_input_at(p - vec2<i32>(d, 0)) | edge_input_at(p + vec2<i32>(d, 0));
        let found = (vec4<u32>(edges) & EDGE_KINDS) != vec4<u32>(0u);
        distances = select(distances, vec4<u32>(u32(d)), found);
    }
    let packed = distances << DISTANCE_SHIFTS;
    return packed.x | packed.y | packed.z | packed.w;
}

fn row_distances(p: vec2<i32>) -> vec4<u32> {
    return (vec4<u32>(edge_input_at(p)) >> DISTANCE_SHIFTS) & vec4<u32>(15u);
}

// Distance of an edge that is not within reach
const FAR = 0xffffffffu;

// The distances from a pixel to the far side of the nearest edge of each
// kind, in L1 (diamond) pixels, or FAR. A pixel that touches an edge is at
// distance 1.
struct Edges {
    location: u32,
    owner: u32,
    coast: u32,
    pick: u32,
}

// The edges around a pixel. Only a pixel that needs its owner edge pays for
// the search that makes that distance exact. Others get FAR.
fn edges_around(p: vec2<i32>, needs_owner: bool) -> Edges {
    // Without borders, a pick or bands, the edge passes do not run
    if (uniforms.edge_reach == 0u) {
        return Edges(FAR, FAR, FAR, FAR);
    }
    var nearest = row_distances(p);
    for (var d = 1; d < i32(uniforms.edge_reach); d++) {
        let above = row_distances(p - vec2<i32>(0, d));
        let below = row_distances(p + vec2<i32>(0, d));
        nearest = min(nearest, min(above, below) + u32(d));
    }
    // The distances do not say whose edge they lead to. Where a border between
    // two other owners ends at a narrow lake, it is within reach of the
    // opposite shore. The shore is then the nearer edge, so only a pixel with
    // a nearer edge needs the search.
    if (!needs_owner) {
        nearest.y = NO_EDGE;
    } else if (nearest.x < nearest.y && nearest.y != NO_EDGE) {
        nearest.y = own_edge_distance(p, nearest.y);
    }
    let far = select(nearest + 1u, vec4<u32>(FAR), nearest == vec4<u32>(NO_EDGE));
    return Edges(far.x, far.y, far.z, far.w);
}

// The distance from a pixel to the nearest pixel of the same owner that
// touches an owner edge. The nearest owner edge of all is at `start`, and most
// are of this owner, so a search outward from there ends soon.
fn own_edge_distance(p: vec2<i32>, start: u32) -> u32 {
    let owner = owner_at(p);
    for (var d = i32(start); d < i32(uniforms.edge_reach); d++) {
        for (var x = -d; x <= d; x++) {
            let y = d - abs(x);
            if (is_own_edge(p + vec2<i32>(x, y), owner)
                || is_own_edge(p + vec2<i32>(x, -y), owner)) {
                return u32(d);
            }
        }
    }
    return NO_EDGE;
}

fn is_own_edge(p: vec2<i32>, owner: u32) -> bool {
    return row_distances(p).y == 0u && owner_at(p) == owner;
}
