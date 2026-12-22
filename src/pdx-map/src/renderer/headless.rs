use super::{GpuContext, GpuWorldTiles, LayerId, MapRenderer, MapResources, MapScene, RenderLayer};
use crate::error::{RenderError, RenderErrorKind};
use crate::image::{Strip, StripPlan};
use crate::{
    LocationArrays, LocationFlags, PhysicalSize, ViewportBounds, WorldPoint, WorldRect, WorldSize,
};
use std::sync::mpsc;

fn offscreen_surface_config(
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
) -> wgpu::SurfaceConfiguration {
    wgpu::SurfaceConfiguration {
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        format,
        width,
        height,
        present_mode: wgpu::PresentMode::Fifo,
        alpha_mode: wgpu::CompositeAlphaMode::Opaque,
        view_formats: vec![],
        desired_maximum_frame_latency: 2,
        color_space: wgpu::SurfaceColorSpace::Auto,
    }
}

/// Draws the map without a window and reads the picture back.
///
/// The captures are synchronous: they keep the calling thread busy until the
/// GPU is done. An async caller picks the thread, such as with tokio's
/// `block_in_place`. Browsers cannot wait on the GPU, so wasm builds do not
/// have this type.
pub struct HeadlessMapRenderer {
    gpu: GpuContext,
    scene: MapScene,

    // Offscreen rendering target, sized by the latest capture
    target: Option<wgpu::Texture>,
    staging_buffer: Option<wgpu::Buffer>,
    target_config: wgpu::SurfaceConfiguration,

    // Physical pixels per logical pixel of the simulated display
    scale_factor: f32,
}

/// Palette values are already gamma-encoded, so render to a linear target to
/// avoid double encoding
const HEADLESS_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

