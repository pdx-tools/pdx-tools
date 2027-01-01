// Lines on the map, as wide on the screen at every zoom. See
// `layers/line_layer.rs`.
//
// Each instance is the piece between a point of a line and the next. The two
// pieces at a point share its corners there, so a bend has no gap and no
// overlap.

struct Uniforms {
    // The part of the world on the target: its origin, and physical pixels per
    // world pixel
    view_origin: vec2<f32>,
    scale: vec2<f32>,

    target_size: vec2<f32>,
    world_width: f32,
    // Physical pixels from the middle of the line to its edge
    half_width: f32,

    // Not premultiplied
    color: vec4<f32>,

    // In world pixels. Shorter lines are not drawn.
    min_open: f32,
    min_closed: f32,
    _pad0: f32,
    _pad1: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

struct Piece {
    @location(0) start: vec2<f32>,
    // From the middle of the line to its left edge, for a line one unit wide
    // on each side. Longer than 1 in a bend.
    @location(1) start_side: vec2<f32>,
    // How far the round end of a line goes past this point: -1, 0 or 1
    @location(2) start_tip: f32,
    // The length of the lines joined here, negative if they have no loose
    // end, and 0 at the last point of a line
    @location(3) start_length: f32,

    @location(4) end: vec2<f32>,
    @location(5) end_side: vec2<f32>,
    @location(6) end_tip: f32,
}

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    // From the middle of the line, across it and past its end. The edge of
    // the piece is at 1.
    @location(0) offset: vec2<f32>,
}

@vertex
fn vs_main(@builtin(vertex_index) index: u32, piece: Piece) -> VertexOutput {
    let min_length = select(uniforms.min_open, uniforms.min_closed, piece.start_length < 0.0);
    if (piece.start_length == 0.0 || abs(piece.start_length) < min_length) {
        // All four corners in one place draw nothing
        return VertexOutput(vec4<f32>(0.0, 0.0, 0.0, 1.0), vec2<f32>(0.0));
    }

    let at_end = (index & 2u) != 0u;
    let point = select(piece.start, piece.end, at_end);
    let side = select(piece.start_side, piece.end_side, at_end);
    let tip = select(piece.start_tip, piece.end_tip, at_end);
    let across = select(-1.0, 1.0, (index & 1u) != 0u);

    // The copy of the world nearest to the middle of the view
    let view_middle = uniforms.view_origin.x + uniforms.target_size.x / uniforms.scale.x * 0.5;
    let copy = round((view_middle - (piece.start.x + piece.end.x) * 0.5) / uniforms.world_width);
    let world = point + vec2<f32>(copy * uniforms.world_width, 0.0);

    // Half a pixel more, for the soft edge
    let reach = uniforms.half_width + 0.5;
    let forward = normalize(vec2<f32>(side.y, -side.x));
    let pixel = (world - uniforms.view_origin) * uniforms.scale
        + (side * across + forward * tip) * reach;
    let clip = pixel / uniforms.target_size * vec2<f32>(2.0, -2.0) + vec2<f32>(-1.0, 1.0);
    return VertexOutput(vec4<f32>(clip, 0.0, 1.0), vec2<f32>(across, tip));
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let distance = length(in.offset) * (uniforms.half_width + 0.5);
    let alpha = clamp(uniforms.half_width + 0.5 - distance, 0.0, 1.0) * uniforms.color.a;
    return vec4<f32>(uniforms.color.rgb * alpha, alpha);
}
