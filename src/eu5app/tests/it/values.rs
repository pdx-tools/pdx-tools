//! The values that a user reads, against the fields of the save.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;

use campaign_analysis::{Query, Selection, Session, SnapshotSource, View};
use eu5app::analysis::{CountryDimension, CountryMetric, Eu5Analysis, Eu5Answer, Eu5Query};
use eu5app::game_data::Localization;
use eu5app::gradient::{GradientScale, MapLegend, interpolate_eu5_gradient};
use eu5app::hover::presentation::{DisplayData, HoverStat};
use eu5app::tables::{NONE, WarSide};
use eu5app::{Eu5SaveLoader, Eu5Workspace, MapMode, SelectionOp, SelectionSet};
use eu5save::Eu5File;
use eu5save::models::{
    Country, CountryId, Gamestate, Location, LocationId, LocationIdx, LocationRank,
};
use jomini::common::PdsDate;
use pdx_map::GpuColor;

const GRADIENT_MODES: [MapMode; 9] = [
    MapMode::Control,
    MapMode::Development,
    MapMode::Population,
    MapMode::RgoLevel,
    MapMode::BuildingLevels,
    MapMode::Wealth,
    MapMode::UnrealizedTaxBase,
    MapMode::StateEfficacy,
    MapMode::PopulationGrowth,
];

fn assert_close(actual: f64, expected: f64, what: impl std::fmt::Display) {
    assert!(
        (actual - expected).abs() <= 1e-6 * expected.abs().max(1.0),
        "{what}: {actual} != {expected}"
    );
}

/// The sums of the fields of the locations that a country owns.
#[derive(Default)]
struct Land {
    locations: u32,
    population: f64,
    development: f64,
    control: f64,
    possible_tax: f64,
    tax: f64,
    effective_development: f64,
    rural_population: f64,
    urban_population: f64,
    rgo_levels: f64,
    /// The levels of the buildings that the country owns on its land.
    building_levels: f64,
    building_employment: f64,
}

/// The levels of the buildings that the owner of a location owns there.
fn own_building_levels(game: &Gamestate) -> HashMap<LocationId, f64> {
    let mut levels = HashMap::new();
    for building in game.building_manager.database.iter() {
        let owner = game
            .locations
            .get(building.location)
            .map(|idx| game.locations.index(idx).location().owner);
        if owner == Some(building.owner) {
            *levels.entry(building.location).or_default() += building.level;
        }
    }
    levels
}

fn land_by_owner(game: &Gamestate) -> BTreeMap<CountryId, Land> {
    let mut land = BTreeMap::<CountryId, Land>::new();
    for entry in game.locations.iter() {
        let location = entry.location();
        if location.owner.is_dummy() || game.countries.get(location.owner).is_none() {
            continue;
        }
        let sums = land.entry(location.owner).or_default();
        let population = game.location_population(location);
        sums.locations += 1;
        sums.population += population;
        sums.development += location.development;
        sums.control += location.control;
        sums.possible_tax += location.possible_tax;
        sums.tax += location.tax;
        sums.effective_development += location.control * location.development;
        match location.rank {
            LocationRank::RuralSettlement => sums.rural_population += population,
            LocationRank::Town | LocationRank::City | LocationRank::Megalopolis => {
                sums.urban_population += population
            }
            LocationRank::Other => {}
        }
        sums.rgo_levels += location.rgo_level;
    }
    for building in game.building_manager.database.iter() {
        let Some(idx) = game.locations.get(building.location) else {
            continue;
        };
        let owner = game.locations.index(idx).location().owner;
        if let Some(sums) = land.get_mut(&owner) {
            sums.building_employment += building.employed * 1000.0;
            if building.owner == owner {
                sums.building_levels += building.level;
            }
        }
    }
    land
}

/// The country that owns the most locations.
fn largest_country(land: &BTreeMap<CountryId, Land>) -> CountryId {
    *land
        .iter()
        .max_by_key(|(_, land)| land.locations)
        .unwrap()
        .0
}

