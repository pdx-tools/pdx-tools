use super::vertex_buffer;
use std::sync::{Arc, Mutex, MutexGuard};

use bytemuck::{Pod, Zeroable};

use crate::{BorderLine, GpuColor, PhysicalSize, RenderLayer, ViewportBounds, WorldLength};

/// Lines over the map, such as the front of a war. They are as wide on the
/// screen at every zoom.
///
/// A clone is a handle to the same lines: give one to the renderer and keep
/// one to change them. The renderer does not see a change, so also request a
/// frame. Another renderer needs a layer of its own, see
/// [`copy_from`](Self::copy_from).
#[derive(Debug, Clone)]
pub struct LineLayer(Arc<Mutex<State>>);

/// How lines look, in logical pixels
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LineStyle {
    pub color: GpuColor,
    pub width: f32,
    /// The edge on both sides of the line, so that it shows on any color
    pub casing_color: GpuColor,
    pub casing_width: f32,
    /// Lines shorter than this on the screen are not drawn. Joined lines
    /// count as one.
    pub min_open: f32,
    /// The same for lines that go around something
    pub min_closed: f32,
}

#[derive(Debug)]
struct State {
    world_width: f32,
    drawn: Option<Drawn>,
    /// The points are not on the GPU yet
    is_new: bool,
    /// The device and the format of the map, from when it takes the layer
    target: Option<(wgpu::Device, wgpu::TextureFormat, PhysicalSize<u32>)>,
    gpu: Option<Gpu>,
}

#[derive(Debug, Clone)]
struct Drawn {
    points: Arc<[Point]>,
    style: LineStyle,
}

/// A point of a line, as `Piece` in the shader takes it
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Pod, Zeroable)]
struct Point {
    position: [f32; 2],
    side: [f32; 2],
    tip: f32,
    length: f32,
}

const POINT_SIZE: u64 = std::mem::size_of::<Point>() as u64;

/// `Uniforms` in the shader
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct Uniforms {
    view_origin: [f32; 2],
    scale: [f32; 2],
    target_size: [f32; 2],
    world_width: f32,
    half_width: f32,
    color: [f32; 4],
    min_open: f32,
    min_closed: f32,
    _pad: [f32; 2],
}

/// The casing, then the line over it. All of the casing comes first, or that
/// of one piece would cover the line of another.
const PASSES: usize = 2;

#[derive(Debug)]
struct Gpu {
    pipeline: wgpu::RenderPipeline,
    passes: [(wgpu::Buffer, wgpu::BindGroup); PASSES],
    points: Option<wgpu::Buffer>,
    pieces: u32,
}

impl LineLayer {
    /// A layer for a world of this width
    pub fn new(world_width: WorldLength<u32>) -> Self {
        Self(Arc::new(Mutex::new(State {
            world_width: world_width.value as f32,
            drawn: None,
            is_new: false,
            target: None,
            gpu: None,
        })))
    }

    /// Show these lines in place of the ones before. True when that changes
    /// what the map shows.
    pub fn show(&self, lines: &[BorderLine], style: LineStyle) -> bool {
        let points = lines.iter().flat_map(points_of).collect::<Vec<_>>();
        let drawn = (!points.is_empty()).then(|| Drawn {
            points: points.into(),
            style,
        });
        self.set(drawn)
    }

    /// Show the lines of another layer, which can be on another GPU device
    pub fn copy_from(&self, other: &Self) {
        let drawn = other.state().drawn.clone();
        self.set(drawn);
    }

    fn set(&self, drawn: Option<Drawn>) -> bool {
        let mut state = self.state();
        let same_points = match (&state.drawn, &drawn) {
            (Some(old), Some(new)) => old.points == new.points,
            (None, None) => return false,
            _ => false,
        };
        let same_style = state.drawn.as_ref().map(|d| d.style) == drawn.as_ref().map(|d| d.style);
        state.is_new |= !same_points;
        state.drawn = drawn;
        !same_points || !same_style
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().expect("the line lock is not poisoned")
    }
}

impl RenderLayer for LineLayer {
    fn resize(&mut self, config: &wgpu::SurfaceConfiguration, device: &wgpu::Device) {
        let size = PhysicalSize::new(config.width, config.height);
        self.state().target = Some((device.clone(), config.format, size));
    }

    fn update(&mut self, queue: &wgpu::Queue, viewport: &ViewportBounds) {
        let state = &mut *self.state();
        let (Some(drawn), Some((device, format, size))) = (&state.drawn, &state.target) else {
            return;
        };
        // Most maps have no lines, so the pipeline waits for the first
        let gpu = state.gpu.get_or_insert_with(|| Gpu::new(device, *format));
        if std::mem::take(&mut state.is_new) {
            gpu.set_points(device, queue, &drawn.points);
        }

        let rect = viewport.drawn_on(*size).rect;
        let scale = [
            size.width as f32 / rect.size.width,
            size.height as f32 / rect.size.height,
        ];
        let display_scale = size.width as f32 / viewport.rect.size.width / viewport.zoom_level;
        let style = &drawn.style;
        let half_width = style.width / 2.0;
        for ((buffer, _), (half_width, color)) in gpu.passes.iter().zip([
            (half_width + style.casing_width, style.casing_color),
            (half_width, style.color),
        ]) {
            let [r, g, b] = <[u8; 3]>::from(color).map(|channel| f32::from(channel) / 255.0);
            let uniforms = Uniforms {
                view_origin: [rect.origin.x, rect.origin.y],
                scale,
                target_size: [size.width as f32, size.height as f32],
                world_width: state.world_width,
                half_width: half_width * display_scale,
                color: [r, g, b, 1.0],
                min_open: style.min_open / viewport.zoom_level,
                min_closed: style.min_closed / viewport.zoom_level,
                _pad: [0.0; 2],
            };
            queue.write_buffer(buffer, 0, bytemuck::bytes_of(&uniforms));
        }
    }

