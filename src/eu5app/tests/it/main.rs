mod analysis;
mod utils;
mod values;

use std::collections::{BTreeMap, BTreeSet};

use eu5app::ColorIdx;
use eu5app::entity_profile::EntityKind;
use eu5app::game_data::Localization;
use eu5app::hover::presentation::DisplayData as HoverDisplayData;
use eu5app::insights::markets::presentation::MarketPeopleRow;
use eu5app::map_names::{MapName, MapNames};
use eu5app::insights::production::ProductionScope;
use eu5app::population::PopulationHistory;
use eu5app::{
    Eu5SaveLoader, Eu5Workspace, LocationData, MapMode, SelectionOp, SelectionPreset, SelectionSet,
    SelectionTarget,
};
use eu5save::Eu5File;
use eu5save::hash::FnvHashSet;
use eu5save::models::{CountryId, LocationIdx, MarketId};
use jomini::common::PdsDate;

const ALL_MAP_MODES: [MapMode; 12] = [
    MapMode::Political,
    MapMode::Control,
    MapMode::Development,
    MapMode::Population,
    MapMode::Markets,
    MapMode::RgoLevel,
    MapMode::BuildingLevels,
    MapMode::Wealth,
    MapMode::UnrealizedTaxBase,
    MapMode::Religion,
    MapMode::StateEfficacy,
    MapMode::PopulationGrowth,
];

fn find_owned_location(workspace: &Eu5Workspace) -> Option<LocationIdx> {
    for entry in workspace.gamestate().locations.iter() {
        let idx = entry.idx();
        let loc = entry.location();
        if !loc.owner.is_dummy() {
            let terrain = workspace.location_terrain(idx);
            if !terrain.is_water() && terrain.is_passable() {
                return Some(idx);
            }
        }
    }
    None
}

fn find_owned_market_anchor(workspace: &Eu5Workspace) -> Option<(MarketId, LocationIdx)> {
    workspace
        .gamestate()
        .market_manager
        .database
        .iter_with_id()
        .find_map(|(id, market)| {
            let idx = workspace.gamestate().locations.get(market.center)?;
            let loc = workspace.gamestate().locations.index(idx).location();
            (loc.market == Some(id) && !loc.owner.is_dummy()).then_some((id, idx))
        })
}

fn find_location_without_market(workspace: &Eu5Workspace) -> Option<LocationIdx> {
    workspace
        .gamestate()
        .locations
        .iter()
        .find(|entry| entry.location().market.is_none())
        .map(|entry| entry.idx())
}

/// Load each save once and run all workspace scenarios.
/// Cargo test filters select this test, not individual scenarios.
/// A failed scenario stops the current save. The glob continues with other saves
/// unless INSTA_GLOB_FAIL_FAST is set.
#[test]
fn workspace_scenarios() {
    if !utils::has_private_assets() {
        return;
    }
    insta::glob!("saves.d/*.save", |path| {
        let save_name = path
            .file_stem()
            .and_then(|s| s.to_str())
            .expect("pointer file stem is UTF-8");
        let arena = bumpalo::Bump::new();
        let mut loaded = utils::build_workspace(&arena, save_name);
        let localization = loaded.localization;
        let ws = &mut loaded.workspace;

        let mut snapshot =
            run_workspace_scenario(save_name, "snapshot", ws, |ws| workspace_snapshot(ws));
        snapshot["returning_countries"] =
            run_workspace_scenario(save_name, "returning countries", ws, |ws| {
                returning_countries_stay_one_country(ws, &localization, save_name)
            });
        snapshot["country_profiles"] =
            run_workspace_scenario(save_name, "country profiles", ws, |ws| {
                values::country_profiles_follow_the_save(ws, &localization)
            });
        snapshot["selection_targets"] =
            run_workspace_scenario(save_name, "selection targets", ws, |ws| {
                selection_targets_select_the_same_land(ws, save_name)
            });
        snapshot["box_on_filled_terrain"] =
            run_workspace_scenario(save_name, "box on filled terrain", ws, |ws| {
                a_box_on_filled_terrain_adds_its_country(ws, save_name)
            });
        snapshot["most_foreign_building"] =
            run_workspace_scenario(save_name, "foreign owner cells", ws, |ws| {
                foreign_owner_cells_hold_the_most_foreign_building(ws, &localization)
            })
            .into();
        snapshot["players_scope"] =
            run_workspace_scenario(save_name, "players scope", ws, players_scope);
        snapshot["swatches"] =
            run_workspace_scenario(save_name, "swatches match the map", ws, |ws| {
                swatches_match_the_map(ws, &localization)
            });
        snapshot["market_people"] =
            run_workspace_scenario(save_name, "market people add up", ws, |ws| {
                market_people_add_up(ws, &localization)
            });
        snapshot["players_outside_the_great_powers"] =
            run_workspace_scenario(save_name, "great powers", ws, |ws| {
                values::great_powers_follow_the_save(ws, &localization)
            });
        snapshot["map_names"] = run_workspace_scenario(save_name, "map names", ws, |ws| {
            map_names_are_those_of_the_date(ws, &localization)
        });
        snapshot["production"] =
            run_workspace_scenario(save_name, "production matches the markets", ws, |ws| {
                production_matches_the_markets(ws, &localization)
            });
        insta::assert_json_snapshot!(snapshot);

        run_workspace_scenario(save_name, "profile identity", ws, |ws| {
            profile_identity_follows_the_selection(ws, &localization)
        });
        run_workspace_scenario(save_name, "selection outside markets", ws, |ws| {
            market_selection_without_a_market_stays_empty(ws)
        });
        run_workspace_scenario(save_name, "indices end with the save", ws, |ws| {
            indices_end_with_the_save(ws)
        });
        run_workspace_scenario(save_name, "timeline round trip", ws, |ws| {
            timeline_round_trip_restores_the_live_map(ws, save_name)
        });
        run_workspace_scenario(save_name, "incremental timeline", ws, |ws| {
            incremental_timeline_steps_match_a_full_repaint(ws, save_name)
        });
        run_workspace_scenario(save_name, "selection follows the timeline", ws, |ws| {
            country_selection_follows_the_timeline(ws, &localization, save_name)
        });
        run_workspace_scenario(save_name, "no name shows a token", ws, |ws| {
            no_name_shows_a_token(ws, &localization)
        });
        run_workspace_scenario(save_name, "population history is in people", ws, |ws| {
            population_history_is_in_people(ws, &localization)
        });
        run_workspace_scenario(save_name, "insight ties follow keys", ws, |ws| {
            insight_ties_follow_keys(ws, &localization, save_name)
        });
        run_workspace_scenario(
            save_name,
            "analytics",
            ws,
            values::analytics_follow_the_save,
        );
        run_workspace_scenario(
            save_name,
            "map modes paint their save field",
            ws,
            values::map_modes_paint_their_save_field,
        );
        run_workspace_scenario(
            save_name,
            "legend follows the selection",
            ws,
            values::legend_follows_the_selection,
        );
        run_workspace_scenario(save_name, "hover stats", ws, |ws| {
            values::hover_stats_follow_the_save(ws, &localization)
        });
        if save_name == "Poland_1455-01-01.eu5" {
            run_workspace_scenario(
                save_name,
                "past owners",
                ws,
                values::past_owners_match_an_earlier_save,
            );
            run_workspace_scenario(
                save_name,
                "impassable fill",
                ws,
                impassable_fill_matches_the_game,
            );
        }
    });
}

// Restore public state before each scenario. Internal caches can retain data.
fn run_workspace_scenario<'bump, T>(
    save_name: &str,
    scenario_name: &str,
    ws: &mut Eu5Workspace<'bump>,
    scenario: impl FnOnce(&mut Eu5Workspace<'bump>) -> T,
) -> T {
    eprintln!("{save_name}: {scenario_name}");
    ws.set_timeline_date(ws.timeline_summary().end);
    ws.clear_selection();
    ws.set_map_mode(MapMode::Political);
    scenario(ws)
}

fn workspace_snapshot(ws: &Eu5Workspace) -> serde_json::Value {
    let projection = eu5app::map_projection::extract(ws.gamestate()).unwrap();
    let timeline = ws.timeline_summary();
    serde_json::json!({
        "timeline": {
            "available": timeline.available,
            "change_dates": timeline.change_dates.len(),
        },
        "selection_cases": {
            "owned_location": find_owned_location(ws).is_some(),
            "owned_market_anchor": find_owned_market_anchor(ws).is_some(),
            "location_without_market": find_location_without_market(ws).is_some(),
        },
        "projection": utils::hash_projection(&projection),
    })
}

/// The primary color that the map paints at each location in the map texture.
fn painted_colors(ws: &Eu5Workspace) -> BTreeMap<LocationIdx, [u8; 3]> {
    let colors = ws.location_arrays().buffers().primary_colors();
    ws.gamestate()
        .locations
        .iter()
        .filter_map(|entry| {
            let slot = ws.center_at(entry.idx())?;
            let (r, g, b) = colors[usize::from(slot.value())].rgb();
            Some((entry.idx(), [r, g, b]))
        })
        .collect()
}