/// The value of a location in a map mode, from the fields of the save.
fn location_value(
    game: &Gamestate,
    levels: &HashMap<LocationId, f64>,
    location: &Location,
    id: LocationId,
    mode: MapMode,
) -> f64 {
    match mode {
        MapMode::Control => location.control,
        MapMode::Development => location.development,
        MapMode::Population => game.location_population(location),
        MapMode::RgoLevel => location.rgo_level,
        MapMode::BuildingLevels => levels.get(&id).copied().unwrap_or(0.0),
        MapMode::Wealth => location.possible_tax,
        MapMode::UnrealizedTaxBase => location.possible_tax - location.tax,
        MapMode::StateEfficacy => location.control * location.development,
        MapMode::PopulationGrowth => eu5app::population::location_natural_rate(game, location),
        mode => panic!("{mode:?} has no value"),
    }
}

/// The analytics of a snapshot hold, for each country, the sums of its land,
/// its income and its great power rank. The breakdowns of the largest country
/// hold the sums of its land by raw material and by building.
pub fn analytics_follow_the_save(ws: &mut Eu5Workspace) {
    let game = ws.gamestate();
    let land = land_by_owner(game);
    let date = game.metadata().date;
    let source = SnapshotSource {
        campaign_id: String::from("campaign"),
        content_hash: String::from("hash"),
        date: jomini::common::Date::from_ymd(date.year(), date.month(), date.day()),
        game_version: String::from("1.0.0"),
    };
    let mut session = Session::<Eu5Analysis>::new();
    let observed = eu5app::analysis::extract(game)
        .unwrap()
        .observation(source)
        .unwrap();
    session
        .append(0, &observed.encode(), usize::MAX, None)
        .unwrap();
    let view = View::select(session.store(), "campaign", &Selection::All);

    let ids: Vec<CountryId> = land.keys().copied().collect();
    let series = |metric| {
        let Eu5Answer::CountrySeries(series) = (Eu5Query::CountrySeries {
            country_ids: ids.clone(),
            metric,
        })
        .answer(&view) else {
            panic!("country series");
        };
        series.into_iter().map(|series| series.values[0])
    };
    for metric in [
        CountryMetric::Population,
        CountryMetric::Development,
        CountryMetric::Locations,
        CountryMetric::Wealth,
        CountryMetric::Tax,
        CountryMetric::EffectiveDevelopment,
        CountryMetric::RuralPopulation,
        CountryMetric::UrbanPopulation,
        CountryMetric::RgoLevels,
        CountryMetric::BuildingLevels,
        CountryMetric::BuildingEmployment,
    ] {
        for (actual, id) in series(metric).zip(&ids) {
            let land = &land[id];
            let expected = match metric {
                CountryMetric::Population => land.population,
                CountryMetric::Development => land.development,
                CountryMetric::Locations => f64::from(land.locations),
                CountryMetric::Wealth => land.possible_tax,
                CountryMetric::Tax => land.tax,
                CountryMetric::EffectiveDevelopment => land.effective_development,
                CountryMetric::RuralPopulation => land.rural_population,
                CountryMetric::UrbanPopulation => land.urban_population,
                CountryMetric::RgoLevels => land.rgo_levels,
                CountryMetric::BuildingLevels => land.building_levels,
                CountryMetric::BuildingEmployment => land.building_employment,
                _ => unreachable!(),
            };
            let what = format!("{metric:?} of {}", id.value());
            assert_close(actual.unwrap(), expected, what);
        }
    }
    let data = |id: &CountryId| game.countries.get_entry(*id).and_then(|e| e.data());
    for (actual, id) in series(CountryMetric::Income).zip(&ids) {
        let income = data(id).map_or(0.0, |d| d.monthly_tax_and_trade_income());
        assert_close(actual.unwrap(), income, format!("income of {}", id.value()));
    }
    // The save numbers the countries without points after all others.
    let mut countries = game.countries.iter().filter_map(|entry| entry.data());
    let has_points = countries.any(|country| country.great_power_points > 0.0);
    let ranks: Vec<_> = ids
        .iter()
        .map(|id| {
            let country = data(id)?;
            let is_ranked = country.great_power_points > 0.0 || !has_points;
            let rank = country.great_power_rank;
            (is_ranked && rank > 0).then_some(f64::from(rank))
        })
        .collect();
    assert_eq!(
        series(CountryMetric::GreatPowerRank).collect::<Vec<_>>(),
        ranks
    );

    let country = largest_country(&land);
    let mut materials = BTreeMap::<String, f64>::new();
    let mut buildings = BTreeMap::<String, f64>::new();
    for entry in game.locations.iter() {
        let location = entry.location();
        if location.owner != country || location.rgo_level <= 0.0 {
            continue;
        }
        if let Some(material) = &location.raw_material {
            *materials.entry(material.to_str().to_owned()).or_default() += location.rgo_level;
        }
    }
    for building in game.building_manager.database.iter() {
        let owner = game
            .locations
            .get(building.location)
            .map(|idx| game.locations.index(idx).location().owner);
        if owner == Some(country) && building.owner == country && building.level > 0.0 {
            *buildings
                .entry(building.kind.to_str().to_owned())
                .or_default() += building.level;
        }
    }
    for (dimension, expected) in [
        (CountryDimension::Material, materials),
        (CountryDimension::Building, buildings),
    ] {
        let Eu5Answer::CountryBreakdown(series) = (Eu5Query::CountryBreakdown {
            country_id: Some(country),
            dimension,
        })
        .answer(&view) else {
            panic!("country breakdown");
        };
        let keys: Vec<_> = series.iter().map(|s| s.key.as_str()).collect();
        assert_eq!(keys, expected.keys().collect::<Vec<_>>(), "{dimension:?}");
        for series in &series {
            let what = format!("{dimension:?} {}", series.key);
            assert_close(series.values[0].unwrap(), expected[&series.key], what);
        }
    }
}

