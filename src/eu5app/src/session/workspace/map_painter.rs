//! The coloring rules of each map mode. The live save and a snapshot frame
//! supply the values through [`LocationValues`].
use super::terrain_fill::FillComponents;
use crate::gradient::{self, GradientScale, MapLegend};
use crate::map_projection::{Fraction, Metric};
use crate::{MapMode, SelectionState, Terrain};
use eu5save::hash::{FxHashMap, FxHashSet};
use eu5save::models::{LocationIdx, LocationIndexedVec, MarketId};
use pdx_map::{GpuColor, GpuLocationIdx, GroupId, LocationArrays};

/// The loss and the gain a year at which the gradient of population growth ends. It is fixed, as
/// a few hundred people with a single birth have many times the rate of the rest, and in a calm
/// world too few locations shrink to give a scale. Most land grows by 0.3 to 0.7%, which has to
/// differ on the map. New colonies grow by 2 to 3% and starving provinces lose 2 to 5%, and both
/// have the last color.
const GROWTH_LARGEST: f64 = 0.01;

/// The market of a location.
pub(crate) enum LocationMarket {
    None,
    /// The location names a market that has no record.
    Unknown,
    Member {
        color: GpuColor,
        center: Option<LocationIdx>,
    },
}

/// The values of each location on one date. Identities are only compared,
/// so their numbers have no other meaning.
pub(crate) trait LocationValues {
    fn location_count(&self) -> usize;
    /// `None` when no country owns the location.
    fn owner(&self, idx: LocationIdx) -> Option<u32>;
    fn controller(&self, idx: LocationIdx) -> Option<u32>;
    fn religion(&self, idx: LocationIdx) -> Option<u32>;
    fn fraction(&self, idx: LocationIdx, fraction: Fraction) -> f64;
    fn metric(&self, idx: LocationIdx, metric: Metric) -> f64;
    /// The map color of the owner, or `GpuColor::UNOWNED`.
    fn owner_color(&self, idx: LocationIdx) -> GpuColor;
    /// The map color of the controller, or `GpuColor::UNOWNED`.
    fn controller_color(&self, idx: LocationIdx) -> GpuColor;
    /// `None` when the location has no religion.
    fn religion_color(&self, idx: LocationIdx) -> Option<GpuColor>;
    /// The color of the primary religion of the owner.
    fn owner_religion_color(&self, idx: LocationIdx) -> Option<GpuColor>;
    fn market(&self, idx: LocationIdx) -> LocationMarket;
    /// The identity of the market, also when it has no record.
    fn market_id(&self, idx: LocationIdx) -> Option<u32>;
    /// False when the date has no record of occupation.
    fn has_controllers(&self) -> bool;
    /// The result of [`owner_fill`].
    fn owner_fill(&self) -> &LocationIndexedVec<Option<LocationIdx>>;
    /// The result of [`religion_fill`].
    fn religion_fill(&self) -> &LocationIndexedVec<Option<LocationIdx>>;
}

/// The map resources that do not change with the date.
pub(crate) struct MapLayout<'a> {
    pub terrain: &'a LocationIndexedVec<Terrain>,
    pub fill: &'a FillComponents,
}

pub(crate) struct PaintRequest<'a> {
    pub mode: MapMode,
    /// See [`SelectionState::map_scope`].
    pub scope: Option<&'a SelectionState>,
    /// The colors of the markets mode in place of the markets' own. Land in
    /// any other market is painted as land that nobody owns.
    pub market_tones: Option<&'a FxHashMap<MarketId, GpuColor>>,
    /// The colors of the political mode on a day, in place of the owners'.
    pub land_tones: Option<(&'a LandTones, u32)>,
}

/// The colors that land has from given days on, as [`crate::tables`] counts them.
pub(crate) struct LandTones(FxHashMap<LocationIdx, Vec<(u32, GpuColor)>>);

impl LandTones {
    /// The tones of one location come oldest first.
    pub fn new(tones: impl IntoIterator<Item = (LocationIdx, u32, GpuColor)>) -> Self {
        let mut land: FxHashMap<_, Vec<_>> = FxHashMap::default();
        for (idx, day, color) in tones {
            land.entry(idx).or_default().push((day, color));
        }
        Self(land)
    }

    /// The land with a new tone after one of these days, up to the other
    pub fn changed_between(&self, from: u32, to: u32) -> FxHashSet<LocationIdx> {
        let days = from.min(to) + 1..=from.max(to);
        let changes =
            |(_, tones): &(_, &Vec<(u32, _)>)| tones.iter().any(|(day, _)| days.contains(day));
        self.0.iter().filter(changes).map(|(&idx, _)| idx).collect()
    }