/// A swatch has the color that the map paints. The land of a country has the color
/// of the country's swatch, which is the color of the save unless the country is a
/// subject, and a location with full market access has the color of its market's
/// swatch. Returns what the save covers: swatches with a subject's
/// blend, and markets checked.
fn swatches_match_the_map(ws: &mut Eu5Workspace, localization: &Localization) -> serde_json::Value {
    let painted = painted_colors(ws);
    let presenter = ws.presenter(localization);
    let subjects: BTreeSet<_> = ws
        .gamestate()
        .diplomacy_manager
        .dependencies()
        .map(|dependency| dependency.second)
        .collect();
    let mut owners = BTreeSet::new();
    let mut blended_countries = 0;
    for entry in ws.gamestate().locations.iter() {
        let Some(owner) = entry.location().owner.real_id() else {
            continue;
        };
        let Some(&color) = painted.get(&entry.idx()) else {
            continue;
        };
        let terrain = ws.location_terrain(entry.idx());
        if terrain.is_water() || !terrain.is_passable() || !owners.insert(owner.country_id()) {
            continue;
        }
        let HoverDisplayData::Country { country, .. } = presenter.hover_data(entry.idx()) else {
            panic!("owned land names its owner");
        };
        assert_eq!(country.color_hex.0, color, "{} swatch", country.tag);
        let countries = &ws.gamestate().countries;
        let saved = countries
            .get(owner)
            .and_then(|idx| countries.index(idx).data());
        if saved.is_some_and(|data| data.color.0 != country.color_hex.0) {
            assert!(
                subjects.contains(&owner.country_id()),
                "{} has its save color unless it is a subject",
                country.tag
            );
            blended_countries += 1;
        }
    }

    ws.set_map_mode(MapMode::Markets);
    let painted = painted_colors(ws);
    let swatches: BTreeMap<u32, [u8; 3]> = ws
        .presenter(localization)
        .calculate_market_insight()
        .markets
        .iter()
        .map(|row| (row.market.market.key.value(), row.market.color_hex.0))
        .collect();
    let mut checked_markets = BTreeSet::new();
    for entry in ws.gamestate().locations.iter() {
        let location = entry.location();
        let (Some(market), Some(&color)) = (location.market, painted.get(&entry.idx())) else {
            continue;
        };
        if location.market_access < 1.0 {
            continue;
        }
        let swatch = swatches[&market.value()];
        assert_eq!(swatch, color, "market {} swatch", market.value());
        checked_markets.insert(market.value());
    }

    serde_json::json!({
        "blended_countries": blended_countries,
        "checked_markets": checked_markets.len(),
    })
}

/// A market's people are the people of every location whose market it is, owned or
/// not: the count of the profile header. Its unowned people are those of the
/// locations without an owner. The market insight has a row for each market, and its
/// scope counts the people of the rows in scope. Returns the counts of markets, so the
/// snapshot shows what the fixture covers.
fn market_people_add_up(ws: &mut Eu5Workspace, localization: &Localization) -> serde_json::Value {
    let gamestate = ws.gamestate();
    let mut in_market_land = BTreeMap::<u32, (f64, f64)>::new();
    for entry in gamestate.locations.iter() {
        let location = entry.location();
        let Some(market) = location.market else {
            continue;
        };
        let people = gamestate.location_population(location);
        let (all, unowned) = in_market_land.entry(market.value()).or_default();
        *all += people;
        if location.owner.is_dummy() {
            *unowned += people;
        }
    }

    let insight = ws.presenter(localization).calculate_market_insight();
    let rows = insight.people;
    let ids: BTreeSet<u32> = rows
        .iter()
        .map(|row| row.market.market.key.value())
        .collect();
    assert_eq!(ids.len(), rows.len(), "a market has one row");
    assert!(rows.iter().all(|row| row.in_scope));
    assert_eq!(insight.scope.market_count as usize, rows.len());
    for row in &rows {
        let id = row.market.market.key.value();
        let (all, unowned) = in_market_land.remove(&id).unwrap_or_default();
        assert_eq!(row.people.by_type.total(), row.people.total);
        assert_eq!(f64::from(row.people.total), all, "market {id}");
        assert_eq!(f64::from(row.people.unowned), unowned, "market {id}");
    }
    assert!(in_market_land.is_empty(), "markets without a row");
    let people: u64 = rows.iter().map(|row| u64::from(row.people.total)).sum();
    assert_eq!(u64::from(insight.scope.population), people);

    // A profile takes time, so a sample of the markets is enough.
    let presenter = ws.presenter(localization);
    for row in rows.iter().step_by(10) {
        let profile = presenter
            .market_profile(MarketId::new(row.market.market.key.value()))
            .expect("a market with a row has a profile");
        assert_eq!(profile.people, row.people);
        assert_eq!(
            profile.people.total,
            profile.header.headline.total_population
        );
        assert_eq!(profile.ranks, row.ranks);
        assert_eq!(profile.cohort as usize, rows.len());

        // A rank counts the markets above, and a tie the markets with the same value.
        let check = |rank: eu5app::entity_profile::Rank,
                     value: &dyn Fn(&MarketPeopleRow) -> f64| {
            let own = value(row);
            let above = rows.iter().filter(|r| value(r) > own).count();
            let tied = rows.iter().filter(|r| value(r) == own).count();
            assert_eq!(rank.rank as usize, above + 1);
            assert_eq!(rank.tied as usize, tied);
            rank.tied
        };
        check(row.ranks.people, &|r| f64::from(r.people.total));
        check(row.ranks.market_value, &|r| r.market_value);
        check(row.ranks.value_per_million, &|r| r.value_per_million);
        for t in 0..8 {
            check(row.ranks.type_shares[t], &|r| r.people.shares()[t]);
        }
    }

    // A country's land scopes the markets centered in it.
    let selected = find_owned_location(ws).map(|location| {
        ws.change_selection(SelectionOp::Replace, countries_at(ws, location));
        let insight = ws.presenter(localization).calculate_market_insight();
        assert_eq!(insight.people.len(), rows.len());
        let in_scope: Vec<_> = insight.people.iter().filter(|row| row.in_scope).collect();
        assert_eq!(insight.scope.market_count as usize, in_scope.len());
        let population: u32 = in_scope.iter().map(|row| row.people.total).sum();
        assert_eq!(insight.scope.population, population);
        ws.clear_selection();
        in_scope.len()
    });

    serde_json::json!({
        "markets": rows.len(),
        "markets_with_unowned": rows.iter().filter(|row| row.people.unowned > 0).count(),
        "markets_of_a_country": selected,
        // Every row, so the largest tie is not missed between samples.
        "largest_share_tie": rows
            .iter()
            .flat_map(|row| row.ranks.type_shares)
            .map(|rank| rank.tied)
            .max(),
    })
}

