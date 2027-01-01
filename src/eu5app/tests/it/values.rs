//! The values that a user reads, against the fields of the save.

use std::collections::{BTreeMap, HashMap, HashSet};

use campaign_analysis::{Query, Selection, Session, SnapshotSource, View};
use eu5app::analysis::{CountryDimension, CountryMetric, Eu5Analysis, Eu5Answer, Eu5Query};
use eu5app::game_data::Localization;
use eu5app::gradient::{MapLegend, palette_stops};
use eu5app::hover::presentation::{DisplayData, HoverStat, LandEvent};
use eu5app::tables::{NONE, WarSide};
use eu5app::view::{MapKey, Paint};
use eu5app::{
    Eu5SaveLoader, Eu5Workspace, FilterSubject, LastingCountry, MapMode, OverlayTable, SelectionOp,
    Srgb, TableCell, UiCountryId,
};
use eu5save::models::{
    CountryId, Gamestate, Location, LocationId, LocationIdx, LocationRank, PopulationType,
};
use eu5save::{Eu5Date, Eu5File};
use jomini::common::PdsDate;
use pdx_map::{GpuColor, LocationFlags};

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
        let income = data(id).map_or(0.0, |d| d.economy.income);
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

/// The place of a color on the gradient of the legend, from 0 to 1.
fn gradient_position(stops: &[(f64, (u8, u8, u8))], color: [u8; 3]) -> f64 {
    let distance = |&(_, (r, g, b)): &(f64, (u8, u8, u8))| -> i32 {
        [r, g, b]
            .into_iter()
            .zip(color)
            .map(|(a, b)| (i32::from(a) - i32::from(b)).pow(2))
            .sum()
    };
    stops.iter().min_by_key(|stop| distance(stop)).unwrap().0
}