const GRADIENT_STEPS: u32 = 2000;

static GRADIENT: LazyLock<Vec<[u8; 3]>> = LazyLock::new(|| {
    (0..=GRADIENT_STEPS)
        .map(|step| {
            let t = f64::from(step) / f64::from(GRADIENT_STEPS);
            let (r, g, b) = interpolate_eu5_gradient(t, 1.0, GradientScale::Linear).rgb();
            [r, g, b]
        })
        .collect()
});

/// The place of a color on the gradient, from 0 to 1.
fn gradient_position(color: [u8; 3]) -> f64 {
    let distance = |sample: &[u8; 3]| -> i32 {
        sample
            .iter()
            .zip(color)
            .map(|(&a, b)| (i32::from(a) - i32::from(b)).pow(2))
            .sum()
    };
    let (step, _) = GRADIENT
        .iter()
        .enumerate()
        .min_by_key(|(_, sample)| distance(sample))
        .unwrap();
    step as f64 / f64::from(GRADIENT_STEPS)
}

/// Check that the gradient of the land in `values` follows the legend: the
/// colors rise with the value, cross the middle of the gradient at the mid
/// value of the legend, and reach its top at the max value.
fn assert_gradient_follows(
    ws: &Eu5Workspace,
    legend: MapLegend,
    values: &[(LocationIdx, f64)],
    what: &str,
) {
    const TOLERANCE: f64 = 0.02;
    let MapLegend::Quantitative(legend) = legend else {
        panic!("{what}: a qualitative legend");
    };
    let painted = crate::painted_colors(ws);
    let mut positions = HashMap::new();
    let mut points: Vec<(f64, f64)> = values
        .iter()
        .filter_map(|(idx, value)| {
            let color = *painted.get(idx)?;
            let position = *positions
                .entry(color)
                .or_insert_with(|| gradient_position(color));
            Some((*value, position))
        })
        .collect();
    points.sort_by(|a, b| a.0.total_cmp(&b.0));
    for pair in points.windows(2) {
        assert!(
            pair[1].1 >= pair[0].1 - TOLERANCE,
            "{what}: {:?} paints lower than {:?}",
            pair[1],
            pair[0]
        );
    }
    for &(value, position) in &points {
        if value < legend.mid_value {
            assert!(position <= 0.5 + TOLERANCE, "{what}: {value} below the mid");
        } else if value > legend.mid_value {
            assert!(position >= 0.5 - TOLERANCE, "{what}: {value} above the mid");
        }
        if value >= legend.max_value {
            assert!(position >= 1.0 - TOLERANCE, "{what}: {value} at the max");
        }
    }
}