/// The goods that each country records it made add up, source by source, to
/// what the markets record; profiles rank as the tables do; and a selection
/// scopes the markets.
fn production_matches_the_markets(
    ws: &mut Eu5Workspace,
    localization: &Localization,
) -> serde_json::Value {
    let insight = ws.presenter(localization).calculate_production_insight();
    let patch = &ws.gamestate().metadata.version;
    assert_eq!(
        insight.goods.records.recorded,
        (patch.major, patch.minor) >= (1, 3),
        "patches from 1.3 record production by country and by source"
    );
    if !insight.goods.records.recorded {
        // A good's page, reachable from the market's goods, says so too
        let presenter = ws.presenter(localization);
        let market_goods = presenter.calculate_market_insight();
        let goods: Vec<_> = market_goods
            .goods
            .iter()
            .filter_map(|row| presenter.production_good(&row.good.key))
            .collect();
        assert!(!goods.is_empty(), "the markets' goods have pages");
        for good in goods {
            assert!(!presenter.calculate_good_production(good).records.recorded);
        }
        return serde_json::json!({ "recorded": false });
    }
    assert_eq!(insight.scope, ProductionScope::World);
    let world = &insight.goods;
    assert!((world.base_value / world.world_base_value - 1.0).abs() <= 1e-9);
    assert_eq!(world.goods.len() as u32, world.world_good_count);

    // The base production of a market is made by its unemployed peasants at
    // one rate per good, which is why a country's base production is split
    // between owners by their peasants.
    let gamestate = ws.gamestate();
    let mut market_unemployed: BTreeMap<u32, f64> = BTreeMap::new();
    for entry in gamestate.locations.iter() {
        let location = entry.location();
        if let (Some(market), Some(stats)) = (location.market, &location.population.pop_stats) {
            *market_unemployed.entry(market.value()).or_default() += stats.peasants.unemployed;
        }
    }
    let mut clay_rates: Vec<f64> = Vec::new();
    for (market_id, market) in gamestate.market_manager.database.iter_with_id() {
        let unemployed = market_unemployed
            .get(&market_id.value())
            .copied()
            .unwrap_or(0.0);
        let clay = market
            .goods
            .iter()
            .filter(|good| good.good.to_str() == "clay")
            .flat_map(|good| good.production_supplied.iter())
            .find(|(source, _)| source.to_str() == "Base")
            .map_or(0.0, |(_, amount)| *amount);
        if clay > 0.1 && unemployed > 10.0 {
            clay_rates.push(clay / unemployed);
        }
    }
    clay_rates.sort_by(f64::total_cmp);
    let median = clay_rates[clay_rates.len() / 2];
    let within = clay_rates
        .iter()
        .filter(|&&rate| (rate / median - 1.0).abs() <= 0.05)
        .count();
    assert!(
        within * 100 >= clay_rates.len() * 95,
        "base production follows unemployed peasants: {within} of {} markets",
        clay_rates.len()
    );

    // Each good: the markets add up to the world, and the countries' records
    // add up to the markets' records of each source. Land that changed hands
    // last month moves a little between them.
    let presenter = ws.presenter(localization);
    let mut producer_rows = 0;
    let mut country_places: BTreeMap<String, Vec<u32>> = BTreeMap::new();
    let mut market_places: BTreeMap<String, Vec<u32>> = BTreeMap::new();
    for good in &world.goods {
        let key = &good.good.key;
        let data = presenter.calculate_good_production(
            presenter
                .production_good(key)
                .expect("a good that was made has producers"),
        );
        assert_eq!(data.selection, None, "nothing is selected");
        let market_units: f64 = data.markets.iter().map(|row| row.units).sum();
        assert!((market_units - data.world_units).abs() <= 1e-6 * data.world_units.max(1.0));
        assert!((good.units - data.world_units).abs() <= 1e-6 * data.world_units.max(1.0));
        assert!(data.markets.windows(2).all(|p| p[0].units >= p[1].units));
        assert!(
            data.producers
                .windows(2)
                .all(|pair| pair[0].units >= pair[1].units),
            "{key}: producers rank by units"
        );
        let mut made = [0.0; 3];
        for row in &data.producers {
            assert!(row.rgo >= 0.0 && row.buildings >= 0.0 && row.base >= 0.0);
            assert!(
                (row.units - (row.rgo + row.buildings + row.base)).abs()
                    <= 1e-9 * row.units.max(1.0)
            );
            assert!(!row.selected);
            made[0] += row.rgo;
            made[1] += row.buildings;
            made[2] += row.base;
        }
        let recorded = [data.rgo_units, data.building_units, data.base_units];
        for (source, (made, recorded)) in ["RGO", "buildings", "base"]
            .into_iter()
            .zip(made.into_iter().zip(recorded))
        {
            assert!(
                (made - recorded).abs() <= data.world_units * 0.02 + 1.0,
                "{key}: the countries made {made} from {source}, the markets record {recorded}"
            );
        }
        producer_rows += data.producers.len();
        country_places.insert(
            key.clone(),
            data.producers
                .iter()
                .map(|row| row.country.country.key.value())
                .collect(),
        );
        market_places.insert(
            key.clone(),
            data.markets
                .iter()
                .map(|row| row.market.market.key.value())
                .collect(),
        );
    }

    // The countries' shares of the world add up to 100% at either price, and
    // the markets' exactly.
    let base_value: f64 = insight.countries.iter().map(|row| row.base_value).sum();
    let market_value: f64 = insight.countries.iter().map(|row| row.market_value).sum();
    assert!((base_value / world.world_base_value - 1.0).abs() <= 0.01);
    assert!((market_value / world.world_market_value - 1.0).abs() <= 0.01);
    let market_base: f64 = insight.markets.iter().map(|row| row.base_value).sum();
    assert!((market_base / world.world_base_value - 1.0).abs() <= 1e-9);

    // A country without land makes the goods of the buildings it owns.
    let landed: FnvHashSet<CountryId> = gamestate
        .locations
        .iter()
        .filter_map(|entry| entry.location().owner.real_id())
        .map(|owner| owner.country_id())
        .collect();
    let producers: BTreeSet<u32> = insight
        .countries
        .iter()
        .map(|row| row.country.country.key.value())
        .collect();
    for building in gamestate.building_manager.database.iter() {
        let Some(idx) = gamestate.countries.get(building.owner) else {
            continue;
        };
        let made = gamestate
            .countries
            .index(idx)
            .data()
            .and_then(|country| country.last_month_produced)
            .is_some_and(|goods| goods.iter().any(|(_, units)| *units > 0.0));
        if made && !landed.contains(&building.owner) {
            assert!(producers.contains(&idx.value()), "{building:?} owner");
        }
    }

    // The profiles of the top country and the top market rank them first, and
    // rank them among the makers of each good where the good's tables place
    // them.
    let top = &insight.countries[0];
    let idx = ws
        .country_idx(top.country.country.key.value())
        .expect("a row has a country");
    let profile = presenter.calculate_country_production(idx);
    assert_eq!(profile.rank, 1);
    assert_eq!(profile.producer_count as usize, insight.countries.len());
    assert!((profile.base_value - top.base_value).abs() <= 1e-6 * top.base_value);
    for good in &profile.goods {
        let places = &country_places[&good.good.key];
        let place = places.iter().position(|&key| key == idx.value());
        assert_eq!(Some(good.rank as usize - 1), place, "{}", good.good.key);
        assert_eq!(good.producer_count as usize, places.len());
    }
    let top_market = &insight.markets[0];
    let market = presenter
        .calculate_market_production(MarketId::new(top_market.market.market.key.value()))
        .expect("a row has a market");
    assert_eq!(market.rank, 1);
    assert_eq!(market.producer_count as usize, insight.markets.len());
    for good in &market.goods {
        let places = &market_places[&good.good.key];
        let place = places
            .iter()
            .position(|&key| key == top_market.market.market.key.value());
        assert_eq!(Some(good.rank as usize - 1), place, "{}", good.good.key);
    }

    // A country is its own production: its goods add up to its row, it lists
    // no markets, and the makers of its top good mark it.
    let location = find_owned_location(ws).expect("a recorded save has an owner");
    ws.change_selection(SelectionOp::Replace, countries_at(ws, location));
    let presenter = ws.presenter(localization);
    let scoped = presenter.calculate_production_insight();
    assert_eq!(scoped.scope, ProductionScope::Countries);
    assert!(scoped.markets.is_empty());
    let [country] = scoped.countries.as_slice() else {
        panic!("one country is selected");
    };
    assert!((country.base_value - scoped.goods.base_value).abs() <= 1e-6 * country.base_value);
    let good = &scoped.goods.goods[0];
    let data = presenter.calculate_good_production(
        presenter
            .production_good(&good.good.key)
            .expect("a good that was made has producers"),
    );
    let marked: Vec<_> = data.producers.iter().filter(|row| row.selected).collect();
    assert_eq!(marked.len(), 1);
    assert_eq!(marked[0].country.country.key, country.country.country.key);
    assert!(data.markets.iter().all(|row| !row.selected));
    // The selection's sum is the country's units of the good, as its own
    // goods list them; a country has no one market price.
    let selection = data.selection.expect("the country made the good");
    assert_eq!(selection.scope, ProductionScope::Countries);
    assert!((selection.units - good.units).abs() <= 1e-6 * good.units);
    assert_eq!(selection.market_price, None);

    // A market is what was made in it: its goods add up to its row, it lists
    // no countries, and the makers of its top good mark it.
    let (market_id, _) = find_owned_market_anchor(ws).expect("a recorded save has a market");
    ws.change_selection(SelectionOp::Replace, SelectionSet::Markets(vec![market_id]));
    let presenter = ws.presenter(localization);
    let scoped = presenter.calculate_production_insight();
    assert_eq!(scoped.scope, ProductionScope::Markets);
    assert!(scoped.countries.is_empty());
    let [market] = scoped.markets.as_slice() else {
        panic!("one market is selected");
    };
    assert_eq!(market.market.market.key.value(), market_id.value());
    // Its goods' supply and demand are the market's, as Markets › Goods
    // shows them.
    let market_goods = presenter.calculate_market_insight();
    for row in &scoped.goods.goods {
        let summary = market_goods
            .goods
            .iter()
            .find(|good| good.good.key == row.good.key)
            .expect("a good the market made is one of its goods");
        assert!((summary.supply - row.supply).abs() <= 1e-6 * summary.supply.max(1.0));
        assert!((summary.demand - row.demand).abs() <= 1e-6 * summary.demand.max(1.0));
    }
    assert!((market.base_value - scoped.goods.base_value).abs() <= 1e-6 * market.base_value);
    let profile = presenter
        .calculate_market_production(market_id)
        .expect("the market is in the save");
    assert!((profile.base_value - market.base_value).abs() <= 1e-6 * market.base_value);
    let good = &scoped.goods.goods[0];
    let data = presenter.calculate_good_production(
        presenter
            .production_good(&good.good.key)
            .expect("a good that was made has producers"),
    );
    let marked: Vec<u32> = data
        .markets
        .iter()
        .filter(|row| row.selected)
        .map(|row| row.market.market.key.value())
        .collect();
    assert_eq!(marked, vec![market_id.value()]);
    assert!(data.producers.iter().all(|row| !row.selected));
    // The selection's sum and price are the market's, as its goods list them.
    let selection = data.selection.expect("the market made the good");
    assert_eq!(selection.scope, ProductionScope::Markets);
    assert!((selection.units - good.units).abs() <= 1e-6 * good.units);
    let price = selection.market_price.expect("a market has a price");
    assert!((price * good.units - good.market_value).abs() <= 1e-6 * good.market_value);
    ws.clear_selection();

    serde_json::json!({
        "goods": world.goods.len(),
        "producers": insight.countries.len(),
        "markets": insight.markets.len(),
        "producer_rows": producer_rows,
        "world_base_value": world.world_base_value.round(),
        "world_market_value": world.world_market_value.round(),
    })
}