/// Check that the gradient of the land in `values` follows the legend: the
/// colors rise with the value from the min value of the legend, cross the middle
/// of the gradient at its mid value, and reach the top at its max value.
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
    let stops = palette_stops(legend.palette);
    let mut positions = HashMap::new();
    let mut points: Vec<(f64, f64)> = values
        .iter()
        .filter_map(|(idx, value)| {
            let color = *painted.get(idx)?;
            let position = *positions
                .entry(color)
                .or_insert_with(|| gradient_position(&stops, color));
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
        if value <= legend.min_value {
            assert!(position <= TOLERANCE, "{what}: {value} at the min");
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
/// from zero to the largest value of the land. Control stops at full control, and
/// population growth runs from a loss to a gain of one size. The religion mode paints a
/// location's religion over its owner's.
pub fn map_modes_paint_their_save_field(ws: &mut Eu5Workspace) {
    for mode in GRADIENT_MODES {
        let legend = ws.set_map_mode(mode).legend;
        let MapLegend::Quantitative(config) = legend else {
            panic!("{mode:?}: a qualitative legend");
        };
        let values = land_values(ws, mode);
        let max = config.max_value;
        if mode != MapMode::PopulationGrowth {
            assert_eq!(config.min_value, 0.0, "{mode:?}");
        }
        match mode {
            MapMode::Control => assert_eq!(max, 1.0),
            MapMode::PopulationGrowth => {
                assert_eq!((config.min_value, config.mid_value), (-max, 0.0));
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
    let legend = ws
        .change_filter(SelectionOp::Replace, vec![FilterSubject::Players])
        .legend;
    let filter = ws.selection_state().selected_locations();
    if !filter.is_empty() {
        let mut land = world.clone();
        land.retain(|(idx, _)| filter.contains(idx));
        assert_legend_spans(ws, legend, &land, "players");
    }

    let country = largest_country(&land_by_owner(ws.gamestate()));
    let picked = vec![FilterSubject::Country(country.real_id().unwrap())];
    let legend = ws.change_filter(SelectionOp::Replace, picked).legend;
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

/// A focused location shows its own value in each mode, and any other hover
/// shows the value of its owner's land: a sum, or for control, the mean by
/// development. Growth is left out, as its value is a formula and not a field of
/// the save.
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
            MapMode::Control => land.effective_development / land.development,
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

/// Poland_1339 is an earlier save of the campaign of Poland_1455, so on its
/// date the timeline shows the owners of the earlier save: 8,790 locations
/// change hands in between. Only the 13 locations that SCO and SBL traded by 1339
/// differ, as the game recorded no history entry for the trade.
pub fn past_owners_match_an_earlier_save(ws: &mut Eu5Workspace) {
    let arena = bumpalo::Bump::new();
    let file = Eu5File::from_file(crate::utils::request_file("Poland_1339-02-03.eu5")).unwrap();
    let earlier = Eu5SaveLoader::open(file, crate::utils::tokens())
        .unwrap()
        .parse(&arena)
        .unwrap()
        .gamestate;
    ws.set_timeline_date(earlier.metadata().date);
    let tag = |owner| {
        let idx = earlier.countries.get(owner)?;
        Some(earlier.countries.index(idx).tag().as_str())
    };
    let (mut changed, mut unrecorded) = (0, 0);
    for entry in earlier.locations.iter() {
        let owner = entry.location().owner;
        let idx = ws.gamestate().locations.get(entry.id()).unwrap();
        changed += usize::from(ws.gamestate().locations.index(idx).location().owner != owner);
        // By tag, because a civil war in between can have given the country another id.
        let past = ws.country_identity_at_timeline_date(ws.owner_at_timeline_date(idx));
        if past.map(|past| past.tag) == tag(owner) {
            continue;
        }
        let recorded = entry.location().ownership_history.last();
        assert_ne!(
            recorded.map(|owned| owned.owner),
            Some(owner),
            "location {}",
            entry.id().value()
        );
        unrecorded += 1;
    }
    assert_eq!((changed, unrecorded), (8_790, 13));
}

/// Clanricarde took Kilconnell in 1342, lost it in 1361 and got it back in 1423, by the
/// save file. The map, the pointer, the key, the page and the picture all say so.
pub fn clanricarde_lost_its_land_and_got_it_back(
    ws: &mut Eu5Workspace,
    localization: &Localization,
) {
    let presenter = ws.presenter(localization);
    let countries = presenter.country_table();
    let row_of = |name: &str| countries.refs.iter().position(|x| x.country.name == name);
    let row = row_of("Clanricarde").unwrap();
    let id = UiCountryId(countries.id[row]);
    let tag = countries.refs[row].tag.clone();
    let [hy_many, offaly, england] =
        ["Hy Many", "Offaly", "England"].map(|name| row_of(name).unwrap() as u32);
    let locations = presenter.location_table();
    let place = locations.names.iter().position(|name| name == "Kilconnell");
    let (place, idx) = (
        place.unwrap() as u32,
        LocationIdx::new(locations.location[place.unwrap()]),
    );

    let land = ws.land_table(row as u32).unwrap();
    let days = land.days.iter();
    let days = days.filter(|day| day.locations.contains(&place));
    let moves: Vec<_> = days
        .map(|day| (day.day / 365, day.gained > 0, day.others[0].0))
        .collect();
    assert_eq!(
        moves,
        [
            (1342, true, hy_many),
            (1361, false, offaly),
            (1423, true, england)
        ]
    );
    // It had ten locations until that loss, and today those of the location table.
    let counts = land.counts.unwrap();
    let count = |year: usize| counts[year - 1337].locations;
    let today = locations.owner.iter().filter(|&&owner| owner == row as u32);
    assert_eq!((count(1361), count(1362)), (10, 0));
    assert_eq!(counts.last().unwrap().locations as usize, today.count());

    ws.paint(&Paint::Land {
        country: LastingCountry { id, tag },
    });
    let counts = |table: OverlayTable| -> Vec<(String, i64)> {
        let rows = table.rows.into_iter().map(|row| match &*row {
            [TableCell::Text(name), TableCell::Integer(count)] => (name.clone(), *count),
            _ => panic!("{row:?}"),
        });
        rows.collect()
    };
    let named = |name: &str| Some(name.to_string());
    // Each event has its year and that of its step in the key. The last date leaves out 1361 to
    // 1423, so the owner is the same and the shade is not.
    for (year, event, lost) in [
        (1340, None, 0),
        (
            1400,
            Some((
                1361,
                1360,
                LandEvent::Lost {
                    to: named("Offaly"),
                },
            )),
            10,
        ),
        (
            1350,
            Some((
                1342,
                1337,
                LandEvent::Gained {
                    from: named("Hy Many"),
                },
            )),
            0,
        ),
        (
            1440,
            Some((
                1423,
                1420,
                LandEvent::Gained {
                    from: named("England"),
                },
            )),
            10,
        ),
    ] {
        ws.set_timeline_date(Eu5Date::from_ymd_opt(year, 1, 1).unwrap());
        let presenter = ws.presenter(localization);
        let slot = usize::from(ws.center_at(idx).unwrap().value());
        let painted = ws.location_arrays().buffers().primary_colors()[slot];
        let Some(MapKey::Land { steps, .. }) = presenter.map_key() else {
            panic!("no key of land");
        };
        let years: Vec<_> = steps.iter().map(|step| step.year).collect();
        assert_eq!(years, [1337, 1360, 1380, 1400, 1420, 1440]);
        match (presenter.hover_data(idx), &event) {
            (DisplayData::HistoricalCountry { name, .. }, None) => {
                assert_eq!((name.as_str(), painted), ("Hy Many", GpuColor::UNOWNED));
            }
            (
                DisplayData::PastLand {
                    event,
                    year,
                    holder,
                    ..
                },
                Some((day, from, expected)),
            ) => {
                assert_eq!((&year, &event, holder), (day, expected, None));
                let step = steps.iter().find(|step| step.year == *from).unwrap();
                let (r, g, b) = painted.rgb();
                let is_lost = matches!(event, LandEvent::Lost { .. });
                let in_key = if is_lost { step.lost } else { step.gained };
                assert_eq!(Srgb([r, g, b]), in_key, "{year}");
            }
            other => panic!("{other:?}"),
        }
        let caption = presenter.get_overlay_data();
        let lost: Vec<_> = (lost > 0)
            .then(|| ("Offaly".into(), lost))
            .into_iter()
            .collect();
        assert_eq!(counts(caption.right_table), lost, "{year}");
    }
    let presenter = ws.presenter(localization);
    assert_eq!(
        presenter.overlay_title(),
        "Clanricarde: territorial changes"
    );
    let gained = counts(presenter.get_overlay_data().left_table);
    let gained: Vec<_> = gained.iter().map(|(name, n)| (name.as_str(), *n)).collect();
    assert_eq!(gained[..2], [("England", 9), ("Mayo", 3)]);
    assert!(gained.contains(&("Hy Many", 2)) && gained.contains(&("Firceall", 1)));
}

/// The world paid 2.76 ducats for cloth, and Mubemde less than half of that, by the save
/// file. The map, the pointer, the key, the table and the picture all say so.
pub fn cloth_is_cheap_in_mubemde(ws: &mut Eu5Workspace, localization: &Localization) {
    let trade = ws.presenter(localization).trade_table();
    let good = trade.goods.iter().position(|x| x.key == "cloth").unwrap();
    let market_of = |name: &str| {
        let row = trade.markets.iter().position(|x| x.market.name == name);
        let row = row.unwrap();
        let center = LocationIdx::new(trade.markets[row].anchor_location_idx.value());
        (row as u32, center)
    };
    let (mubemde, center) = market_of("Mubemde Market");
    let (_, tongatapu) = market_of("Tongatapu Market");
    ws.paint(&Paint::Price {
        good: "cloth".into(),
    });

    let presenter = ws.presenter(localization);
    let Some(MapKey::Price {
        title,
        average,
        ramp,
        ..
    }) = presenter.map_key()
    else {
        panic!("no key of a price");
    };
    assert_eq!(
        (title.as_str(), (average * 100.0).round()),
        ("Cloth price", 276.0)
    );
    let painted = |idx| {
        let slot = usize::from(ws.center_at(idx).unwrap().value());
        Srgb::from(ws.location_arrays().buffers().primary_colors()[slot])
    };
    assert_eq!(painted(center), ramp[0]);
    // It neither lacks cloth nor has any over.
    assert_eq!(painted(tongatapu), Srgb::from(GpuColor::UNOWNED));
    let mut cells = (0..trade.good.len()).filter(|&i| trade.good[i] == good as u32);
    let cell = cells.find(|&i| trade.market[i] == mubemde).unwrap();
    let Srgb([r, g, b]) = ramp[0];
    assert_eq!(trade.price_color[cell].to_be_bytes(), [0, r, g, b]);

    let priced = |stat: &HoverStat| match stat {
        HoverStat::Price { value } => Some((value * 1000.0).round()),
        HoverStat::None => None,
        other => panic!("{other:?}"),
    };
    let market_price = |idx| match presenter.hover_data(idx) {
        DisplayData::Market { stat, .. } => priced(&stat),
        other => panic!("{other:?}"),
    };
    assert_eq!(market_price(center), Some(1346.0));
    assert_eq!(market_price(tongatapu), None);

    // A country that is picked does not take the pointer off its markets.
    let owner = FilterSubject::Country(ws.country_at(center).unwrap());
    ws.change_filter(SelectionOp::Replace, vec![owner]);
    ws.handle_location_hover(center);
    let flags = ws.location_arrays().buffers().state_flags();
    let is_lit = |look: &&LocationFlags| look.contains(LocationFlags::HIGHLIGHTED);
    assert!(flags.iter().filter(is_lit).count() > 1);
    let hovered = ws.presenter(localization).hover_data(center);
    assert!(matches!(hovered, DisplayData::Market { .. }), "{hovered:?}");

    // In the market that is picked, the pointer is on a location. The picture is of the world.
    ws.click(SelectionOp::Replace, center);
    let presenter = ws.presenter(localization);
    match presenter.hover_data(center) {
        DisplayData::Location { stat, .. } => assert_eq!(priced(&stat), Some(1346.0)),
        other => panic!("{other:?}"),
    }
    let caption = presenter.get_overlay_data();
    let first = |table: &OverlayTable| match &*table.rows[0] {
        [
            TableCell::Text(name),
            TableCell::Float { value: units, .. },
            TableCell::Float { value: price, .. },
        ] => (name.clone(), units.round(), (price * 100.0).round()),
        other => panic!("{other:?}"),
    };
    assert_eq!(first(&caption.left_table), ("Varanasi".into(), 39.0, 302.0));
    assert_eq!(
        first(&caption.right_table),
        ("Constantinople".into(), 26.0, 246.0)
    );

    // Nobody bought steel.
    ws.paint(&Paint::Price {
        good: "steel".into(),
    });
    assert_eq!(
        ws.view().paint,
        Paint::Mode {
            mode: MapMode::Markets
        }
    );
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

    let mut in_buildings = vec![0.0; locations.people.len()];
    for (&location, &workers) in buildings.location.iter().zip(&buildings.workers) {
        in_buildings[location as usize] += f64::from(workers);
    }
    let mut peasants = vec![0.0; locations.people.len()];
    for ((&location, &kind), &people) in pops.location.iter().zip(&pops.kind).zip(&pops.people) {
        if eu5app::population::POP_TYPES[usize::from(kind)] == PopulationType::Peasants {
            peasants[location as usize] += f64::from(people);
        }
    }
    for (row, &people) in locations.people.iter().enumerate() {
        let [working, free] = [&locations.working, &locations.free_peasants].map(|c| c[row].into());
        // The save counts pops and work on different days.
        let fits = |part: f64, whole: f64| part <= whole * 1.02 + 200.0;
        assert!(fits(working + free, people.into()) && fits(free, peasants[row]));
        assert!(fits(in_buildings[row], working));
    }
    let free: f32 = locations.free_peasants.iter().sum();
    assert!(f64::from(free) > peasants.iter().sum::<f64>() / 2.0);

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

    let country = largest_country(&land);
    let row = row(country) as u32;
    let country = FilterSubject::Country(country.real_id().unwrap());
    ws.change_filter(SelectionOp::Replace, vec![country]);
    ws.set_timeline_date(ws.timeline_summary().start);
    let owned = locations.owner.iter().map(|&owner| u8::from(owner == row));
    assert_eq!(ws.scope().mask, owned.collect::<Vec<_>>());

    // Every other country is whole, also one with a lake, which the world has not.
    ws.set_timeline_date(ws.timeline_summary().end);
    ws.clear_selection();
    ws.change_filter(SelectionOp::Remove, vec![country]);
    assert_eq!(ws.scope().countries.len(), land.len() - 1);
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
    // All men of the Pale are levies, but for the two regiments that it lends to England.
    let regulars = |id: u32| {
        let row = countries.id.iter().position(|&x| x == id).unwrap();
        countries.regulars[row].round()
    };
    assert_eq!([regulars(312), regulars(1961)], [1_400.0, 5_744.0]);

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
