//! The coloring rules of each map mode. The live save and a snapshot frame
//! supply the values through [`LocationValues`].
use super::terrain_fill::FillComponents;
use crate::gradient::{self, GradientScale, MapLegend};
use crate::map_projection::{Fraction, Metric};
use crate::{MapMode, SelectionState, Terrain};
use eu5save::models::{LocationIdx, LocationIndexedVec};
use pdx_map::{GpuColor, GpuLocationIdx, GroupId, LocationArrays};

/// The reproduction gradient stops at this percentile. A pop of a few
/// hundred people that records a single birth has an annual rate many times
/// the median, and a handful of such locations must not flatten the rest of
/// the map.
const REPRODUCTION_PERCENTILE: f64 = 0.95;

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
    /// `None` paints as if nothing is selected. See [`SelectionState::filter`].
    pub selection: Option<&'a SelectionState>,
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
    Percentile(f64),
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
        MapMode::PopulationGrowth => Some(linear(Domain::Percentile(REPRODUCTION_PERCENTILE))),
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
    percentile: Option<f64>,
) -> (f64, f64) {
    let owned = mode_values
        .iter()
        .enumerate()
        .filter_map(|(idx, v)| Some((LocationIdx::new(idx as u32), (*v)?)));
    let Some(percentile) = percentile else {
        return owned.fold((0.0_f64, 0.0_f64), |(global, filtered), (idx, v)| {
            let filtered = if selected(idx) {
                filtered.max(v)
            } else {
                filtered
            };
            (global.max(v), filtered)
        });
    };
    let (mut global, mut filtered) = (Vec::new(), Vec::new());
    for (idx, v) in owned {
        global.push(v);
        if selected(idx) {
            filtered.push(v);
        }
    }
    let at = |mut values: Vec<f64>| {
        if values.is_empty() {
            return 0.0;
        }
        values.sort_by(f64::total_cmp);
        values[((values.len() - 1) as f64 * percentile.clamp(0.0, 1.0)).round() as usize]
    };
    (at(global), at(filtered))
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
            let filter = request.selection.and_then(SelectionState::filter);
            // Some values are expensive, so the domain and the colors share
            // one pass.
            let mode_values: Vec<Option<f64>> = locations
                .clone()
                .map(|idx| {
                    (terrain_color(layout, idx).is_none() && values.owner(idx).is_some())
                        .then(|| mode_value(values, idx, mode))
                })
                .collect();
            let filtered = |idx| filter.is_none_or(|s| s.is_empty() || s.contains(idx));
            let (global_max, filtered_max) = match gradient.domain {
                Domain::Fixed(domain) => (domain, domain),
                Domain::Max => gradient_domains(&mode_values, filtered, None),
                Domain::Percentile(percentile) => {
                    gradient_domains(&mode_values, filtered, Some(percentile))
                }
            };
            let primary = locations
                .zip(&mode_values)
                .map(|(idx, value)| {
                    terrain_color(layout, idx).unwrap_or_else(|| {
                        let Some(value) = *value else {
                            return GpuColor::UNOWNED;
                        };
                        let domain = if filter.is_some_and(|s| s.contains(idx)) {
                            filtered_max
                        } else {
                            global_max
                        };
                        gradient::interpolate_eu5_gradient(
                            value / gradient.divisor,
                            domain / gradient.divisor,
                            gradient.scale,
                        )
                    })
                })
                .collect();
            PaintedMap {
                primary,
                secondary: None,
                legend: MapLegend::Quantitative(gradient::sequential(
                    gradient.scale,
                    0.0,
                    filtered_max,
                )),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SelectionPreset;
    use pdx_map::{Hemisphere, HemisphereLength, R16, World};

    /// Owned land whose development is `development[i]` at location `i`.
    struct Land {
        development: Vec<f64>,
        fill: LocationIndexedVec<Option<LocationIdx>>,
    }

    impl LocationValues for Land {
        fn location_count(&self) -> usize {
            self.development.len()
        }
        fn owner(&self, _: LocationIdx) -> Option<u32> {
            Some(1)
        }
        fn controller(&self, _: LocationIdx) -> Option<u32> {
            Some(1)
        }
        fn religion(&self, _: LocationIdx) -> Option<u32> {
            None
        }
        fn fraction(&self, _: LocationIdx, _: Fraction) -> f64 {
            1.0
        }
        fn metric(&self, idx: LocationIdx, _: Metric) -> f64 {
            self.development[idx.value() as usize]
        }
        fn owner_color(&self, _: LocationIdx) -> GpuColor {
            GpuColor::UNOWNED
        }
        fn controller_color(&self, _: LocationIdx) -> GpuColor {
            GpuColor::UNOWNED
        }
        fn religion_color(&self, _: LocationIdx) -> Option<GpuColor> {
            None
        }
        fn owner_religion_color(&self, _: LocationIdx) -> Option<GpuColor> {
            None
        }
        fn market(&self, _: LocationIdx) -> LocationMarket {
            LocationMarket::None
        }
        fn market_id(&self, _: LocationIdx) -> Option<u32> {
            None
        }
        fn has_controllers(&self) -> bool {
            false
        }
        fn owner_fill(&self) -> &LocationIndexedVec<Option<LocationIdx>> {
            &self.fill
        }
        fn religion_fill(&self) -> &LocationIndexedVec<Option<LocationIdx>> {
            &self.fill
        }
    }

    #[test]
    fn only_a_filter_scopes_the_domain() {
        // Locations 0 and 1 are worth 10, 2 is worth 40 and 3 is worth 20.
        let development = vec![10.0, 10.0, 40.0, 20.0];
        let n = development.len();
        let land = Land {
            development,
            fill: LocationIndexedVec::filled(n, None),
        };
        let hemisphere =
            |ids: [u16; 2]| Hemisphere::new(ids.map(R16::new).to_vec(), HemisphereLength::new(2));
        let topology = World::builder(hemisphere([0, 1]), hemisphere([2, 3]))
            .build()
            .build_topology_index();
        let mut gpu_indices = LocationIndexedVec::filled(n, None);
        for i in 0..n {
            gpu_indices[LocationIdx::new(i as u32)] = Some(GpuLocationIdx::new(i as u16));
        }
        let terrain = LocationIndexedVec::filled(n, Terrain::Other);
        let fill = FillComponents::new(&topology, &gpu_indices, &terrain);
        let layout = MapLayout {
            terrain: &terrain,
            fill: &fill,
        };
        let paint = |selection: &SelectionState| {
            let painted = paint(
                &land,
                &layout,
                &PaintRequest {
                    mode: MapMode::Development,
                    selection: Some(selection),
                },
            );
            let MapLegend::Quantitative(legend) = painted.legend else {
                panic!("development has a gradient");
            };
            let legend_color = move |value| {
                gradient::interpolate_eu5_gradient(value, legend.max_value, legend.scale)
            };
            (painted.primary, legend_color)
        };

        // A pick of location 0 (and not 1) paints both on the world's
        // domain, the one the legend shows.
        let mut pick = SelectionState::new();
        pick.replace([LocationIdx::new(0)].into_iter().collect());
        let (colors, legend_color) = paint(&pick);
        assert_eq!(colors[0], colors[1]);
        assert_eq!(colors[0], legend_color(10.0));
        assert_eq!(colors[3], legend_color(20.0));

        // A filter of locations 0 and 1 paints them on their own domain,
        // which the legend shows and they top, and the rest on the world's,
        // where 20 is not the top as it would be on the filter's.
        let mut players = SelectionState::new();
        players.replace_with_preset(
            [0, 1].map(LocationIdx::new).into_iter().collect(),
            SelectionPreset::Players,
        );
        let (colors, legend_color) = paint(&players);
        assert_eq!(colors[0], legend_color(10.0));
        assert_eq!(
            colors[0],
            gradient::interpolate_eu5_gradient(1.0, 1.0, GradientScale::Linear)
        );
        assert_eq!(
            colors[3],
            gradient::interpolate_eu5_gradient(20.0, 40.0, GradientScale::Linear)
        );
    }
}
