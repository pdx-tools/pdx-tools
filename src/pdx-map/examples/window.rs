//! A map in a native window.
//!
//! ```sh
//! cargo run -p pdx-map --example window
//! cargo run -p pdx-map --example window -- "Europa Universalis IV/map/provinces.bmp"
//! ```
//!
//! Without the path of a color-coded map image, it draws a generated map. Drag
//! or use WASD to pan, scroll to zoom, and click a location to give it to
//! another owner.

use pdx_map::{
    Clock, GpuColor, GpuLocationIdx, GpuSurfaceContext, InteractionController, KeyboardKey,
    LocationArrays, LocationFlags, LogicalPoint, LogicalSize, MouseButton, PhysicalSize, R16,
    RenderError, SpatialIndex, SurfaceMapRenderer, World, WorldLength, WorldTiles, default_clock,
};
use std::{error::Error, path::Path, sync::Arc, time::Duration};
use winit::{
    application::ApplicationHandler,
    dpi,
    event::{ElementState, MouseScrollDelta, WindowEvent},
    event_loop::{ActiveEventLoop, EventLoop},
    keyboard::{KeyCode, PhysicalKey},
    window::{Window, WindowId},
};

/// The owners' colors. An owner is an index into them.
const OWNERS: [GpuColor; 8] = [
    GpuColor::from_rgb(178, 58, 72),
    GpuColor::from_rgb(66, 110, 163),
    GpuColor::from_rgb(214, 162, 74),
    GpuColor::from_rgb(84, 140, 92),
    GpuColor::from_rgb(130, 90, 150),
    GpuColor::from_rgb(200, 120, 80),
    GpuColor::from_rgb(90, 160, 165),
    GpuColor::from_rgb(150, 150, 110),
];

/// How far the cursor may move, in logical pixels, for a press to be a click
/// and not a drag
const CLICK_DISTANCE: f32 = 4.0;

fn main() -> Result<(), Box<dyn Error>> {
    let world = match std::env::args_os().nth(1) {
        Some(path) => open_world(Path::new(&path))?,
        None => generate_world(),
    };
    let mut app = App { world, view: None };
    EventLoop::new()?.run_app(&mut app)?;
    Ok(())
}

/// Read a map image where each location has its own color.
fn open_world(path: &Path) -> Result<World, Box<dyn Error>> {
    let image = image::open(path)?.into_rgb8();
    if !image.width().is_multiple_of(2) {
        return Err("the width of the map must be even".into());
    }
    let (world, _) = World::from_rgb8(image.as_raw(), WorldLength::new(image.width()));
    Ok(world)
}

/// Generate a map that wraps around from east to west. Each cell of a grid has
/// a site, and a pixel belongs to the location of the nearest site.
fn generate_world() -> World {
    const CELL: i32 = 64;
    const COLUMNS: i32 = 24;
    const ROWS: i32 = 12;

    let site = |column: i32, row: i32| {
        let hash = (column.rem_euclid(COLUMNS) * 73 + row * 179) * 7919;
        let jitter = |hash: i32| CELL / 8 + hash % (CELL * 3 / 4);
        (
            column * CELL + jitter(hash),
            row * CELL + jitter(hash / CELL),
        )
    };

    let mut pixels = Vec::new();
    for y in 0..ROWS * CELL {
        for x in 0..COLUMNS * CELL {
            let (column, row) = (x / CELL, y / CELL);
            let (column, row) = (row - 1..=row + 1)
                .filter(|row| (0..ROWS).contains(row))
                .flat_map(|row| (column - 1..=column + 1).map(move |column| (column, row)))
                .min_by_key(|&(column, row)| {
                    let (site_x, site_y) = site(column, row);
                    (x - site_x).pow(2) + (y - site_y).pow(2)
                })
                .expect("a pixel is near a site");
            pixels.extend([column.rem_euclid(COLUMNS) as u8, row as u8, 0]);
        }
    }

    let (world, _) = World::from_rgb8(&pixels, WorldLength::new((COLUMNS * CELL) as u32));
    world
}

struct App {
    world: World,
    view: Option<MapView>,
}