/// The values of the owned land in a map mode.
fn land_values(ws: &Eu5Workspace, mode: MapMode) -> Vec<(LocationIdx, f64)> {
    let game = ws.gamestate();
    let levels = own_building_levels(game);
    game.locations
        .iter()
        .filter(|entry| {
            let terrain = ws.location_terrain(entry.idx());
            !entry.location().owner.is_dummy() && !terrain.is_water() && terrain.is_passable()
        })
        .map(|entry| {
            let value = location_value(game, &levels, entry.location(), entry.id(), mode);
            (entry.idx(), value)
        })
        .collect()
}

/// Each gradient mode paints its value of each location, and the legend runs
/// from zero to the largest value of the land. Population growth stops at the
/// 95th percentile (to within a location), and control at full control. The
/// religion mode paints a location's religion over its owner's.
pub fn map_modes_paint_their_save_field(ws: &mut Eu5Workspace) {
    for mode in GRADIENT_MODES {
        let legend = ws.set_map_mode(mode).legend;
        let MapLegend::Quantitative(config) = legend else {
            panic!("{mode:?}: a qualitative legend");
        };
        let values = land_values(ws, mode);
        let max = config.max_value;
        assert_eq!(config.min_value, 0.0, "{mode:?}");
        match mode {
            MapMode::Control => assert_eq!(max, 1.0),
            MapMode::PopulationGrowth => {
                let above = values.iter().filter(|(_, value)| *value > max).count();
                let at = values.iter().filter(|(_, value)| *value == max).count();
                let top = values.len() as f64 * 0.05;
                assert!(
                    at > 0 && above as f64 <= top + 1.0 && (above + at) as f64 >= top,
                    "{mode:?}: {max} is not the 95th percentile of {above} above and {at} at"
                );
            }
            _ => {
                let largest = values.iter().map(|(_, value)| *value).fold(0.0, f64::max);
                assert_close(max, largest, format!("{mode:?} legend max"));
            }
        }
        assert_gradient_follows(ws, legend, &values, &format!("{mode:?}"));
    }

    ws.set_map_mode(MapMode::Religion);
    let game = ws.gamestate();
    let buffers = ws.location_arrays().buffers();
    let rgb = |color: GpuColor| {
        let (r, g, b) = color.rgb();
        [r, g, b]
    };
    let religion_color = |religion| game.religion_manager.get(religion).map(|r| r.color.0);
    for entry in game.locations.iter() {
        let location = entry.location();
        let terrain = ws.location_terrain(entry.idx());
        let (Some(religion), Some(slot)) = (location.religion, ws.center_at(entry.idx())) else {
            continue;
        };
        if location.owner.is_dummy() || terrain.is_water() || !terrain.is_passable() {
            continue;
        }
        let slot = usize::from(slot.value());
        let id = entry.id().value();
        let primary = rgb(buffers.primary_colors()[slot]);
        assert_eq!(Some(primary), religion_color(religion), "religion of {id}");
        let owner_religion = game
            .countries
            .get_entry(location.owner)
            .and_then(|entry| entry.data()?.primary_religion)
            .and_then(religion_color);
        let secondary = rgb(buffers.secondary_colors()[slot]);
        assert_eq!(
            secondary,
            owner_religion.unwrap_or(primary),
            "owner religion of {id}"
        );
    }
}