/// The profile follows the selection: a market selected through the location
/// at its center, a country, and a focused location, in each map mode. Markets
/// have no history, so a market scope stays on a past date.
fn profile_identity_follows_the_selection(ws: &mut Eu5Workspace, localization: &Localization) {
    use eu5app::entity_profile::ActiveProfileIdentity;
    let (market_id, anchor) = find_owned_market_anchor(ws).expect("an owned market center");
    let header = ws
        .presenter(localization)
        .market_profile(market_id)
        .unwrap()
        .header;
    assert_eq!(header.anchor_location_idx, anchor.value());
    let identity = |ws: &Eu5Workspace| ws.presenter(localization).active_profile_identity();

    for mode in [MapMode::Political, MapMode::Markets, MapMode::Population] {
        ws.clear_selection();
        ws.set_map_mode(mode);
        ws.change_selection(SelectionOp::Replace, markets_at(ws, anchor));
        assert!(matches!(
            identity(ws),
            Some(ActiveProfileIdentity::Market { market })
                if market.key.value() == market_id.value()
        ));
        assert!(ws.selection_state().focused_location().is_none());

        ws.clear_selection();
        ws.set_focused_location(anchor);
        assert_eq!(ws.selection_state().focused_location(), Some(anchor));
        assert!(matches!(
            identity(ws),
            Some(ActiveProfileIdentity::Location { location })
                if location.key.value() == anchor.value()
        ));
    }

    ws.clear_selection();
    ws.set_map_mode(MapMode::Political);
    ws.change_selection(SelectionOp::Replace, countries_at(ws, anchor));
    assert!(matches!(
        identity(ws),
        Some(ActiveProfileIdentity::Country { .. })
    ));
    ws.set_focused_location(anchor);
    assert!(matches!(
        identity(ws),
        Some(ActiveProfileIdentity::Location { location })
            if location.key.value() == anchor.value()
    ));

    ws.clear_selection();
    ws.set_map_mode(MapMode::Markets);
    ws.change_selection(SelectionOp::Replace, markets_at(ws, anchor));
    let summary = ws.timeline_summary();
    for date in [summary.start, summary.end] {
        ws.set_timeline_date(date);
        assert_eq!(
            ws.derived_entity_kind(),
            Some(EntityKind::Market),
            "{date:?} keeps the market scope"
        );
    }
}

fn market_selection_without_a_market_stays_empty(ws: &mut Eu5Workspace) {
    let Some(outside_market) = find_location_without_market(ws) else {
        eprintln!("No location outside markets; skip selection outside markets");
        return;
    };
    ws.clear_selection();
    ws.set_map_mode(MapMode::Markets);
    ws.click(SelectionOp::Replace, outside_market);
    assert!(ws.selection_state().is_empty());
}

fn indices_end_with_the_save(ws: &Eu5Workspace) {
    let game = ws.gamestate();
    assert_eq!(ws.location_idx(game.locations.len() as u32), None);

    let countries = game.countries.len() as u32;
    let last_country = game.countries.iter().last().map(|e| e.idx());
    assert_eq!(ws.country_idx(countries), last_country);
    assert_eq!(ws.country_idx(countries + 1), None);
    assert_eq!(ws.country_idx(0), None);
}

/// Check current owners and all map buffers before and after a timeline round trip.
/// Saves without history must keep the map at the save date.
fn timeline_round_trip_restores_the_live_map(ws: &mut Eu5Workspace, save_name: &str) {
    for entry in ws.gamestate().locations.iter() {
        assert_eq!(
            ws.owner_at_timeline_date(entry.idx()),
            entry.location().owner,
            "{save_name}: location {:?} owner at the save date",
            entry.id()
        );
    }

    ws.set_map_mode(MapMode::Political);
    let live = utils::hash_location_arrays(ws.location_arrays());
    let summary = ws.timeline_summary();
    assert!(ws.is_timeline_live());

    ws.set_timeline_date(summary.start);
    let past = utils::hash_location_arrays(ws.location_arrays());
    if summary.available {
        assert!(
            !ws.is_timeline_live(),
            "{save_name}: the start is a past date"
        );
        assert_ne!(
            past, live,
            "{save_name}: borders differ at the campaign start"
        );
    } else {
        assert!(
            ws.is_timeline_live(),
            "{save_name}: no history keeps the map live"
        );
        assert_eq!(past, live);
    }

    ws.set_timeline_date(summary.end);
    assert!(ws.is_timeline_live());
    assert_eq!(
        utils::hash_location_arrays(ws.location_arrays()),
        live,
        "{save_name}: the save date restores the live map"
    );

    // A map mode without history must show the save date.
    ws.set_timeline_date(summary.start);
    ws.set_map_mode(MapMode::Population);
    assert!(ws.is_timeline_live());
    assert_eq!(ws.get_map_mode(), MapMode::Population);
}

/// Compare incremental timeline updates with a full map update at the same date.
/// Each step updates locations with changed owners and the adjacent surrounded terrain.
fn incremental_timeline_steps_match_a_full_repaint(ws: &mut Eu5Workspace, save_name: &str) {
    let summary = ws.timeline_summary();
    if !summary.available {
        return;
    }

    ws.set_map_mode(MapMode::Political);
    ws.set_timeline_date(summary.start);
    assert!(!ws.is_timeline_live());

    // Move forward through the dates with changes, then move back through them.
    let past_dates: Vec<_> = summary
        .change_dates
        .iter()
        .copied()
        .filter(|&date| date < summary.end)
        .collect();
    for &date in past_dates.iter().chain(past_dates.iter().rev()).skip(1) {
        ws.set_timeline_date(date);
        assert!(
            !ws.is_timeline_live(),
            "{save_name}: {date:?} is a past date"
        );
    }
    let incremental = utils::hash_location_arrays(ws.location_arrays());

    ws.set_map_mode(MapMode::Political);
    let full = utils::hash_location_arrays(ws.location_arrays());
    assert_eq!(
        incremental, full,
        "{save_name}: incremental steps drift from a full repaint"
    );
}

