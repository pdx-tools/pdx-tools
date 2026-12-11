// Labels over the map: each is a turned rectangle that shows a part of the
// atlas. See `layers/label_layer.rs`.

struct Label {
    // The middle of the label, and the way from there to the middle of its
    // right and bottom edges, in clip space
    @location(0) center: vec2<f32>,
    @location(1) across: vec2<f32>,
    @location(2) down: vec2<f32>,
    // The label's part of the atlas
    @location(3) uv_origin: vec2<f32>,
    @location(4) uv_size: vec2<f32>,
    @location(5) alpha: f32,
}

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) alpha: f32,
}

@group(0) @binding(0) var atlas: texture_2d<f32>;
@group(0) @binding(1) var atlas_sampler: sampler;

@vertex
fn vs_main(@builtin(vertex_index) index: u32, label: Label) -> VertexOutput {
    let corner = vec2<f32>(f32(index & 1u), f32(index >> 1u));
    let way = corner * 2.0 - 1.0;
    let position = label.center + label.across * way.x + label.down * way.y;
    let uv = label.uv_origin + label.uv_size * corner;
    return VertexOutput(vec4<f32>(position, 0.0, 1.0), uv, label.alpha);
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    // The atlas holds premultiplied colors, so this fades all four channels.
    return textureSampleLevel(atlas, atlas_sampler, in.uv, 0.0) * in.alpha;
}
