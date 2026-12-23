// Edge passes: find how far each pixel is from the edges around it.
//
// Two fullscreen passes run between resolve and shade. The first marks the
// pixels that touch an edge, and the second finds the nearest marks along
// each row. The shade pass then looks along its column with `edges_around`.
// Split this way, a pixel reads a few texels for each pixel of border width.
// A search of the area around it reads the square of that.
//
// The renderer appends this file to shade.wgsl, whose declarations it uses.

// What the pass before wrote: location indices for `fs_edges`, its marks for
// `fs_edge_rows`, and the distances along rows for the shade pass
@group(0) @binding(3) var edge_input: texture_2d<u32>;

fn edge_input_at(p: vec2<i32>) -> u32 {
    let last = vec2<i32>(textureDimensions(edge_input)) - vec2<i32>(1);
    return textureLoad(edge_input, clamp(p, vec2<i32>(0), last), 0).r;
}

// The kinds of edge between two locations.
//
// Only owned land has an owner, and its frontier with unowned land counts as
// an owner edge. Two owners whose land does not touch, as on the shores of a
// strait, have no edge, however near they are on screen. A coast is an edge
// between water and anything else.
const EDGE_LOCATION = 1u;
const EDGE_OWNER = 2u;
const EDGE_COAST = 4u;
const EDGE_KINDS = vec3<u32>(EDGE_LOCATION, EDGE_OWNER, EDGE_COAST);

fn edges_between(a: Location, b: Location) -> u32 {
    let terrain_a = terrain_class(a.state_flags);
    let terrain_b = terrain_class(b.state_flags);
    if (terrain_a == terrain_b) {
        let owner = terrain_a == TERRAIN_LAND && a.border_color != b.border_color;
        return EDGE_LOCATION | select(0u, EDGE_OWNER, owner);
    }

    let terrain = vec2<u32>(terrain_a, terrain_b);
    let coast = any(terrain == vec2<u32>(TERRAIN_WATER));
    let frontier = any(terrain == vec2<u32>(TERRAIN_LAND))
        && any(terrain == vec2<u32>(TERRAIN_UNOWNED));
    return EDGE_LOCATION
        | select(0u, EDGE_COAST, coast)
        | select(0u, EDGE_OWNER, frontier);
}

// The distances from a pixel to the nearest pixel that touches an edge of
// each kind, in the order of `EDGE_KINDS`, take 4 bits each in a texel
const NO_EDGE = 15u;
const DISTANCE_SHIFTS = vec3<u32>(0u, 4u, 8u);

// How far to look for an edge: the width of an owner border and its light
// band, which is more than the width of a location border
fn edge_reach() -> i32 {
    return i32(min(uniforms.owner_border_radius + uniforms.owner_glow_radius, NO_EDGE));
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
    var distances = vec3<u32>(NO_EDGE);
    for (var d = edge_reach() - 1; d >= 0; d--) {
        let edges = edge_input_at(p - vec2<i32>(d, 0)) | edge_input_at(p + vec2<i32>(d, 0));
        let found = (vec3<u32>(edges) & EDGE_KINDS) != vec3<u32>(0u);
        distances = select(distances, vec3<u32>(u32(d)), found);
    }
    let packed = distances << DISTANCE_SHIFTS;
    return packed.x | packed.y | packed.z;
}

fn row_distances(p: vec2<i32>) -> vec3<u32> {
    return (vec3<u32>(edge_input_at(p)) >> DISTANCE_SHIFTS) & vec3<u32>(15u);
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
}

// The edges around a pixel of the resolved texture
fn edges_around(p: vec2<i32>) -> Edges {
    var nearest = row_distances(p);
    for (var d = 1; d < edge_reach(); d++) {
        let above = row_distances(p - vec2<i32>(0, d));
        let below = row_distances(p + vec2<i32>(0, d));
        nearest = min(nearest, min(above, below) + u32(d));
    }
    let far = select(nearest + 1u, vec3<u32>(FAR), nearest == vec3<u32>(NO_EDGE));
    return Edges(far.x, far.y, far.z);
}