/// The selection's target selects the same land again, for each kind of target.
/// The result goes in the snapshot, so a save that stops covering a case shows
/// in the diff.
fn selection_targets_select_the_same_land(
    ws: &mut Eu5Workspace,
    save_name: &str,
) -> serde_json::Value {
    let replace_restores =
        |ws: &mut Eu5Workspace, what: &str| target_selects_the_same_land(ws, save_name, what);

    // The three countries and the three markets with the most land.
    let mut country_land: BTreeMap<u32, usize> = BTreeMap::new();
    let mut market_land: BTreeMap<u32, usize> = BTreeMap::new();
    for entry in ws.gamestate().locations.iter() {
        let info = ws.location_info(entry.idx());
        if let Some(owner) = info.owner {
            *country_land.entry(owner.country_id().value()).or_default() += 1;
        }
        if let Some(market) = info.market {
            *market_land.entry(market.value()).or_default() += 1;
        }
    }
    let largest = |land: BTreeMap<u32, usize>| {
        let mut land: Vec<_> = land.into_iter().collect();
        land.sort_by_key(|&(id, count)| (std::cmp::Reverse(count), id));
        let mut ids: Vec<_> = land.into_iter().take(3).map(|(id, _)| id).collect();
        assert_eq!(ids.len(), 3, "{save_name}: three entities hold land");
        ids.sort_unstable();
        ids
    };
    let owners: Vec<_> = largest(country_land)
        .into_iter()
        .map(CountryId::new)
        .collect();
    let mut countries: Vec<_> = owners
        .iter()
        .map(|&id| ws.gamestate().countries.get(id).unwrap())
        .collect();
    countries.sort_unstable_by_key(|idx| idx.value());
    let markets: Vec<_> = largest(market_land)
        .into_iter()
        .map(MarketId::new)
        .collect();

    let set = SelectionSet::Countries(countries.clone());
    ws.change_selection(SelectionOp::Replace, set.clone());
    let land: FnvHashSet<_> = owners
        .iter()
        .flat_map(|&id| land_on_timeline_date(ws, id))
        .collect();
    assert_eq!(ws.selection_state().selected_locations(), &land);
    let groups = ws.selected_land_groups().groups;
    assert_eq!(groups.len(), owners.len(), "each country is framed alone");
    assert_eq!(
        replace_restores(ws, "countries"),
        SelectionTarget::Set(set.clone())
    );

    // A step through the markets mode does not make the countries a set of locations.
    ws.set_map_mode(MapMode::Markets);
    ws.change_selection(SelectionOp::Add, SelectionSet::Locations(Vec::new()));
    ws.set_map_mode(MapMode::Political);
    assert_eq!(
        replace_restores(ws, "countries after markets"),
        SelectionTarget::Set(set)
    );

    // Part of a country is its locations.
    let one = *land_on_timeline_date(ws, owners[0]).iter().next().unwrap();
    ws.change_selection(SelectionOp::Remove, SelectionSet::Locations(vec![one]));
    let target = replace_restores(ws, "part of a country");
    assert!(matches!(
        target,
        SelectionTarget::Set(SelectionSet::Locations(_))
    ));

    // A market carries by the id of its center location.
    for &market in &markets {
        let center = ws.market_center_id(market).unwrap();
        assert_eq!(ws.market_at_center_id(center), Some(market));
    }
    ws.set_map_mode(MapMode::Markets);
    let set = SelectionSet::Markets(markets);
    ws.change_selection(SelectionOp::Replace, set.clone());
    assert_eq!(replace_restores(ws, "markets"), SelectionTarget::Set(set));
    ws.set_map_mode(MapMode::Political);

    ws.clear_selection();
    ws.select_players();
    // Only some saves have players, so the snapshot shows if this ran.
    let players = ws.selection_state().preset().is_some();
    if players {
        assert_eq!(replace_restores(ws, "players"), SelectionTarget::Players);
    }

    // A step keeps a focus on land that has no owner at the start. A replace
    // with the target, then a focus inside it, gives the same focus again.
    let summary = ws.timeline_summary();
    let mut focus_on_unowned_land = false;
    if summary.available {
        ws.set_timeline_date(summary.start);
        let unowned: FnvHashSet<_> = ws
            .gamestate()
            .locations
            .iter()
            .map(|entry| entry.idx())
            .filter(|&idx| ws.owner_at_timeline_date(idx).is_dummy())
            .collect();
        ws.set_timeline_date(summary.end);
        let candidates: Vec<_> = ws
            .gamestate()
            .locations
            .iter()
            .filter(|entry| unowned.contains(&entry.idx()))
            .filter_map(|entry| {
                let country = ws.gamestate().countries.get(entry.location().owner)?;
                Some((entry.idx(), country))
            })
            .collect();
        // A location in the country's land on the map.
        let found = candidates.into_iter().find(|&(location, country)| {
            ws.change_selection(SelectionOp::Replace, SelectionSet::Countries(vec![country]));
            ws.selection_state().contains(location)
        });
        if let Some((location, _)) = found {
            ws.focus_in_selection(location);
            ws.set_timeline_date(summary.start);
            if ws.selection_state().focused_location() == Some(location) {
                focus_on_unowned_land = true;
                replace_restores(ws, "a focus on unowned land");
                ws.focus_in_selection(location);
                assert_eq!(
                    ws.selection_state().focused_location(),
                    Some(location),
                    "{save_name}: a focus on unowned land comes back"
                );
            }
        }
    }

    // A removal that takes out the last followed country leaves nothing.
    ws.set_timeline_date(summary.end);
    let landless = ws.gamestate().countries.iter().find_map(|entry| {
        entry.data()?;
        let ids = ws.lineage_ids(entry.idx());
        land_of_ids(ws, &ids).0.is_empty().then_some(entry.idx())
    });
    if let Some(landless) = landless {
        let both = vec![landless, countries[0]];
        ws.clear_selection();
        ws.change_selection(SelectionOp::Add, SelectionSet::Countries(vec![landless]));
        ws.change_selection(SelectionOp::Remove, SelectionSet::Countries(both));
        assert!(
            ws.selection_state().is_empty(),
            "{save_name}: removing every selected country leaves nothing"
        );
    }
    serde_json::json!({
        "players": players,
        "focus_on_unowned_land": focus_on_unowned_land,
        "remove_with_a_landless_country": landless.is_some(),
    })
}

/// Players is the land of the countries that people play, without the land
/// of their subjects. In the markets mode, Players stays those countries
/// through a focus and Esc.
fn players_scope(ws: &mut Eu5Workspace) -> serde_json::Value {
    let owner = |ws: &Eu5Workspace, idx: LocationIdx| {
        let id = ws.owner_at_timeline_date(idx).real_id()?;
        ws.gamestate().countries.get(id.country_id())
    };
    ws.clear_selection();
    ws.select_players();
    let played: BTreeSet<_> = ws.players().map(|p| p.country).collect();
    let owners: BTreeSet<_> = ws
        .selection_state()
        .selected_locations()
        .iter()
        .filter_map(|&idx| owner(ws, idx))
        .collect();
    assert_eq!(owners, played, "the scope is the players' land");

    // The save's dependencies, so the snapshot shows that subjects with land
    // were left out.
    let countries = &ws.gamestate().countries;
    let subjects: BTreeSet<_> = ws
        .gamestate()
        .diplomacy_manager
        .dependencies()
        .filter(|dep| {
            countries
                .get(dep.first)
                .is_some_and(|c| played.contains(&c))
        })
        .filter_map(|dep| countries.get(dep.second))
        .filter(|c| !played.contains(c))
        .collect();
    let landed_subjects: BTreeSet<_> = ws
        .gamestate()
        .locations
        .iter()
        .filter_map(|entry| owner(ws, entry.idx()))
        .filter(|c| subjects.contains(c))
        .collect();

    ws.set_map_mode(MapMode::Markets);
    ws.select_players();
    let first = ws.selection_state().selected_locations().iter().next();
    if let Some(&location) = first {
        ws.focus_in_selection(location);
        assert_players_followed(ws, "focus");
        ws.clear_focus_or_selection();
        assert_players_followed(ws, "clear focus");

        // An Alt-click on a market outside the players' land changes nothing.
        let selection = ws.selection_state();
        let market_of = |idx| ws.location_info(idx).market;
        let held: BTreeSet<_> = selection
            .selected_locations()
            .iter()
            .filter_map(|&idx| market_of(idx))
            .collect();
        let outside = ws
            .gamestate()
            .locations
            .iter()
            .filter_map(|entry| market_of(entry.idx()))
            .find(|market| !held.contains(market));
        if let Some(market) = outside {
            ws.change_selection(SelectionOp::Remove, SelectionSet::Markets(vec![market]));
            assert_players_followed(ws, "remove a market outside");
        }
    }
    ws.set_map_mode(MapMode::Political);
    ws.clear_selection();
    serde_json::json!({
        "players": played.len(),
        "landed_subjects": landed_subjects.len(),
    })
}

fn assert_players_followed(ws: &Eu5Workspace, step: &str) {
    let selection = ws.selection_state();
    assert_eq!(selection.preset(), Some(SelectionPreset::Players), "{step}");
    for player in ws.players() {
        let id = ws
            .gamestate()
            .countries
            .index(player.country)
            .id()
            .real_id();
        let followed = id.is_some_and(|id| selection.followed().contains(&id));
        assert!(followed, "{step}: a player is followed");
    }
}

/// A box on filled terrain, as from a Shift-click, covers the country it
/// takes its color from, as a hover does, and adds that country as a whole
/// country. The map finds the area of a box from the grouping table, so this
/// does the same.
fn a_box_on_filled_terrain_adds_its_country(
    ws: &mut Eu5Workspace,
    save_name: &str,
) -> serde_json::Value {
    ws.set_map_mode(MapMode::Political);
    ws.clear_selection();
    let filled = ws
        .gamestate()
        .locations
        .iter()
        .map(|entry| entry.idx())
        .find(|&idx| {
            ws.owner_at_timeline_date(idx).real_id().is_none()
                && ws.location_info(idx).owner.is_some()
        });
    let Some(filled) = filled else {
        return false.into();
    };

    let groups = ws.build_grouping_table();
    let location_ids = ws.location_arrays().buffers().location_ids();
    let (_, hit) = groups
        .iter()
        .find(|&(gpu, _)| location_ids[gpu.value() as usize].value() == filled.value())
        .expect("filled terrain is on the map");
    let area: Vec<_> = groups
        .iter()
        .filter(|&(_, group)| group == hit)
        .map(|(gpu, _)| gpu)
        .collect();
    let area_locations: Vec<_> = area
        .iter()
        .map(|gpu| LocationIdx::new(location_ids[gpu.value() as usize].value()))
        .collect();

    ws.change_selection(SelectionOp::Add, SelectionSet::Locations(area_locations));
    let owner = ws.location_info(filled).owner.unwrap();
    let country = ws.gamestate().countries.get(owner.country_id());
    assert_eq!(
        ws.selection_target(),
        Some(SelectionTarget::Set(SelectionSet::Countries(
            country.into_iter().collect()
        ))),
        "{save_name}: a box on filled terrain adds the country around it"
    );
    let flags = ws.location_arrays().buffers().state_flags();
    assert!(
        area.iter()
            .all(|gpu| !flags[gpu.value() as usize].contains(pdx_map::LocationFlags::DIMMED)),
        "{save_name}: the selection shows all of the area that the box covered"
    );
    true.into()
}

