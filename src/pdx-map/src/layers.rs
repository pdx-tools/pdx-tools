#[cfg(feature = "date-layer")]
mod date_layer;
mod label_layer;
mod line_layer;

#[cfg(feature = "date-layer")]
pub use date_layer::DateLayer;
pub use label_layer::{Label, LabelLayer};
pub use line_layer::{LineLayer, LineStyle};

/// A vertex buffer with `contents`, for a layer to write to again.
///
/// The queue fills it, as a browser throws when it has to map a new buffer of
/// a GPU that it lost, and that would end the map.
fn vertex_buffer(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    label: &str,
    contents: &[u8],
) -> wgpu::Buffer {
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(label),
        size: contents.len() as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&buffer, 0, contents);
    buffer
}