impl HeadlessMapRenderer {
    /// Create a headless map renderer from initialized GPU context and texture data
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.headless.new", skip(gpu, world), level = "info")
    )]
    pub fn new(gpu: GpuContext, world: GpuWorldTiles) -> Result<HeadlessMapRenderer, RenderError> {
        let renderer = MapRenderer::new(&gpu, world.hemisphere_size());
        let resources = MapResources::new(&gpu, world);
        let mut scene = MapScene::new(renderer, resources);
        scene.config_mut().disable_interactions();
        Ok(HeadlessMapRenderer {
            gpu,
            scene,
            target: None,
            staging_buffer: None,
            target_config: offscreen_surface_config(1, 1, HEADLESS_FORMAT),
            scale_factor: 1.0,
        })
    }

    /// Set the scale factor of the display to simulate.
    ///
    /// Borders and stripes are measured in logical pixels, so a scale factor
    /// of 2.0 renders them twice as wide, as a 2x display would show them.
    /// The default is 1.0.
    pub fn set_scale_factor(&mut self, scale_factor: f32) {
        self.scale_factor = scale_factor;
    }

    /// Render a viewport, scaled to fill an image of `size`, with its layers,
    /// and read back the bytes. Blocks until the GPU is done.
    #[cfg_attr(feature = "tracing", tracing::instrument(name = "pdx-map.headless.capture-viewport", skip(self), fields(bounds = %bounds)))]
    pub fn capture_viewport(
        &mut self,
        bounds: ViewportBounds,
        size: PhysicalSize<u32>,
    ) -> Result<PdxBufferView<'_>, RenderError> {
        self.ensure_target(size)?;
        self.render(bounds, true)
    }

    /// Render a rectangle of the world at one pixel per world pixel and
    /// return the RGBA image, as wide and tall as the rectangle. Blocks until
    /// the GPU is done.
    ///
    /// An image wider than one render target renders in the strips of a
    /// [`StripPlan`], so borders continue across the seams. Layers are not
    /// drawn, since each belongs to one render target: write overlays over
    /// the finished image instead.
    #[cfg_attr(feature = "tracing", tracing::instrument(name = "pdx-map.headless.capture-world", skip(self), fields(rect = %rect)))]
    pub fn capture_world(&mut self, rect: WorldRect<u32>) -> Result<Vec<u8>, RenderError> {
        let plan = StripPlan::new(rect.size.width, self.gpu.max_texture_dimension());
        let height = rect.size.height;
        self.ensure_target(PhysicalSize::new(plan.render_width(), height))?;

        let mut image = StitchedImage::new(PhysicalSize::new(rect.size.width, height));
        for &strip in plan.strips() {
            let origin = WorldPoint::new(rect.origin.x + strip.x, rect.origin.y);
            // The render derives the zoom from the target size
            let bounds = ViewportBounds::new(WorldRect::new(
                origin,
                WorldSize::new(plan.render_width(), height),
            ));
            let view = self.render(bounds, false)?;
            let strip_bytes = strip.width as usize * 4;
            image.write_strip(strip, view.rows().map(|row| &row[..strip_bytes]));
            view.finish();
        }
        Ok(image.into_inner())
    }

    /// Make the render target `size`, and let the layers know when it
    /// changes.
    fn ensure_target(&mut self, size: PhysicalSize<u32>) -> Result<(), RenderError> {
        let max = self.gpu.max_texture_dimension();
        let fits = |length: u32| (1..=max).contains(&length);
        if !fits(size.width) || !fits(size.height) {
            return Err(RenderError::new(RenderErrorKind::TargetSize { size, max }));
        }

        let unchanged =
            self.target_config.width == size.width && self.target_config.height == size.height;
        if self.target.is_some() && unchanged {
            return Ok(());
        }

        self.target = Some(
            self.gpu
                .gpu
                .device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some("Viewport Offscreen Texture"),
                    size: wgpu::Extent3d {
                        width: size.width,
                        height: size.height,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: HEADLESS_FORMAT,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
                    view_formats: &[],
                    texture_binding_view_dimension: None,
                }),
        );
        self.target_config.width = size.width;
        self.target_config.height = size.height;
        self.staging_buffer = None;
        self.scene.resize_layers(&self.target_config);
        Ok(())
    }

    /// Render `bounds` to the render target and read back the bytes
    fn render(
        &mut self,
        bounds: ViewportBounds,
        draw_layers: bool,
    ) -> Result<PdxBufferView<'_>, RenderError> {
        let target = self.target.as_ref().expect("render target to be created");
        let texture_width = target.width();
        let texture_height = target.height();

        // The zoom level that fits the world bounds into the target.
        // zoom = logical pixels / world_units
        let zoom_x = texture_width as f32 / self.scale_factor / bounds.rect.size.width;
        let zoom_y = texture_height as f32 / self.scale_factor / bounds.rect.size.height;
        let render_bounds = ViewportBounds {
            rect: bounds.rect,
            zoom_level: zoom_x.max(zoom_y),
        };

        // Calculate aligned bytes per row for GPU copy
        const COPY_BYTES_PER_ROW_ALIGNMENT: u32 = 256;
        let unpadded_bytes_per_row = texture_width * 4;

        // Align a value to the given alignment (power of 2)
        let alignment = COPY_BYTES_PER_ROW_ALIGNMENT;
        let padded_bytes_per_row = unpadded_bytes_per_row.div_ceil(alignment) * alignment;

        // Create staging buffer if it doesn't exist or has wrong size
        let buffer_size = (padded_bytes_per_row * texture_height) as u64;
        if self
            .staging_buffer
            .as_ref()
            .is_none_or(|b| b.size() != buffer_size)
        {
            self.staging_buffer =
                Some(self.scene.device().create_buffer(&wgpu::BufferDescriptor {
                    label: Some("Viewport Staging Buffer"),
                    size: buffer_size,
                    usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                }));
        }

        let staging_buffer = self.staging_buffer.as_ref().unwrap();
        let target = self.target.as_ref().expect("render target to be created");

        let mut encoder =
            self.scene
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("Offscreen Render Encoder"),
                });

        let render_view = target.create_view(&wgpu::TextureViewDescriptor::default());

        let queue = &self.gpu.gpu.queue;
        if draw_layers {
            self.scene.update_layers(queue, &render_bounds);
        }

        let size = PhysicalSize::new(texture_width, texture_height);
        let frame = self
            .scene
            .prepare_frame(queue, render_bounds, size, HEADLESS_FORMAT);

        self.scene.renderer().resolve(&mut encoder, &frame);

        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Offscreen Map Render Pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &render_view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                    depth_slice: None,
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });

            if draw_layers {
                self.scene.draw(&mut pass, &frame, &render_bounds, size);
            } else {
                self.scene.renderer().draw(&mut pass, &frame);
            }
        }

        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: target,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: staging_buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(padded_bytes_per_row),
                    rows_per_image: Some(texture_height),
                },
            },
            wgpu::Extent3d {
                width: texture_width,
                height: texture_height,
                depth_or_array_layers: 1,
            },
        );

        queue.submit(Some(encoder.finish()));

        // Read back results
        let buffer_slice = staging_buffer.slice(..buffer_size);
        let (sender, receiver) = mpsc::channel();
        buffer_slice.map_async(wgpu::MapMode::Read, move |result| {
            let _ = sender.send(result);
        });

        self.scene
            .device()
            .poll(wgpu::PollType::wait_indefinitely())?;
        // Renders on other threads share the device, and one of their polls can
        // still be running the callback of this buffer
        receiver.recv()??;

        let data = buffer_slice.get_mapped_range()?;

        Ok(PdxBufferView::new(
            staging_buffer,
            data,
            texture_width,
            padded_bytes_per_row,
        ))
    }

    pub fn set_location_borders(&mut self, enabled: bool) {
        self.scene.config_mut().enable_location_borders = enabled;
    }

    pub fn set_owner_borders(&mut self, enabled: bool) {
        self.scene.config_mut().enable_owner_borders = enabled;
    }

    pub fn add_layer(&mut self, layer: impl RenderLayer + 'static) -> LayerId {
        self.scene.add_layer(layer, &self.target_config)
    }

    pub fn set_layer_visible(&mut self, id: LayerId, visible: bool) {
        if let Some(shown) = self.scene.layer_visible_mut(id) {
            *shown = visible;
        }
    }

    pub fn update_locations(&mut self, arrays: &LocationArrays) {
        let queue = &self.gpu.gpu.queue;
        self.scene.update_locations(queue, arrays);
    }

    pub fn set_interaction_mask(&mut self, mask: LocationFlags) {
        self.scene.config_mut().set_interaction_mask(mask);
    }
}