/// The political map on the start date, read off an in-game screenshot of
/// 1337-04-01: a desert or a desert corridor shows the one country around it,
/// and stays grey where several countries, or unowned land, border it.
fn impassable_fill_matches_the_game(ws: &mut Eu5Workspace) {
    ws.set_map_mode(MapMode::Political);
    let start = ws.timeline_summary().start;
    ws.set_timeline_date(start);
    assert_eq!((start.year(), start.month(), start.day()), (1337, 4, 1));

    let game = ws.gamestate();
    let location = |name: &str| {
        let (id, _) = game
            .metadata()
            .compatibility
            .locations_iter()
            .find(|(_, n)| *n == name)
            .unwrap_or_else(|| panic!("{name} is in the save"));
        game.locations.get(id).unwrap()
    };
    let colors = painted_colors(ws);
    let painted = |name: &str| colors[&location(name)];
    let (r, g, b) = pdx_map::GpuColor::IMPASSABLE.rgb();
    let grey = [r, g, b];

    // The Western Desert borders only Mamluk land and corridors.
    assert_eq!(painted("north_western_desert"), painted("cairo"));
    // A corridor between two Fezzan oases.
    assert_eq!(painted("connector_libya3"), painted("murzuk"));
    // Makuria, Daju, and the Mamluks all border Erg Selima.
    assert_eq!(painted("erg_selima"), grey);
    // Fezzan holds the owned side of Rabyanah, and unowned land the rest.
    assert_eq!(painted("rabyanah"), grey);
}

/// Replace with the selection's target and check that the land is the same.
fn target_selects_the_same_land(
    ws: &mut Eu5Workspace,
    save_name: &str,
    what: &str,
) -> SelectionTarget {
    let land = ws.selection_state().selected_locations().clone();
    let target = ws.selection_target().expect("a selection has a target");
    ws.clear_selection();
    match target.clone() {
        SelectionTarget::Players => ws.select_players(),
        SelectionTarget::Set(set) => ws.change_selection(SelectionOp::Replace, set),
    };
    assert_eq!(
        ws.selection_state().selected_locations(),
        &land,
        "{save_name}: {what} selects the same land again"
    );
    target
}

/// The country that owns `location` on the timeline date.
fn countries_at(ws: &Eu5Workspace, location: LocationIdx) -> SelectionSet {
    let owner = ws.owner_at_timeline_date(location);
    SelectionSet::Countries(ws.gamestate().countries.get(owner).into_iter().collect())
}

/// The market of `location`.
fn markets_at(ws: &Eu5Workspace, location: LocationIdx) -> SelectionSet {
    SelectionSet::Markets(ws.location_info(location).market.into_iter().collect())
}

/// The locations a country owns on the timeline date.
fn land_on_timeline_date(ws: &Eu5Workspace, country: CountryId) -> FnvHashSet<LocationIdx> {
    ws.gamestate()
        .locations
        .iter()
        .map(|entry| entry.idx())
        .filter(|&idx| ws.owner_at_timeline_date(idx) == country)
        .collect()
}

/// The country of the active profile.
fn active_country(ws: &Eu5Workspace, localization: &Localization) -> Option<u32> {
    match ws.presenter(localization).active_profile_identity() {
        Some(eu5app::entity_profile::ActiveProfileIdentity::Country { country }) => {
            Some(country.key.value())
        }
        _ => None,
    }
}

/// A selected country keeps its selection through the timeline, and the
/// selected locations are its land on each date. A click on a past date
/// selects the country that held the land on that date.
fn country_selection_follows_the_timeline(
    ws: &mut Eu5Workspace,
    localization: &Localization,
    save_name: &str,
) {
    let profile_country = |ws: &Eu5Workspace| active_country(ws, localization);
    let summary = ws.timeline_summary();
    if !summary.available {
        return;
    }

    // The country whose land changed the most between the start and the save date.
    ws.set_timeline_date(summary.start);
    let start_owners: Vec<CountryId> = ws
        .gamestate()
        .locations
        .iter()
        .map(|entry| ws.owner_at_timeline_date(entry.idx()))
        .collect();
    ws.set_timeline_date(summary.end);
    let mut moved: BTreeMap<u32, usize> = BTreeMap::new();
    for (entry, &start) in ws.gamestate().locations.iter().zip(&start_owners) {
        let owner = entry.location().owner;
        if owner != start && !owner.is_dummy() {
            *moved.entry(owner.value()).or_default() += 1;
        }
    }
    let Some((&country, _)) = moved.iter().max_by_key(|(_, count)| **count) else {
        return;
    };
    let country = CountryId::new(country);
    let country_idx = ws.gamestate().countries.get(country).unwrap();

    ws.change_selection(
        SelectionOp::Replace,
        SelectionSet::Countries(vec![country_idx]),
    );
    let live = ws.selection_state().selected_locations().clone();
    assert_eq!(live, land_on_timeline_date(ws, country));
    assert_eq!(profile_country(ws), Some(country_idx.value()));

    let past_dates: Vec<_> = summary
        .change_dates
        .iter()
        .copied()
        .filter(|&date| date < summary.end)
        .collect();
    let checked = past_dates.len().div_ceil(40).max(1);
    for (i, &date) in past_dates.iter().rev().enumerate() {
        ws.set_timeline_date(date);
        assert!(
            !ws.selection_state().is_empty(),
            "{save_name}: {date:?} keeps the selection"
        );
        if i % checked == 0 {
            assert_eq!(
                ws.selection_state().selected_locations(),
                &land_on_timeline_date(ws, country),
                "{save_name}: {date:?} selects the land of the country"
            );
            assert_eq!(
                profile_country(ws),
                Some(country_idx.value()),
                "{save_name}: {date:?} keeps the country profile"
            );
        }
    }

    ws.set_timeline_date(summary.end);
    assert_eq!(
        ws.selection_state().selected_locations(),
        &live,
        "{save_name}: the save date restores the selection"
    );

    // A location that changed hands selects its owner at the start.
    ws.set_timeline_date(summary.start);
    let Some(clicked) = ws.gamestate().locations.iter().find_map(|entry| {
        let start = ws.owner_at_timeline_date(entry.idx());
        let terrain = ws.location_terrain(entry.idx());
        (start != entry.location().owner && !start.is_dummy() && terrain.is_passable())
            .then_some(entry.idx())
    }) else {
        return;
    };
    let start_owner = ws.owner_at_timeline_date(clicked);
    ws.clear_selection();
    ws.click(SelectionOp::Replace, clicked);
    assert_eq!(
        ws.selection_state().selected_locations(),
        &land_on_timeline_date(ws, start_owner),
        "{save_name}: a click selects the owner on the timeline date"
    );
}

/// The land of each id on the timeline date, and how many of the ids hold land.
fn land_of_ids(ws: &Eu5Workspace, ids: &[CountryId]) -> (FnvHashSet<LocationIdx>, usize) {
    let mut land = FnvHashSet::default();
    let mut holders = 0;
    for &id in ids {
        let held = land_on_timeline_date(ws, id);
        holders += usize::from(!held.is_empty());
        land.extend(held);
    }
    (land, holders)
}

