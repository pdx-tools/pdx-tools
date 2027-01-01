use pdx_map::HemisphereSize;
use serde::{Deserialize, Serialize};

/// Get EU5 hemisphere size in pixels
pub const fn hemisphere_size() -> HemisphereSize<u32> {
    HemisphereSize::new(8192, 8192)
}

/// The zoom from which the map shows the borders between locations
pub const LOCATION_BORDER_ZOOM: f32 = 0.85;

/// Determine if the user is zoomed in close enough to show individual locations
pub const fn should_highlight_individual_locations(zoom: f32) -> bool {
    zoom >= LOCATION_BORDER_ZOOM
}

/// Below a zoom of 0.4, a location is too small to see, so a jump zooms in.
pub const JUMP_BELOW_ZOOM: f32 = 0.4;
pub const JUMP_ZOOM: f32 = 1.0;

// A jump shows location borders.
const _: () = assert!(should_highlight_individual_locations(JUMP_ZOOM));

#[derive(Copy, Clone, Debug, Serialize, Deserialize, PartialEq)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum MapMode {
    Political,
    Control,
    Development,
    Population,
    Markets,
    RgoLevel,
    BuildingLevels,
    Wealth,
    UnrealizedTaxBase,
    Religion,
    StateEfficacy,
    PopulationGrowth,
}

impl MapMode {
    pub const fn filter_scopes_domain(self) -> bool {
        match self {
            MapMode::Political | MapMode::Control | MapMode::Markets | MapMode::Religion => false,
            MapMode::Development
            | MapMode::Population
            | MapMode::RgoLevel
            | MapMode::BuildingLevels
            | MapMode::Wealth
            | MapMode::UnrealizedTaxBase
            | MapMode::StateEfficacy
            | MapMode::PopulationGrowth => true,
        }
    }

    pub fn name(&self) -> &'static str {
        match self {
            MapMode::Political => "Political",
            MapMode::Control => "Control",
            MapMode::Development => "Development",
            MapMode::Population => "Population",
            MapMode::Markets => "Markets",
            MapMode::RgoLevel => "RGO Level",
            MapMode::BuildingLevels => "Building Levels",
            MapMode::Wealth => "Wealth",
            MapMode::UnrealizedTaxBase => "Tax Base Gap",
            MapMode::Religion => "Religion",
            MapMode::StateEfficacy => "Effective Development",
            MapMode::PopulationGrowth => "Population Growth",
        }
    }
}

#[derive(Copy, Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasDimensions {
    /// Logical width in pixels
    pub canvas_width: u32,

    /// Logical height in pixels
    pub canvas_height: u32,

    /// Device Pixel Ratio
    pub scale_factor: f32,
}

impl CanvasDimensions {
    pub fn physical_width(&self) -> u32 {
        (self.canvas_width as f32 * self.scale_factor) as u32
    }

    pub fn physical_height(&self) -> u32 {
        (self.canvas_height as f32 * self.scale_factor) as u32
    }
}