/// A filter, the players, narrows the legend to its land. A picked country leaves it at
/// the scale of the world, on which all land paints.
pub fn legend_follows_a_filter_not_a_pick(ws: &mut Eu5Workspace) {
    ws.set_map_mode(MapMode::Development);
    let world = land_values(ws, MapMode::Development);
    let legend = ws.select_players().legend;
    let filter = ws.selection_state().selected_locations();
    if !filter.is_empty() {
        let mut land = world.clone();
        land.retain(|(idx, _)| filter.contains(idx));
        assert_legend_spans(ws, legend, &land, "players");
    }

    let country = largest_country(&land_by_owner(ws.gamestate()));
    let country = ws.gamestate().countries.get(country).unwrap();
    let picked = SelectionSet::Countries(vec![country]);
    let legend = ws.change_selection(SelectionOp::Replace, picked).legend;
    assert_legend_spans(ws, legend, &world, "pick");
}

/// The legend runs to the largest of `spanned`, which paints on its scale.
fn assert_legend_spans(
    ws: &Eu5Workspace,
    legend: MapLegend,
    spanned: &[(LocationIdx, f64)],
    what: &str,
) {
    let MapLegend::Quantitative(config) = legend else {
        panic!("{what}: a qualitative legend");
    };
    let max = spanned.iter().map(|(_, value)| *value).fold(0.0, f64::max);
    assert_close(config.max_value, max, format!("{what} max"));
    assert_gradient_follows(ws, legend, spanned, what);
}

/// The great powers are the ten countries with land of the best great power
/// rank in the save, then the players outside them. Each row has the sums of
/// the country's land and its tax and trade income. Returns the number of
/// players outside the ten, so the snapshot shows that the fixture covers one.
pub fn great_powers_follow_the_save(
    ws: &mut Eu5Workspace,
    localization: &Localization,
) -> serde_json::Value {
    let game = ws.gamestate();
    let land = land_by_owner(game);
    let players: Vec<CountryId> = game.played_countries.iter().map(|p| p.country).collect();
    let mut ranked: Vec<(i32, CountryId)> = land
        .keys()
        .filter_map(|&id| Some((game.countries.get_entry(id)?.data()?.great_power_rank, id)))
        .filter(|&(rank, _)| rank > 0)
        .collect();
    ranked.sort_unstable();
    let expected: Vec<CountryId> = ranked
        .iter()
        .enumerate()
        .filter(|(at, (_, id))| *at < 10 || players.contains(id))
        .map(|(_, (_, id))| *id)
        .collect();

    let rows = ws.presenter(localization).political_world_scoreboard().rows;
    let mut ids = Vec::new();
    for row in &rows {
        let tag = &row.country.tag;
        let idx = ws.country_idx(row.country.country.key.value()).unwrap();
        let entry = game.countries.index(idx);
        let data = entry.data().unwrap();
        let land = &land[&entry.id()];
        assert_eq!(row.ordinal_rank as i32, data.great_power_rank, "{tag}");
        assert_eq!(f64::from(row.total_population), land.population, "{tag}");
        assert_close(row.total_state_efficacy, land.effective_development, tag);
        let income = data.monthly_tax_and_trade_income();
        assert_eq!(row.tax_trade_income, income, "{tag}");
        ids.push(entry.id());
    }
    assert_eq!(ids, expected);
    rows.len().saturating_sub(10).into()
}