    /// Land without a tone on that day is painted as land that nobody owns.
    pub fn color(&self, layout: &MapLayout, idx: LocationIdx, day: u32) -> GpuColor {
        terrain_color(layout, idx).unwrap_or_else(|| {
            let tones = self.0.get(&idx).map_or(&[][..], Vec::as_slice);
            let tone = tones.iter().rev().find(|&&(from, _)| from <= day);
            tone.map_or(GpuColor::UNOWNED, |&(_, color)| color)
        })
    }
}

/// The colors of each location, by location index.
pub(crate) struct PaintedMap {
    primary: Vec<GpuColor>,
    /// `None` when the mode has no stripes.
    secondary: Option<Vec<GpuColor>>,
    pub legend: MapLegend,
}

impl PaintedMap {
    pub(crate) fn write(
        &self,
        gpu_indices: &LocationIndexedVec<Option<GpuLocationIdx>>,
        arrays: &mut LocationArrays,
    ) {
        for (idx, &primary) in self.primary.iter().enumerate() {
            let idx = LocationIdx::new(idx as u32);
            let Some(gpu) = gpu_indices[idx] else {
                continue;
            };
            let mut location = arrays.get_mut(gpu);
            location.set_primary_color(primary);
            if let Some(secondary) = &self.secondary {
                location.set_secondary_color(secondary[idx.value() as usize]);
            }
        }
        if self.secondary.is_none() {
            arrays.copy_primary_to_secondary();
        }
    }
}

/// The surrounded terrain that takes the color of one owner around it.
pub(crate) fn owner_fill(
    fill: &FillComponents,
    values: &(impl LocationValues + ?Sized),
) -> LocationIndexedVec<Option<LocationIdx>> {
    fill.resolve_all(|idx| values.owner(idx))
}

/// The surrounded terrain that takes the color of one religion around it.
/// The key holds the owner too, so that the donor's country is the one
/// country around the terrain.
pub(crate) fn religion_fill(
    fill: &FillComponents,
    values: &(impl LocationValues + ?Sized),
) -> LocationIndexedVec<Option<LocationIdx>> {
    fill.resolve_all(|idx| Some((values.owner(idx)?, values.religion(idx))))
}

pub(crate) fn terrain_color(layout: &MapLayout, idx: LocationIdx) -> Option<GpuColor> {
    let terrain = layout.terrain[idx];
    if terrain.is_water() {
        Some(GpuColor::WATER)
    } else if !terrain.is_passable() {
        Some(GpuColor::IMPASSABLE)
    } else {
        None
    }
}

/// The color of a market at full access: its own color blended toward the
/// color of the land at its center.
pub(crate) fn market_color(
    values: &(impl LocationValues + ?Sized),
    layout: &MapLayout,
    color: GpuColor,
    center: Option<LocationIdx>,
) -> GpuColor {
    let center = center
        .map(|center| political_color(values, layout, center))
        .unwrap_or(GpuColor::UNOWNED);
    let (r, g, b) = crate::subject_color::blend_color(color.rgb(), center.rgb());
    GpuColor::from_rgb(r, g, b)
}

/// The owner color of a location, without its fill.
pub(crate) fn political_color(
    values: &(impl LocationValues + ?Sized),
    layout: &MapLayout,
    idx: LocationIdx,
) -> GpuColor {
    terrain_color(layout, idx).unwrap_or_else(|| values.owner_color(idx))
}

/// The owner border color. Filled terrain merges with the country around it.
pub(crate) fn border_color(
    values: &(impl LocationValues + ?Sized),
    layout: &MapLayout,
    idx: LocationIdx,
) -> GpuColor {
    terrain_color(layout, idx)
        .unwrap_or_else(|| political_color(values, layout, values.owner_fill()[idx].unwrap_or(idx)))
}

/// The location whose color filled terrain shows in `mode`. `None` for
/// land, for terrain that no one color surrounds, and in the modes that do
/// not fill terrain.
pub(crate) fn fill_donor(
    values: &(impl LocationValues + ?Sized),
    mode: MapMode,
    idx: LocationIdx,
) -> Option<LocationIdx> {
    match mode {
        MapMode::Political => values.owner_fill()[idx],
        MapMode::Religion => values.religion_fill()[idx],
        _ => None,
    }
}