impl App {
    /// Close the window while the event loop that it belongs to still runs.
    fn close(&mut self, event_loop: &ActiveEventLoop) {
        self.view = None;
        event_loop.exit();
    }
}

impl ApplicationHandler for App {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.view.is_none() {
            self.view = Some(MapView::open(event_loop, &self.world).expect("open a map window"));
        }
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        let Some(view) = &mut self.view else {
            return;
        };
        match event {
            WindowEvent::CloseRequested => self.close(event_loop),
            WindowEvent::RedrawRequested => {
                if let Err(error) = view.draw() {
                    eprintln!("failed to draw the map: {error}");
                    self.close(event_loop);
                }
            }
            event => view.on_input(event),
        }
    }
}

struct MapView {
    window: Arc<Window>,
    map: SurfaceMapRenderer,
    input: InteractionController,
    locations: LocationArrays,
    /// The owner of each location
    owners: Vec<usize>,
    index: SpatialIndex,
    hovered: Option<R16>,
    /// Where the left button went down, until the cursor drags the map
    pressed_at: Option<LogicalPoint<f32>>,
    clock: Box<dyn Clock>,
    last_frame: Duration,
}

impl MapView {
    fn open(event_loop: &ActiveEventLoop, world: &World) -> Result<Self, Box<dyn Error>> {
        let attributes = Window::default_attributes()
            .with_title("pdx-map")
            .with_inner_size(dpi::LogicalSize::new(1280, 720));
        let window = Arc::new(event_loop.create_window(attributes)?);
        let (logical, physical) = surface_size(window.inner_size(), window.scale_factor());

        let gpu = tokio::runtime::Builder::new_current_thread()
            .build()?
            .block_on(GpuSurfaceContext::new(Arc::clone(&window)))?;
        let tiles = gpu.upload_world_tiles(&WorldTiles::from_rows(world.as_rows()));
        let mut map = SurfaceMapRenderer::new(gpu, tiles, physical);

        // Divide the map into two rows of realms
        let index = world.build_spatial_index();
        let size = world.size();
        let columns = OWNERS.len() as u32 / 2;
        let owners: Vec<usize> = index
            .points()
            .map(|point| {
                let point = point.expect("each location is on the map");
                let column = point.x * columns / size.width;
                let row = point.y * 2 / size.height;
                (row * columns + column) as usize
            })
            .collect();

        let colors: Vec<_> = owners.iter().map(|&owner| OWNERS[owner]).collect();
        let mut locations = LocationArrays::allocate(owners.len());
        locations.set_primary_colors(&colors);
        locations.set_secondary_colors(&colors);
        locations.set_border_colors(&colors);
        map.update_locations(&locations);

        let mut clock = default_clock();
        Ok(Self {
            window,
            map,
            input: InteractionController::new(logical, size),
            locations,
            owners,
            index,
            hovered: None,
            pressed_at: None,
            last_frame: clock.now(),
            clock,
        })
    }

    fn on_input(&mut self, event: WindowEvent) {
        match event {
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                let size = self.window.inner_size();
                // A minimized window can have no size, which a surface can't have
                if size.width > 0 && size.height > 0 {
                    let (logical, physical) = surface_size(size, self.window.scale_factor());
                    self.input.on_resize(logical);
                    self.map.resize(physical);
                }
            }
            WindowEvent::CursorMoved { position, .. } => {
                let position = position.to_logical(self.window.scale_factor());
                self.input
                    .on_cursor_move(LogicalPoint::new(position.x, position.y));
                let cursor = self.input.cursor_position();
                self.pressed_at = self.pressed_at.filter(|start| {
                    (cursor.x - start.x).hypot(cursor.y - start.y) < CLICK_DISTANCE
                });
                self.hover(Some(self.location_under_cursor()));
            }
            WindowEvent::CursorLeft { .. } => self.hover(None),
            WindowEvent::MouseInput {
                state,
                button: winit::event::MouseButton::Left,
                ..
            } => self.on_left_button(state.is_pressed()),
            WindowEvent::MouseWheel { delta, .. } => {
                self.input.on_scroll(match delta {
                    MouseScrollDelta::LineDelta(_, y) => y,
                    MouseScrollDelta::PixelDelta(position) => position.y as f32 / 120.0,
                });
            }
            WindowEvent::KeyboardInput { event, .. } => {
                if let Some(key) = pan_key(event.physical_key) {
                    match event.state {
                        ElementState::Pressed => self.input.on_key_down(key),
                        ElementState::Released => self.input.on_key_up(key),
                    }
                }
            }
            // The release of a held button or key can go to another window
            WindowEvent::Focused(false) => {
                self.input.on_mouse_button(MouseButton::Left, false);
                self.pressed_at = None;
                for key in [
                    KeyboardKey::KeyW,
                    KeyboardKey::KeyA,
                    KeyboardKey::KeyS,
                    KeyboardKey::KeyD,
                ] {
                    self.input.on_key_up(key);
                }
            }
            _ => {}
        }