/// A focused location shows its own value in each mode, and any other hover
/// shows the value of its owner's land: a sum, or for control, the mean.
/// Growth is left out, as its value is a formula and not a field of the save.
/// The location of each mode has the largest value on the land of the largest
/// country short of full control, so that control shows in its value, and for
/// building levels, also a foreign building.
pub fn hover_stats_follow_the_save(ws: &mut Eu5Workspace, localization: &Localization) {
    let game = ws.gamestate();
    let land = land_by_owner(game);
    let country = largest_country(&land);
    let land = &land[&country];
    let foreign: HashSet<LocationId> = game
        .building_manager
        .database
        .iter()
        .filter(|building| building.owner != country)
        .map(|building| building.location)
        .collect();
    let modes: Vec<_> = GRADIENT_MODES
        .into_iter()
        .filter(|&mode| mode != MapMode::PopulationGrowth)
        .map(|mode| {
            let (idx, value) = land_values(ws, mode)
                .into_iter()
                .filter(|(idx, _)| {
                    let location = game.locations.index(*idx).location();
                    location.owner == country && location.control < 1.0
                })
                .max_by(|a, b| {
                    let foreign = |idx| {
                        mode == MapMode::BuildingLevels
                            && foreign.contains(&game.locations.index(idx).id())
                    };
                    (foreign(a.0), a.1)
                        .partial_cmp(&(foreign(b.0), b.1))
                        .unwrap()
                })
                .unwrap();
            (mode, idx, value)
        })
        .collect();

    let value = |stat: HoverStat| match stat {
        HoverStat::Control { value }
        | HoverStat::Development { value }
        | HoverStat::RgoLevel { value }
        | HoverStat::BuildingLevels { value }
        | HoverStat::Wealth { value }
        | HoverStat::UnrealizedTaxBase { value }
        | HoverStat::StateEfficacy { value } => value,
        HoverStat::Population { value } => f64::from(value),
        stat => panic!("{stat:?} has no value"),
    };
    for (mode, location, location_value) in modes {
        let country_value = match mode {
            MapMode::Control => land.control / f64::from(land.locations),
            MapMode::Development => land.development,
            MapMode::Population => land.population,
            MapMode::RgoLevel => land.rgo_levels,
            MapMode::BuildingLevels => land.building_levels,
            MapMode::Wealth => land.possible_tax,
            MapMode::UnrealizedTaxBase => land.possible_tax - land.tax,
            MapMode::StateEfficacy => land.effective_development,
            _ => unreachable!(),
        };
        ws.clear_selection();
        ws.set_map_mode(mode);
        let DisplayData::Country { stat, .. } = ws.presenter(localization).hover_data(location)
        else {
            panic!("{mode:?}: a hover on owned land names its owner");
        };
        assert_close(value(stat), country_value, format!("{mode:?} country"));

        ws.set_focused_location(location);
        let DisplayData::Location { stat, .. } = ws.presenter(localization).hover_data(location)
        else {
            panic!("{mode:?}: a hover on the focus shows the location");
        };
        assert_close(value(stat), location_value, format!("{mode:?} location"));
    }
}