    fn draw(
        &self,
        pass: &mut wgpu::RenderPass<'_>,
        _viewport: &ViewportBounds,
        _size: PhysicalSize<u32>,
    ) {
        let state = self.state();
        let (Some(_), Some(gpu)) = (&state.drawn, &state.gpu) else {
            return;
        };
        let Some(points) = &gpu.points else { return };
        pass.set_pipeline(&gpu.pipeline);
        pass.set_vertex_buffer(0, points.slice(..));
        pass.set_vertex_buffer(1, points.slice(POINT_SIZE..));
        for (_, bind_group) in &gpu.passes {
            pass.set_bind_group(0, bind_group, &[]);
            pass.draw(0..4, 0..gpu.pieces);
        }
    }
}

/// The points of a line for the shader, with a round tip at each end of an
/// open one
fn points_of(line: &BorderLine) -> impl Iterator<Item = Point> + '_ {
    let at = |i: usize| [line.points[i].x, line.points[i].y];
    let last = line.points.len() - 1;
    // The direction from a point to the next
    let toward = move |from: usize, to: usize| {
        let ([ax, ay], [bx, by]) = (at(from), at(to));
        let length = (bx - ax).hypot(by - ay).max(f32::EPSILON);
        [(bx - ax) / length, (by - ay) / length]
    };
    let length = if line.is_open {
        line.joined_length
    } else {
        -line.joined_length
    };

    let point = move |i: usize| {
        let before = match i {
            0 if line.is_ring => toward(last - 1, last),
            0 => toward(0, 1),
            _ => toward(i - 1, i),
        };
        let after = match i {
            _ if i < last => toward(i, i + 1),
            _ if line.is_ring => toward(0, 1),
            _ => before,
        };
        let (x, y) = (before[0] + after[0], before[1] + after[1]);
        let sum = x.hypot(y);
        // The corner of a bend is where the edges of both pieces meet. A sharp
        // bend would put it far away.
        const MAX_CORNER: f32 = 2.0;
        let side = if sum < 2.0 / MAX_CORNER {
            [-before[1], before[0]]
        } else {
            let corner = 2.0 / (sum * sum);
            [-y * corner, x * corner]
        };
        Point {
            position: at(i),
            side,
            tip: 0.0,
            length,
        }
    };
    let tip = move |i: usize, tip: f32| (!line.is_ring).then(|| Point { tip, ..point(i) });
    let points = tip(0, -1.0)
        .into_iter()
        .chain((0..=last).map(point))
        .chain(tip(last, 1.0));
    let count = line.points.len() + if line.is_ring { 0 } else { 2 };
    points.enumerate().map(move |(i, point)| Point {
        length: if i + 1 == count { 0.0 } else { point.length },
        ..point
    })
}

impl Gpu {
    fn new(device: &wgpu::Device, format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Line Shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("../shaders/line.wgsl").into()),
        });
        let start = wgpu::vertex_attr_array![
            0 => Float32x2, 1 => Float32x2, 2 => Float32, 3 => Float32,
        ];
        let end = wgpu::vertex_attr_array![4 => Float32x2, 5 => Float32x2, 6 => Float32];
        let points = |attributes| {
            Some(wgpu::VertexBufferLayout {
                array_stride: POINT_SIZE,
                step_mode: wgpu::VertexStepMode::Instance,
                attributes,
            })
        };
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Line Pipeline"),
            layout: None,
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                buffers: &[points(&start), points(&end)],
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
        let passes = std::array::from_fn(|_| {
            let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Line Uniform Buffer"),
                size: std::mem::size_of::<Uniforms>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Line Bind Group"),
                layout: &pipeline.get_bind_group_layout(0),
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: buffer.as_entire_binding(),
                }],
            });
            (buffer, bind_group)
        });
        Self {
            pipeline,
            passes,
            points: None,
            pieces: 0,
        }
    }

    fn set_points(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, points: &[Point]) {
        let contents: &[u8] = bytemuck::cast_slice(points);
        self.pieces = points.len() as u32 - 1;
        match &self.points {
            Some(buffer) if buffer.size() >= contents.len() as u64 => {
                queue.write_buffer(buffer, 0, contents);
            }
            _ => {
                self.points = Some(vertex_buffer(device, queue, "Line Point Buffer", contents));
            }
        }
    }
}