/// The group of a location for box selection: the owner, or the market in
/// the markets mode, of the land whose color it shows.
pub(crate) fn group(
    values: &(impl LocationValues + ?Sized),
    mode: MapMode,
    idx: LocationIdx,
) -> GroupId {
    let source = fill_donor(values, mode, idx).unwrap_or(idx);
    let id = if mode == MapMode::Markets {
        values.market_id(source)
    } else {
        values.owner(source)
    };
    id.map_or(GroupId::NONE, GroupId::new)
}

enum Domain {
    Fixed(f64),
    Max,
    /// From a loss to a gain of this size
    Change(f64),
}

struct Gradient {
    scale: GradientScale,
    domain: Domain,
    /// The colors use the value and the domain divided by this number.
    divisor: f64,
}

fn gradient(mode: MapMode) -> Option<Gradient> {
    let linear = |domain| Gradient {
        scale: GradientScale::Linear,
        domain,
        divisor: 1.0,
    };
    match mode {
        MapMode::Political | MapMode::Religion | MapMode::Markets => None,
        MapMode::Control => Some(linear(Domain::Fixed(1.0))),
        MapMode::Population => Some(Gradient {
            scale: GradientScale::Log,
            domain: Domain::Max,
            divisor: 1000.0,
        }),
        MapMode::PopulationGrowth => Some(linear(Domain::Change(GROWTH_LARGEST))),
        MapMode::Development
        | MapMode::RgoLevel
        | MapMode::BuildingLevels
        | MapMode::Wealth
        | MapMode::UnrealizedTaxBase
        | MapMode::StateEfficacy => Some(linear(Domain::Max)),
    }
}

fn mode_value(values: &(impl LocationValues + ?Sized), idx: LocationIdx, mode: MapMode) -> f64 {
    match mode {
        MapMode::Control => values.fraction(idx, Fraction::Control),
        MapMode::Development => values.metric(idx, Metric::Development),
        MapMode::Population => values.metric(idx, Metric::Population),
        MapMode::BuildingLevels => values.metric(idx, Metric::BuildingLevels),
        MapMode::RgoLevel => values.metric(idx, Metric::RgoLevel),
        MapMode::Wealth => values.metric(idx, Metric::Wealth),
        MapMode::UnrealizedTaxBase => values.metric(idx, Metric::UnrealizedTaxBase),
        MapMode::PopulationGrowth => values.metric(idx, Metric::PopulationGrowth),
        MapMode::StateEfficacy => {
            values.fraction(idx, Fraction::Control) * values.metric(idx, Metric::Development)
        }
        MapMode::Political | MapMode::Religion | MapMode::Markets => 0.0,
    }
}

/// The domain of all owned land and the domain of the filtered land, which
/// is all land when nothing filters. `mode_values` is `None` for each
/// location that is not owned land.
fn gradient_domains(
    mode_values: &[Option<f64>],
    selected: impl Fn(LocationIdx) -> bool,
) -> (f64, f64) {
    mode_values
        .iter()
        .enumerate()
        .filter_map(|(idx, v)| Some((LocationIdx::new(idx as u32), (*v)?)))
        .fold((0.0_f64, 0.0_f64), |(global, filtered), (idx, v)| {
            let filtered = if selected(idx) {
                filtered.max(v)
            } else {
                filtered
            };
            (global.max(v), filtered)
        })
}