/// A country profile has the sums of the country's land, its income, and its
/// gold with the principal it lent and without the principal it owes. A rank
/// counts the countries with land that have more, and a tie those with the
/// same value. A country that no longer exists keeps its values in the save,
/// so a country without land is not in the count, but it is one of its own
/// tie. Returns the largest stability tie and whether a lender was checked, so
/// the snapshot shows what the fixture covers.
pub fn country_profiles_follow_the_save(
    ws: &mut Eu5Workspace,
    localization: &Localization,
) -> serde_json::Value {
    let game = ws.gamestate();
    let land = land_by_owner(game);
    let mut loans = HashMap::<CountryId, f64>::new();
    for loan in game.loan_manager.database.values() {
        *loans.entry(loan.borrower).or_default() -= loan.amount;
        if !loan.lender.is_dummy() {
            *loans.entry(loan.lender).or_default() += loan.amount;
        }
    }
    let cohort: Vec<(&Country, &Land)> = land
        .iter()
        .filter_map(|(&id, land)| Some((game.countries.get_entry(id)?.data()?, land)))
        .collect();

    let lender = loans
        .iter()
        .filter(|(_, balance)| **balance > 0.0)
        .max_by(|a, b| a.1.total_cmp(b.1))
        .map(|(id, _)| *id);
    let landless = game
        .countries
        .iter()
        .find(|entry| entry.data().is_some() && !land.contains_key(&entry.id()))
        .map(|entry| entry.id());
    let players = game.played_countries.iter().map(|p| p.country);
    let checked: Vec<CountryId> = land
        .keys()
        .copied()
        .step_by(50)
        .chain(players)
        .chain(lender)
        .chain(landless)
        .collect();

    let no_land = Land::default();
    let presenter = ws.presenter(localization);
    let mut largest_tie = 0;
    for id in checked {
        let idx = game.countries.get(id).unwrap();
        let entry = game.countries.index(idx);
        let tag = entry.tag().to_str();
        let data = entry.data().unwrap();
        let own = land.get(&id).unwrap_or(&no_land);
        let overview = presenter.country_profile(idx).unwrap().overview;
        let net_gold = data.currency_data.gold + loans.get(&id).copied().unwrap_or(0.0);
        assert_close(overview.net_gold, net_gold, format!("{tag} net gold"));
        assert_eq!(overview.income, data.economy.income, "{tag}");
        assert_close(overview.wealth, own.possible_tax, format!("{tag} wealth"));
        assert_close(overview.tax_base, own.tax, format!("{tag} tax base"));
        assert_eq!(
            f64::from(overview.total_population),
            own.population,
            "{tag}"
        );
        let effective = own.effective_development;
        assert_close(
            overview.effective_development,
            effective,
            format!("{tag} effective"),
        );
        assert_close(
            overview.building_levels,
            own.building_levels,
            format!("{tag} building levels"),
        );

        let ranks = overview.ranks;
        assert_eq!(ranks.cohort as usize, cohort.len(), "{tag}");
        let outside = u32::from(!land.contains_key(&id));
        let rank = |value: &dyn Fn(&Country, &Land) -> f64| {
            let own = value(data, own);
            let above = cohort.iter().filter(|(d, l)| value(d, l) > own).count();
            let tied = cohort.iter().filter(|(d, l)| value(d, l) == own).count();
            (above as u32 + 1, tied as u32 + outside)
        };
        let stability = rank(&|d, _| d.currency_data.stability);
        assert_eq!((ranks.stability, ranks.ties.stability), stability, "{tag}");
        let wealth = rank(&|_, l| l.possible_tax);
        assert_eq!((ranks.wealth, ranks.ties.wealth), wealth, "{tag}");
        largest_tie = largest_tie.max(ranks.ties.stability - outside);
    }
    serde_json::json!({
        "largest_stability_tie": largest_tie,
        "lender": lender.is_some(),
        "landless": landless.is_some(),
    })
}

/// Poland_1339 is an earlier save of the campaign of Poland_1455, so on its
/// date the timeline shows the owners of the earlier save: 8,790 locations
/// change hands in between. The 13 locations that SCO and SBL traded by 1339
/// are left out, as the game recorded no history entry for the trade.
pub fn past_owners_match_an_earlier_save(ws: &mut Eu5Workspace) {
    let arena = bumpalo::Bump::new();
    let file = Eu5File::from_file(crate::utils::request_file("Poland_1339-02-03.eu5")).unwrap();
    let earlier = Eu5SaveLoader::open(file, crate::utils::tokens())
        .unwrap()
        .parse(&arena)
        .unwrap()
        .gamestate;
    ws.set_timeline_date(earlier.metadata().date);
    let (mut changed, mut unrecorded) = (0, 0);
    for entry in earlier.locations.iter() {
        let location = entry.location();
        let idx = ws.gamestate().locations.get(entry.id()).unwrap();
        changed +=
            usize::from(ws.gamestate().locations.index(idx).location().owner != location.owner);
        let recorded = location.ownership_history.last().map(|owned| owned.owner);
        if recorded.unwrap_or_default() != location.owner {
            unrecorded += 1;
            continue;
        }
        assert_eq!(
            ws.owner_at_timeline_date(idx),
            location.owner,
            "location {}",
            entry.id().value()
        );
    }
    assert_eq!((changed, unrecorded), (8_790, 13));
}

