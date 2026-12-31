use std::borrow::Cow;
use std::sync::{Arc, Mutex, MutexGuard};

use bytemuck::{Pod, Zeroable};

use crate::{PhysicalSize, RenderLayer, ViewportBounds, WorldPoint};

/// Labels over the map, as its names. They are drawn in the pass that draws
/// the map, so that the two can not show a frame apart.
///
/// A clone is a handle to the same labels: give one to the renderer and keep
/// one to change them. The renderer does not see a change, so also request a
/// frame.
#[derive(Debug, Clone, Default)]
pub struct LabelLayer(Arc<Mutex<State>>);

/// A part of the atlas, shown on the render target
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Label {
    /// The middle of the label, in the world. A point past the edge of the
    /// world is on the next copy of it.
    pub center: WorldPoint<f32>,
    /// Its width and height on the target, in pixels
    pub size: [f32; 2],
    /// Its clockwise turn, in radians
    pub angle: f32,
    /// How opaque it is, from 0 to 1
    pub alpha: f32,
    /// Its picture: `[x, y, width, height]` in the atlas
    pub picture: [f32; 4],
}

#[derive(Debug, Default)]
struct State {
    labels: Vec<Label>,
    /// Pictures that wait for the labels that show them, so that a picture
    /// does not replace the one under a label before that label goes
    loaded: Vec<Picture>,
    uploads: Vec<Picture>,
    gpu: Option<Gpu>,
}

/// Pixels on their way to the atlas
#[derive(Debug)]
struct Picture {
    x: u32,
    y: u32,
    width: u32,
    rgba: Vec<u8>,
}

#[derive(Debug)]
struct Gpu {
    device: wgpu::Device,
    pipeline: wgpu::RenderPipeline,
    atlas: wgpu::Texture,
    bind_group: wgpu::BindGroup,
    target: PhysicalSize<u32>,
    /// The labels of the next draw
    instances: Option<(wgpu::Buffer, u32)>,
}

impl LabelLayer {
    /// The size of the atlas that holds the pictures of labels
    pub const ATLAS_SIZE: PhysicalSize<u32> = PhysicalSize::new(4096, 2048);

    /// Put a picture in the atlas, with its top left corner at `x`, `y`, with
    /// the next labels that are shown. Its colors are not premultiplied, as a
    /// canvas gives them.
    pub fn load(&self, x: u32, y: u32, width: u32, mut rgba: Vec<u8>) {
        for pixel in rgba.as_chunks_mut::<4>().0 {
            let alpha = u16::from(pixel[3]);
            for channel in &mut pixel[..3] {
                *channel = ((u16::from(*channel) * alpha + 127) / 255) as u8;
            }
        }
        self.state().loaded.push(Picture { x, y, width, rgba });
    }

    /// Show these labels in place of the ones before. True when that, or a
    /// picture loaded since, changes what the map shows.
    pub fn show(&self, labels: Vec<Label>) -> bool {
        let mut state = self.state();
        let state = &mut *state;
        let changed = state.labels != labels || !state.loaded.is_empty();
        state.labels = labels;
        state.uploads.append(&mut state.loaded);
        changed
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().expect("the label lock is not poisoned")
    }
}

impl RenderLayer for LabelLayer {
    fn resize(&mut self, config: &wgpu::SurfaceConfiguration, device: &wgpu::Device) {
        let target = PhysicalSize::new(config.width, config.height);
        let mut state = self.state();
        let gpu = state
            .gpu
            .get_or_insert_with(|| Gpu::new(device, config.format, target));
        gpu.target = target;
    }

    fn update(&mut self, queue: &wgpu::Queue, viewport: &ViewportBounds) {
        let state = &mut *self.state();
        let Some(gpu) = &mut state.gpu else { return };
        for picture in state.uploads.drain(..) {
            gpu.write(queue, &picture);
        }
        let instances: Vec<Instance> = state
            .labels
            .iter()
            .map(|label| Instance::new(label, viewport, gpu.target))
            .collect();
        gpu.set_instances(queue, &instances);
    }

    fn draw(
        &self,
        pass: &mut wgpu::RenderPass<'_>,
        _viewport: &ViewportBounds,
        _size: PhysicalSize<u32>,
    ) {
        let state = self.state();
        let Some(gpu) = &state.gpu else { return };
        let Some((buffer, count)) = &gpu.instances else {
            return;
        };
        pass.set_pipeline(&gpu.pipeline);
        pass.set_bind_group(0, &gpu.bind_group, &[]);
        pass.set_vertex_buffer(0, buffer.slice(..));
        pass.draw(0..4, 0..*count);
    }
}