/// A country that dies and returns has a new id, and its ids are one country on each
/// date. A dead id that did not return reads as dead. The result goes in the snapshot,
/// so a save that stops covering a case shows in the diff.
fn returning_countries_stay_one_country(
    ws: &mut Eu5Workspace,
    localization: &Localization,
    save_name: &str,
) -> serde_json::Value {
    let summary = ws.timeline_summary();
    if !summary.available {
        return serde_json::Value::Null;
    }
    let reads_as_dead = |ws: &Eu5Workspace, location: LocationIdx| {
        matches!(
            ws.presenter(localization).hover_data(location),
            HoverDisplayData::HistoricalCountry { dead: true, .. }
        )
    };

    let past_dates: Vec<_> = summary
        .change_dates
        .iter()
        .copied()
        .filter(|&date| date < summary.end)
        .collect();
    let every = past_dates.len().div_ceil(40).max(1);
    let dates: Vec<_> = past_dates
        .into_iter()
        .step_by(every)
        .chain([summary.end])
        .collect();

    let returning: Vec<_> = ws
        .gamestate()
        .countries
        .iter()
        .filter(|entry| entry.data().is_some())
        .map(|entry| {
            (
                entry.idx(),
                entry.tag().as_str().to_owned(),
                ws.lineage_ids(entry.idx()),
            )
        })
        .filter(|(_, _, ids)| ids.len() > 1)
        .collect();

    let (mut one_id_dates, mut two_id_dates) = (0, 0);
    for (country, _, ids) in &returning {
        let country = *country;
        let mut one_id_date = None;
        let mut no_land_date = None;
        for &date in &dates {
            ws.set_timeline_date(date);
            ws.clear_selection();
            let (land, holders) = land_of_ids(ws, ids);
            ws.change_selection(SelectionOp::Replace, SelectionSet::Countries(vec![country]));
            assert_eq!(
                ws.selection_state().selected_locations(),
                &land,
                "{save_name}: {date:?} selects the land of each id"
            );
            // With no land, there is nothing to select. Two ids with land count as two
            // countries, so these dates have no profile.
            if holders == 1 {
                assert_eq!(
                    active_country(ws, localization),
                    Some(country.value()),
                    "{save_name}: {date:?} keeps the country profile"
                );
            }
            if let Some(&location) = land.iter().next() {
                assert!(
                    !reads_as_dead(ws, location),
                    "{save_name}: {date:?} a returning country lives"
                );
                // A click selects the land of one id, which is not the whole country
                // when another id also holds land.
                ws.clear_selection();
                ws.click(SelectionOp::Replace, location);
                target_selects_the_same_land(ws, save_name, &format!("{date:?} one id"));
            }
            ws.change_selection(SelectionOp::Remove, SelectionSet::Countries(vec![country]));
            assert!(
                ws.selection_state().is_empty(),
                "{save_name}: {date:?} a removal takes the land of each id"
            );
            ws.change_selection(SelectionOp::Add, SelectionSet::Countries(vec![country]));
            assert_eq!(
                ws.selection_state().selected_locations(),
                &land,
                "{save_name}: {date:?} an addition takes the land of each id"
            );
            match holders {
                0 => {
                    no_land_date.get_or_insert(date);
                }
                1 => {
                    one_id_dates += 1;
                    one_id_date.get_or_insert(date);
                }
                _ => two_id_dates += 1,
            }
        }

        let Some(start) = one_id_date else {
            continue;
        };
        ws.set_timeline_date(start);
        ws.clear_selection();
        ws.change_selection(SelectionOp::Replace, SelectionSet::Countries(vec![country]));
        for &date in dates.iter().chain(dates.iter().rev()) {
            ws.set_timeline_date(date);
            let (land, holders) = land_of_ids(ws, ids);
            assert_eq!(
                ws.selection_state().selected_locations(),
                &land,
                "{save_name}: a step to {date:?} keeps the land when it changes id"
            );
            // A selection follows the country on dates when it has no land.
            if holders < 2 {
                assert_eq!(
                    active_country(ws, localization),
                    Some(country.value()),
                    "{save_name}: a step to {date:?} keeps the country profile"
                );
            }
        }

        ws.set_timeline_date(start);
        ws.change_selection(SelectionOp::Remove, SelectionSet::Countries(vec![country]));
        assert!(
            ws.selection_state().is_empty(),
            "{save_name}: no id of the country stays selected without its land"
        );

        // A removal on a date with no land holds when the land comes back. Another
        // country keeps the selection from being empty.
        let Some(no_land) = no_land_date else {
            continue;
        };
        ws.clear_selection();
        ws.change_selection(SelectionOp::Replace, SelectionSet::Countries(vec![country]));
        ws.set_timeline_date(no_land);
        let other = ws.gamestate().locations.iter().find_map(|entry| {
            let owner = ws.owner_at_timeline_date(entry.idx());
            ws.gamestate().countries.get(owner)
        });
        let Some(other) = other else {
            continue;
        };
        ws.change_selection(SelectionOp::Add, SelectionSet::Countries(vec![other]));
        ws.change_selection(SelectionOp::Remove, SelectionSet::Countries(vec![country]));
        ws.set_timeline_date(start);
        let (land, _) = land_of_ids(ws, ids);
        assert!(
            ws.selection_state().selected_locations().is_disjoint(&land),
            "{save_name}: a removed country does not come back with its land"
        );
    }

    ws.set_timeline_date(summary.start);
    let dead_id = ws
        .gamestate()
        .locations
        .iter()
        .map(|entry| entry.idx())
        .find(|&idx| {
            let owner = ws.owner_at_timeline_date(idx);
            !owner.is_dummy()
                && ws.gamestate().countries.get(owner).is_none()
                && !returning.iter().any(|(_, _, ids)| ids.contains(&owner))
        });
    if let Some(location) = dead_id {
        assert!(
            reads_as_dead(ws, location),
            "{save_name}: a dead id that did not return reads as dead"
        );
    }

    let countries: Vec<_> = returning
        .iter()
        .map(|(_, tag, ids)| {
            let mut ids: Vec<u32> = ids.iter().map(|id| id.value()).collect();
            ids.sort_unstable();
            serde_json::json!({ "tag": tag, "ids": ids })
        })
        .collect();
    serde_json::json!({
        "countries": countries,
        "one_id_dates": one_id_dates,
        "two_id_dates": two_id_dates,
        "dead_id_checked": dead_id.is_some(),
    })
}

/// The table of foreign owners by building type holds the type that foreign
/// countries own the most levels of, although that type is often not in the
/// top types by all levels.
fn foreign_owner_cells_hold_the_most_foreign_building(
    ws: &mut Eu5Workspace,
    localization: &Localization,
) -> Option<String> {
    let insight = ws
        .presenter(localization)
        .calculate_building_levels_insight();
    let most_foreign = insight
        .types
        .iter()
        .filter(|t| t.foreign_levels > 0.0)
        .max_by(|a, b| a.foreign_levels.total_cmp(&b.foreign_levels))?;
    assert!(
        insight
            .foreign_owner_cells
            .iter()
            .any(|cell| cell.building.key == most_foreign.building.key),
        "no foreign owner cell for {}",
        most_foreign.building.key
    );
    Some(format!(
        "{} {:.0}",
        most_foreign.building.key, most_foreign.foreign_levels
    ))
}

/// Each name with the map color ids of its land, which follow one another in the order of the names.
fn lands(names: &MapNames) -> impl Iterator<Item = (&MapName, &[ColorIdx])> {
    let mut rest = names.locations();
    names.names().iter().map(move |name| {
        let (land, after) = rest.split_at(name.location_count as usize);
        rest = after;
        (name, land)
    })
}

/// A name on the map and the hover of its land say one thing, on the save date and on the
/// first date of the timeline. A name stands on the land that shows it only: one body of a realm's
/// land, or of the land that has a religion or market. A selection names only its countries.
fn map_names_are_those_of_the_date(
    ws: &mut Eu5Workspace,
    localization: &Localization,
) -> serde_json::Value {
    let by_color: BTreeMap<ColorIdx, LocationIdx> = ws
        .gamestate()
        .locations
        .iter()
        .filter_map(|entry| Some((ws.center_at(entry.idx())?, entry.idx())))
        .collect();
    // Terrain that no one owns, in the color of the realm around it
    let filled: Vec<LocationIdx> = by_color
        .values()
        .copied()
        .filter(|&idx| {
            ws.owner_at_timeline_date(idx).real_id().is_none()
                && ws.location_info(idx).owner.is_some()
        })
        .collect();
    let summary = ws.timeline_summary();
    let mut dates = vec![summary.end];
    if summary.available {
        dates.push(summary.start);
    }
    for date in dates {
        ws.set_timeline_date(date);
        let presenter = ws.presenter(localization);
        let names = presenter.map_names();
        assert!(!names.names().is_empty(), "no names on {date:?}");
        let hover = |id: &ColorIdx| match presenter.hover_data(by_color[id]) {
            HoverDisplayData::HistoricalCountry { name, .. } => Some(name),
            HoverDisplayData::Country { country, .. } => Some(country.country.name),
            _ => None,
        };
        for (name, land) in lands(&names) {
            // Also the terrain that the map paints in the realm's color
            let foreign = land
                .iter()
                .filter(|id| hover(id).as_deref() != Some(name.text.as_str()))
                .count();
            assert_eq!(foreign, 0, "{} on {date:?}", name.text);
        }
        if date == summary.end {
            let named = lands(&names)
                .flat_map(|(_, land)| land)
                .filter(|id| filled.contains(&by_color[id]))
                .count();
            assert!(filled.is_empty() || named > 0, "no filled terrain is named");
        }
    }
    ws.set_timeline_date(summary.end);

    let first_names = |ws: &Eu5Workspace, count: usize| -> Vec<String> {
        let names = ws.presenter(localization).map_names();
        let first = names.names().iter().take(count);
        first.map(|name| name.text.clone()).collect()
    };
    let political = first_names(ws, 5);

    ws.set_map_mode(MapMode::Religion);
    let religions = first_names(ws, 3);
    // Terrain that the map paints in the color of the religion around it is named with it.
    let names = ws.presenter(localization).map_names();
    let unreligious = |id: &&ColorIdx| {
        let location = ws.gamestate().locations.index(by_color[*id]).location();
        location.religion.is_none()
    };
    assert!(
        names.locations().iter().any(|id| unreligious(&id)),
        "no filled terrain is named with its religion"
    );

    ws.set_map_mode(MapMode::Markets);
    let markets = first_names(ws, 3);
    let names = ws.presenter(localization).map_names();
    let on_water = |id: &ColorIdx| ws.location_terrain(by_color[id]).is_water();
    assert!(
        !names.locations().iter().any(on_water),
        "a market is named on water"
    );
    ws.set_map_mode(MapMode::Political);

    let location = find_owned_location(ws).expect("an owned location");
    let HoverDisplayData::Country { country, .. } = ws.presenter(localization).hover_data(location)
    else {
        panic!("no country at {location:?}");
    };
    let all = ws.presenter(localization).map_names();
    ws.change_selection(SelectionOp::Replace, countries_at(ws, location));
    assert!(ws.presenter(localization).unselected_map_names() == all);
    let names = ws.presenter(localization).map_names();
    let names = names.names();
    assert_eq!(names.len(), 1, "a selected country names only itself");
    assert_eq!(names[0].text, country.country.name);

    // A selection of part of a realm names it over that part only.
    ws.change_selection(
        SelectionOp::Replace,
        SelectionSet::Locations(vec![location]),
    );
    let names = ws.presenter(localization).map_names();
    let only: Vec<_> = lands(&names).collect();
    assert_eq!(only.len(), 1);
    assert_eq!(only[0].0.text, country.country.name);
    assert_eq!(only[0].1, [ws.center_at(location).unwrap()]);

    // A selected country is named over the same land as without a selection,
    // the terrain that the map paints in its color too.
    if let Some(&filled) = filled.first() {
        ws.clear_selection();
        let HoverDisplayData::Country { country, .. } =
            ws.presenter(localization).hover_data(filled)
        else {
            panic!("no country at {filled:?}");
        };
        let land_of = |ws: &mut Eu5Workspace| {
            let names = ws.presenter(localization).map_names();
            let land = lands(&names).find(|(name, _)| name.text == country.country.name);
            land.map(|(_, land)| land.to_vec())
        };
        let whole = land_of(ws);
        assert!(whole.is_some(), "{} has a name", country.country.name);
        let owner = ws.location_info(filled).owner.unwrap();
        let selected = ws.gamestate().countries.get(owner.country_id());
        ws.change_selection(
            SelectionOp::Replace,
            SelectionSet::Countries(selected.into_iter().collect()),
        );
        assert_eq!(land_of(ws), whole, "{} selected", country.country.name);
    }
    ws.clear_selection();

    // The players preset names the players only.
    ws.select_players();
    if !ws.selection_state().is_empty() {
        let players = ws.players().count();
        let names = ws.presenter(localization).map_names();
        assert!(
            (1..=players).contains(&names.names().len()),
            "{} names for {players} players",
            names.names().len()
        );
    }
    ws.clear_selection();

    serde_json::json!({ "political": political, "religion": religions, "markets": markets })
}