/// Paint every location in `request.mode`.
pub(crate) fn paint(
    values: &(impl LocationValues + ?Sized),
    layout: &MapLayout,
    request: &PaintRequest,
) -> PaintedMap {
    let count = values.location_count();
    let locations = (0..count).map(|idx| LocationIdx::new(idx as u32));
    match request.mode {
        MapMode::Political if let Some((tones, day)) = request.land_tones => {
            let owner_fill = values.owner_fill();
            PaintedMap {
                primary: locations
                    .map(|idx| tones.color(layout, owner_fill[idx].unwrap_or(idx), day))
                    .collect(),
                secondary: None,
                legend: MapLegend::Qualitative,
            }
        }
        MapMode::Political => {
            // Filled terrain shows stripes only when one controller holds all
            // the land around it. The key holds the owner too, so a location
            // has a control donor only when it has a fill donor.
            let owner_fill = values.owner_fill();
            let control_fill = values.has_controllers().then(|| {
                layout
                    .fill
                    .resolve_all(|idx| Some((values.owner(idx)?, values.controller(idx))))
            });
            let mut primary = Vec::with_capacity(count);
            let mut secondary = Vec::with_capacity(count);
            for idx in locations {
                let owner_color = political_color(values, layout, owner_fill[idx].unwrap_or(idx));
                let controller_color = match &control_fill {
                    Some(control_fill) => {
                        let source = if owner_fill[idx].is_none() {
                            Some(idx)
                        } else {
                            control_fill[idx]
                        };
                        source.map_or(owner_color, |source| {
                            terrain_color(layout, source)
                                .unwrap_or_else(|| values.controller_color(source))
                        })
                    }
                    None => owner_color,
                };
                primary.push(owner_color);
                secondary.push(controller_color);
            }
            PaintedMap {
                primary,
                secondary: Some(secondary),
                legend: MapLegend::Qualitative,
            }
        }
        MapMode::Religion => {
            let religion_fill = values.religion_fill();
            let mut primary = Vec::with_capacity(count);
            let mut secondary = Vec::with_capacity(count);
            for idx in locations {
                let source = religion_fill[idx].unwrap_or(idx);
                let religion = terrain_color(layout, source)
                    .unwrap_or_else(|| values.religion_color(source).unwrap_or(GpuColor::UNOWNED));
                primary.push(religion);
                secondary.push(values.owner_religion_color(source).unwrap_or(religion));
            }
            PaintedMap {
                primary,
                secondary: Some(secondary),
                legend: MapLegend::Qualitative,
            }
        }
        MapMode::Markets if let Some(tones) = request.market_tones => {
            let tone_of = |idx| {
                values.owner(idx)?;
                tones.get(&MarketId::new(values.market_id(idx)?)).copied()
            };
            PaintedMap {
                primary: locations
                    .map(|idx| {
                        terrain_color(layout, idx)
                            .or_else(|| tone_of(idx))
                            .unwrap_or(GpuColor::UNOWNED)
                    })
                    .collect(),
                secondary: None,
                legend: MapLegend::Qualitative,
            }
        }
        MapMode::Markets => {
            let primary = locations
                .map(|idx| match values.market(idx) {
                    LocationMarket::None => terrain_color(layout, idx).unwrap_or(GpuColor::UNOWNED),
                    LocationMarket::Unknown => GpuColor::DEBUG,
                    LocationMarket::Member { color, center } => {
                        let access = values.fraction(idx, Fraction::MarketAccess);
                        GpuColor::from_rgb(20, 5, 5).blend(
                            market_color(values, layout, color, center),
                            access.clamp(0.0, 1.0) as f32,
                        )
                    }
                })
                .collect();
            PaintedMap {
                primary,
                secondary: None,
                legend: MapLegend::Qualitative,
            }
        }
        mode => {
            let gradient = gradient(mode).expect("a quantitative map mode");
            let scope = request.scope;
            // Some values are expensive, so the domain and the colors share
            // one pass.
            let mode_values: Vec<Option<f64>> = locations
                .clone()
                .map(|idx| {
                    (terrain_color(layout, idx).is_none() && values.owner(idx).is_some())
                        .then(|| mode_value(values, idx, mode))
                })
                .collect();
            let filtered = |idx| scope.is_none_or(|s| s.is_empty() || s.contains(idx));
            let (global_max, filtered_max) = match gradient.domain {
                Domain::Fixed(domain) | Domain::Change(domain) => (domain, domain),
                Domain::Max => gradient_domains(&mode_values, filtered),
            };
            let primary = locations
                .zip(&mode_values)
                .map(|(idx, value)| {
                    terrain_color(layout, idx).unwrap_or_else(|| {
                        let Some(value) = *value else {
                            return GpuColor::UNOWNED;
                        };
                        let domain = if scope.is_some_and(|s| s.contains(idx)) {
                            filtered_max
                        } else {
                            global_max
                        };
                        match gradient.domain {
                            Domain::Change(largest) => gradient::interpolate_change(value, largest),
                            Domain::Fixed(_) | Domain::Max => gradient::interpolate_eu5_gradient(
                                value / gradient.divisor,
                                domain / gradient.divisor,
                                gradient.scale,
                            ),
                        }
                    })
                })
                .collect();
            PaintedMap {
                primary,
                secondary: None,
                legend: MapLegend::Quantitative(match gradient.domain {
                    Domain::Change(largest) => gradient::change(largest),
                    Domain::Fixed(_) | Domain::Max => {
                        gradient::sequential(gradient.scale, 0.0, filtered_max)
                    }
                }),
            }
        }
    }
}