        if self.map.frame_due(self.input.viewport_bounds()) || self.input.keyboard_active() {
            self.window.request_redraw();
        }
    }

    fn on_left_button(&mut self, pressed: bool) {
        self.input.on_mouse_button(MouseButton::Left, pressed);
        if pressed {
            self.pressed_at = Some(self.input.cursor_position());
        } else if self.pressed_at.take().is_some() {
            self.change_owner(self.location_under_cursor());
        }
    }

    fn location_under_cursor(&self) -> R16 {
        self.index.location_drawn_at(
            self.input.world_position(),
            self.input.viewport_bounds().rect,
            self.map.size(),
        )
    }

    fn hover(&mut self, location: Option<R16>) {
        if self.hovered == location {
            return;
        }
        if let Some(previous) = self.hovered {
            self.locations
                .get_mut(GpuLocationIdx::new(previous.value()))
                .flags_mut()
                .clear(LocationFlags::HIGHLIGHTED);
        }
        if let Some(location) = location {
            self.locations
                .get_mut(GpuLocationIdx::new(location.value()))
                .flags_mut()
                .set(LocationFlags::HIGHLIGHTED);
        }
        self.hovered = location;
        self.map.update_locations(&self.locations);

        self.window.set_title(&match location {
            Some(location) => format!("pdx-map: location {}", location.value()),
            None => "pdx-map".to_owned(),
        });
    }

    /// Give a location to the next owner.
    fn change_owner(&mut self, location: R16) {
        let owner = &mut self.owners[location.value() as usize];
        *owner = (*owner + 1) % OWNERS.len();
        let color = OWNERS[*owner];

        let mut state = self
            .locations
            .get_mut(GpuLocationIdx::new(location.value()));
        state.set_primary_color(color);
        state.set_secondary_color(color);
        state.set_border_color(color);
        self.map.update_locations(&self.locations);
    }

    fn draw(&mut self) -> Result<(), RenderError> {
        let now = self.clock.now();
        self.input.tick(now.saturating_sub(self.last_frame));
        self.last_frame = now;

        // The map can move under a cursor that stays still
        if self.hovered.is_some() {
            self.hover(Some(self.location_under_cursor()));
        }

        // Zoomed far out, the borders of locations would hide their colors
        self.map
            .set_location_borders(self.input.zoom_level() > 0.75);
        self.map.render(self.input.viewport_bounds())?;

        // A held key moves the map until its release
        if self.input.keyboard_active() {
            self.window.request_redraw();
        }
        Ok(())
    }
}

fn surface_size(
    size: dpi::PhysicalSize<u32>,
    scale_factor: f64,
) -> (LogicalSize<u32>, PhysicalSize<u32>) {
    let logical = size.to_logical(scale_factor);
    (
        LogicalSize::new(logical.width, logical.height),
        PhysicalSize::new(size.width, size.height),
    )
}

fn pan_key(key: PhysicalKey) -> Option<KeyboardKey> {
    match key {
        PhysicalKey::Code(KeyCode::KeyW) => Some(KeyboardKey::KeyW),
        PhysicalKey::Code(KeyCode::KeyA) => Some(KeyboardKey::KeyA),
        PhysicalKey::Code(KeyCode::KeyS) => Some(KeyboardKey::KeyS),
        PhysicalKey::Code(KeyCode::KeyD) => Some(KeyboardKey::KeyD),
        _ => None,
    }
}