/// The search list has the live countries. Only the hover of a past date has the dead
/// countries, and the names that they had before a rename.
fn no_name_shows_a_token(ws: &mut Eu5Workspace, localization: &Localization) {
    let mut names: Vec<String> = ws
        .presenter(localization)
        .country_search_entries()
        .countries
        .into_iter()
        .map(|entry| entry.country.name)
        .collect();

    let live_names = names.len();
    let summary = ws.timeline_summary();
    let stride = (summary.change_dates.len() / 32).max(1);
    for &date in summary.change_dates.iter().step_by(stride) {
        ws.set_timeline_date(date);
        if ws.is_timeline_live() {
            continue;
        }
        let presenter = ws.presenter(localization);
        let map_names = presenter.map_names();
        names.extend(map_names.names().iter().map(|name| name.text.clone()));
        names.extend(ws.gamestate().locations.iter().filter_map(|entry| {
            match presenter.hover_data(entry.idx()) {
                HoverDisplayData::HistoricalCountry { name, .. } => Some(name),
                _ => None,
            }
        }));
    }
    ws.set_timeline_date(summary.end);
    assert!(
        !summary.available || names.len() > live_names,
        "the hover of a past date reads no names"
    );

    names.retain(|name| name.is_empty() || name.contains(['$', '[', '_']));
    names.sort();
    names.dedup();
    assert!(names.is_empty(), "names with a raw key or token: {names:?}");
}

/// The middle ratio of each history's last sample to the country's population now.
/// The save writes a sample each year and a country can gain land after it, so one
/// country can differ, but the middle cannot. A history in thousands gives 0.001.
fn middle_history_ratio(
    save_year: i16,
    rows: impl Iterator<Item = (f64, PopulationHistory)>,
) -> Option<f64> {
    let mut ratios: Vec<f64> = rows
        .filter_map(|(now, history)| {
            let last = history.people.last().copied()?;
            assert!(history.last_year <= save_year, "a sample after the save");
            (now >= 100_000.0 && last > 0.0).then_some(last / now)
        })
        .collect();
    ratios.sort_by(f64::total_cmp);
    ratios.get(ratios.len() / 2).copied()
}

fn population_history_is_in_people(ws: &mut Eu5Workspace, localization: &Localization) {
    let save_year = ws.gamestate().metadata().date.year();
    let countries: Vec<_> = ws
        .gamestate()
        .countries
        .iter()
        .filter_map(|entry| entry.data().map(|_| entry.idx()))
        // A sample of the countries keeps the scenario fast.
        .step_by(10)
        .collect();
    let presenter = ws.presenter(localization);
    let mut profiles: Vec<_> = countries
        .into_iter()
        .filter_map(|idx| Some((idx, presenter.country_profile(idx)?.overview)))
        .collect();
    let in_profiles = middle_history_ratio(
        save_year,
        profiles.iter().map(|(_, overview)| {
            let now = f64::from(overview.total_population);
            (now, overview.historical_population.clone())
        }),
    );

    let growth = presenter.calculate_population_growth_insight();
    let in_world = middle_history_ratio(
        save_year,
        growth
            .countries
            .into_iter()
            .map(|c| (f64::from(c.total_population), c.historical_population)),
    );

    // A selection of whole countries keeps their history.
    profiles.sort_by_key(|(_, overview)| std::cmp::Reverse(overview.total_population));
    let largest = profiles.iter().take(9).map(|(idx, _)| *idx).collect();
    ws.change_selection(SelectionOp::Replace, SelectionSet::Countries(largest));
    let selected = ws
        .presenter(localization)
        .calculate_population_growth_insight();
    let in_selection = middle_history_ratio(
        save_year,
        selected
            .countries
            .into_iter()
            .map(|c| (f64::from(c.total_population), c.historical_population)),
    );

    for (scope, ratio) in [
        ("profiles", in_profiles),
        ("world", in_world),
        ("selection", in_selection),
    ] {
        let ratio = ratio.unwrap_or_else(|| panic!("{scope}: no population history"));
        assert!(
            (0.8..1.25).contains(&ratio),
            "{scope}: middle ratio {ratio}"
        );
    }
}

#[test]
fn metadata_read_matches_the_full_file() {
    if !utils::has_private_assets() {
        return;
    }
    let check = |save_name: &str| {
        let resolver = utils::tokens();
        let mut file = utils::request_file(save_name);
        let full = Eu5File::from_file(file.try_clone().unwrap())
            .unwrap_or_else(|e| panic!("{save_name}: {e}"));
        let expected = Eu5SaveLoader::open(full, resolver)
            .unwrap_or_else(|e| panic!("{save_name}: {e}"))
            .meta();

        // The clone shares the position of the file, which the full read moved.
        std::io::Seek::rewind(&mut file).unwrap();
        let mut data = Vec::new();
        std::io::Read::read_to_end(&mut file, &mut data).unwrap();

        let actual = eu5app::read_metadata_at(data.as_slice(), data.len() as u64, resolver)
            .unwrap_or_else(|e| panic!("{save_name}: {e}"));
        assert_eq!(
            actual.playthrough_id, expected.playthrough_id,
            "{save_name}"
        );
        assert_eq!(
            actual.playthrough_name, expected.playthrough_name,
            "{save_name}"
        );
        assert_eq!(actual.date, expected.date, "{save_name}");
        assert_eq!(actual.version, expected.version, "{save_name}");
    };
    insta::glob!("saves.d/*.save", |path| {
        check(path.file_stem().and_then(|s| s.to_str()).unwrap());
    });
    check("debug-1.4.eu5");
}

/// Insight rows with the same value come in the order of their keys, not in
/// the iteration order of the hash map that aggregated them, which changes
/// with the hasher and between native and wasm builds.
fn insight_ties_follow_keys(ws: &mut Eu5Workspace, localization: &Localization, save_name: &str) {
    fn assert_ties_ordered<T, K: Ord + std::fmt::Debug>(
        rows: &[T],
        value: impl Fn(&T) -> f64,
        key: impl Fn(&T) -> K,
        what: &str,
    ) {
        for pair in rows.windows(2) {
            let (a, b) = (&pair[0], &pair[1]);
            if value(a) == value(b) {
                assert!(
                    key(a) < key(b),
                    "{what}: {:?} comes before {:?} at {}",
                    key(a),
                    key(b),
                    value(a)
                );
            }
        }
    }

    let presenter = ws.presenter(localization);
    let buildings = presenter.calculate_building_levels_insight();
    assert_ties_ordered(
        &buildings.foreign_owner_cells,
        |cell| cell.levels,
        |cell| (cell.building.key.clone(), cell.owner.country.key.value()),
        &format!("{save_name}: foreign owner cells"),
    );
    assert_ties_ordered(
        &buildings.foreign_location_rows,
        |row| row.foreign_levels,
        |row| {
            (
                row.location.key.value(),
                row.building.key.clone(),
                row.foreign_owner.country.key.value(),
            )
        },
        &format!("{save_name}: foreign location rows"),
    );

    let rgo = presenter.calculate_rgo_insight();
    assert_ties_ordered(
        &rgo.materials,
        |material| material.total_rgo_level,
        |material| material.raw_material.key.clone(),
        &format!("{save_name}: raw materials"),
    );
}