#[derive(Debug)]
pub struct PdxBufferView<'a> {
    buffer: &'a wgpu::Buffer,
    view: Option<wgpu::BufferView>,
    width: u32,
    stride: u32,
}

impl<'a> PdxBufferView<'a> {
    pub fn new(buffer: &'a wgpu::Buffer, view: wgpu::BufferView, width: u32, stride: u32) -> Self {
        Self {
            buffer,
            view: Some(view),
            width,
            stride,
        }
    }

    pub fn rows(&self) -> impl ExactSizeIterator<Item = &[u8]> + use<'_> {
        let unpadded_bytes = (self.width * 4) as usize;
        self.view
            .as_ref()
            .expect("buffer is not finished")
            .chunks_exact(self.stride as usize)
            .map(move |row| &row[..unpadded_bytes])
    }

    pub fn finish(mut self) {
        self.finish_internal();
    }

    fn finish_internal(&mut self) {
        if let Some(view) = self.view.take() {
            drop(view);
            self.buffer.unmap();
        }
    }
}

impl Drop for PdxBufferView<'_> {
    fn drop(&mut self) {
        self.finish_internal();
    }
}

/// An RGBA image assembled from vertical strips rendered one at a time.
#[derive(Debug)]
struct StitchedImage {
    size: PhysicalSize<u32>,
    data: Vec<u8>,
}

impl StitchedImage {
    fn new(size: PhysicalSize<u32>) -> Self {
        Self {
            size,
            data: vec![0u8; (size.area() * 4) as usize],
        }
    }

    /// Write the rows of a strip over the image. There must be a row for
    /// every row of the image, each exactly as wide as the strip.
    fn write_strip<'a, I>(&mut self, strip: Strip, rows: I)
    where
        I: IntoIterator<Item = &'a [u8]>,
    {
        assert!(
            strip.x + strip.width <= self.size.width,
            "strip {strip:?} runs past an image {} wide",
            self.size.width
        );
        let full_row_bytes = (self.size.width * 4) as usize;
        let start = (strip.x * 4) as usize;
        let end = start + (strip.width * 4) as usize;

        let mut dest_rows = self.data.chunks_exact_mut(full_row_bytes);
        for src_row in rows {
            let dest_row = dest_rows
                .next()
                .expect("strip has more rows than the image");
            dest_row[start..end].copy_from_slice(src_row);
        }
        assert!(
            dest_rows.next().is_none(),
            "strip has fewer rows than the image"
        );
    }

    fn into_inner(self) -> Vec<u8> {
        self.data
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_fill_the_image() {
        let mut img = StitchedImage::new(PhysicalSize::new(5, 2));
        let left = [[10; 12], [11; 12]];
        let right = [[20; 8], [21; 8]];
        img.write_strip(Strip { x: 0, width: 3 }, left.iter().map(|row| &row[..]));
        img.write_strip(Strip { x: 3, width: 2 }, right.iter().map(|row| &row[..]));

        let result = img.into_inner();
        let px = |x: usize, y: usize| &result[(y * 5 + x) * 4..][..4];
        assert_eq!(px(2, 0), [10; 4]);
        assert_eq!(px(3, 0), [20; 4]);
        assert_eq!(px(4, 1), [21; 4]);
        assert_eq!(px(0, 1), [11; 4]);
    }
}