/// The land of each country in the tables, joined by their rows, has the sums of the save.
/// The scope of a selected country is that land, also while the map shows a past date.
pub fn tables_follow_the_save(ws: &mut Eu5Workspace, localization: &Localization) {
    let presenter = ws.presenter(localization);
    let countries = presenter.country_table();
    let locations = presenter.location_table();
    let pops = presenter.pop_table();
    let buildings = presenter.building_table();

    let mut sums = vec![[0.0; 4]; countries.id.len()];
    let mut add = |owner: u32, column: usize, value: f64| {
        if owner != NONE {
            sums[owner as usize][column] += value;
        }
    };
    for (row, &owner) in locations.owner.iter().enumerate() {
        let effective = locations.control[row] * locations.development[row];
        add(owner, 0, effective.into());
        add(owner, 1, locations.possible_tax[row].into());
    }
    for (&location, &people) in pops.location.iter().zip(&pops.people) {
        add(locations.owner[location as usize], 2, people.into());
    }
    for (&location, &workers) in buildings.location.iter().zip(&buildings.workers) {
        add(locations.owner[location as usize], 3, workers.into());
    }

    let land = land_by_owner(ws.gamestate());
    let row = |id: CountryId| countries.id.iter().position(|&x| x == id.value()).unwrap();
    for (&id, land) in &land {
        let expected = [
            land.effective_development,
            land.possible_tax,
            land.population,
            land.building_employment,
        ];
        let actual = sums[row(id)];
        let is_near = |(a, b): (f64, f64)| (a - b).abs() <= 1e-5 * b;
        assert!(
            actual.into_iter().zip(expected).all(is_near),
            "{id:?}: {actual:?} != {expected:?}"
        );
    }

    let row = row(largest_country(&land)) as u32;
    let country = ws.country_at_row(row).unwrap();
    ws.change_selection(SelectionOp::Replace, SelectionSet::Countries(vec![country]));
    ws.set_timeline_date(ws.timeline_summary().start);
    let owned = locations.owner.iter().map(|&owner| u8::from(owner == row));
    assert_eq!(ws.scope().mask, owned.collect::<Vec<_>>());
}

/// The figures of one save as the game shows them.
pub fn poland_1455_has_its_records(ws: &mut Eu5Workspace, localization: &Localization) {
    let presenter = ws.presenter(localization);
    let countries = presenter.country_table();
    let name = |row: u32| countries.refs[row as usize].country.name.as_str();
    let detail = |id: u32| {
        let country = ws.gamestate().countries.get(CountryId::new(id)).unwrap();
        presenter.country_detail(country).unwrap()
    };

    // Anjou has 40 of its own, and a hired company.
    assert_eq!(detail(1171).regiments, 46);
    // Units on loan are their owner's: Hungary uses two regiments and two ships of
    // others, and England two regiments and seven ships of the Pale.
    let [hungary, pale] = [381, 312].map(|id| {
        let country = detail(id);
        (country.regiments, country.men.round(), country.ships)
    });
    assert_eq!(hungary, (48, 32_797.0, 0));
    assert_eq!(pale, (19, 8_690.0, 16));

    // The desire is the subject's own, and Poland has none.
    let subjects = detail(1961).subjects;
    let samogitia = subjects.iter().find(|x| name(x.country) == "Samogitia");
    assert_eq!(samogitia.unwrap().liberty_desire, Some(7.5));

    let wars = presenter.wars();
    let war = wars
        .iter()
        .find(|war| war.name == "The 3rd Phase of the Hundred Years War")
        .unwrap();
    let side = |side: &WarSide| {
        let losses = side.losses.as_ref().unwrap();
        let men = losses.battle + losses.attrition + losses.capture;
        (name(side.leader.unwrap()), men, losses.ships)
    };
    assert_eq!(side(&war.attacker), ("France", 5860, 25));
    assert_eq!(side(&war.defender), ("England", 8902, 12));
    assert_eq!(war.score, Some(-18.0));
    let battle = war.largest_battle.as_ref().unwrap();
    assert_eq!(battle.place, "Vitoria");
    assert_eq!((battle.attackers_lost, battle.defenders_lost), (1631, 3884));
}