/// A label as the shader takes it
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Instance {
    center: [f32; 2],
    across: [f32; 2],
    down: [f32; 2],
    uv_origin: [f32; 2],
    uv_size: [f32; 2],
    alpha: f32,
}

impl Instance {
    fn new(label: &Label, viewport: &ViewportBounds, target: PhysicalSize<u32>) -> Self {
        let view = viewport.rect;
        let center = [
            (label.center.x - view.origin.x) / view.size.width,
            (label.center.y - view.origin.y) / view.size.height,
        ];
        // Two units of clip space across the target, with y up
        let clip = [2.0 / target.width as f32, -2.0 / target.height as f32];
        let [width, height] = label.size.map(|length| length / 2.0);
        let (sin, cos) = label.angle.sin_cos();
        let atlas = LabelLayer::ATLAS_SIZE;
        let atlas = [atlas.width as f32, atlas.height as f32];
        let [x, y, w, h] = label.picture;
        Self {
            center: [center[0] * 2.0 - 1.0, 1.0 - center[1] * 2.0],
            across: [cos * width * clip[0], sin * width * clip[1]],
            down: [-sin * height * clip[0], cos * height * clip[1]],
            uv_origin: [x / atlas[0], y / atlas[1]],
            uv_size: [w / atlas[0], h / atlas[1]],
            alpha: label.alpha,
        }
    }
}

impl Gpu {
    fn new(device: &wgpu::Device, format: wgpu::TextureFormat, target: PhysicalSize<u32>) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Label Shader"),
            source: wgpu::ShaderSource::Wgsl(Cow::Borrowed(include_str!("../shaders/label.wgsl"))),
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Label Pipeline"),
            layout: None,
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<Instance>() as u64,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &wgpu::vertex_attr_array![
                        0 => Float32x2, 1 => Float32x2, 2 => Float32x2,
                        3 => Float32x2, 4 => Float32x2, 5 => Float32,
                    ],
                })],
                compilation_options: Default::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleStrip,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview_mask: None,
            cache: None,
        });
        let atlas = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Label Atlas"),
            size: wgpu::Extent3d {
                width: LabelLayer::ATLAS_SIZE.width,
                height: LabelLayer::ATLAS_SIZE.height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            // The map's colors are already gamma-encoded, and so are these.
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Label Sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Label Bind Group"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(
                        &atlas.create_view(&wgpu::TextureViewDescriptor::default()),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&sampler),
                },
            ],
        });
        Self {
            device: device.clone(),
            pipeline,
            atlas,
            bind_group,
            target,
            instances: None,
        }
    }

    fn write(&self, queue: &wgpu::Queue, picture: &Picture) {
        let Picture { x, y, width, rgba } = picture;
        let bytes_per_row = width * 4;
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.atlas,
                mip_level: 0,
                origin: wgpu::Origin3d { x: *x, y: *y, z: 0 },
                aspect: wgpu::TextureAspect::All,
            },
            rgba,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(bytes_per_row),
                rows_per_image: None,
            },
            wgpu::Extent3d {
                width: *width,
                height: rgba.len() as u32 / bytes_per_row,
                depth_or_array_layers: 1,
            },
        );
    }

    fn set_instances(&mut self, queue: &wgpu::Queue, instances: &[Instance]) {
        if instances.is_empty() {
            self.instances = None;
            return;
        }
        let contents: &[u8] = bytemuck::cast_slice(instances);
        match &mut self.instances {
            Some((buffer, count)) if buffer.size() >= contents.len() as u64 => {
                queue.write_buffer(buffer, 0, contents);
                *count = instances.len() as u32;
            }
            _ => {
                // A browser throws when it has to map a new buffer of a GPU that it lost, and that
                // would end the map. So the queue fills this one.
                let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("Label Instance Buffer"),
                    size: contents.len() as u64,
                    usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                });
                queue.write_buffer(&buffer, 0, contents);
                self.instances = Some((buffer, instances.len() as u32));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_new_labels_or_pictures_change_the_map() {
        let layer = LabelLayer::default();
        let label = Label {
            center: WorldPoint::new(20.0, 12.0),
            size: [8.0, 4.0],
            angle: 0.0,
            alpha: 1.0,
            picture: [0.0, 0.0, 1.0, 1.0],
        };
        assert!(layer.show(vec![label]));
        assert!(!layer.show(vec![label]));
        assert!(layer.show(vec![Label {
            alpha: 0.5,
            ..label
        }]));

        // A new picture can be in the place of the one that a label shows, so
        // it goes to the atlas with the labels shown after it.
        layer.load(0, 0, 1, vec![255; 4]);
        assert!(layer.state().uploads.is_empty());
        assert!(layer.show(vec![Label {
            alpha: 0.5,
            ..label
        }]));
        assert_eq!(layer.state().uploads.len(), 1);
    }
}
