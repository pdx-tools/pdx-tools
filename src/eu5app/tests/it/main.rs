mod analysis;
mod utils;
mod values;

use std::collections::{BTreeMap, BTreeSet};

use eu5app::ColorIdx;
use eu5app::game_data::Localization;
use eu5app::hover::presentation::DisplayData as HoverDisplayData;
use eu5app::map_names::{MapName, MapNames};
use eu5app::tables::{NONE, ScopeKind, UNKNOWN};
use eu5app::view::{Paint, View};
use eu5app::{
    Eu5SaveLoader, Eu5Workspace, FilterPart, FilterSubject, LastingCountry, MapDirty, MapMode,
    SelectionOp, UiCountryId,
};
use eu5save::hash::FxHashSet;
use eu5save::models::{CountryId, LocationIdx, MarketId, RealCountryId};
use eu5save::{Eu5Date, Eu5File};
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
        .iter()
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
        snapshot["filters"] = run_workspace_scenario(save_name, "filters", ws, |ws| {
            a_filter_keeps_what_was_asked_for(ws, &localization, save_name)
        });
        snapshot["box_on_filled_terrain"] =
            run_workspace_scenario(save_name, "box on filled terrain", ws, |ws| {
                a_box_on_filled_terrain_adds_its_country(ws, save_name)
            });
        snapshot["players_scope"] =
            run_workspace_scenario(save_name, "players scope", ws, players_scope);
        snapshot["swatches"] =
            run_workspace_scenario(save_name, "swatches match the map", ws, |ws| {
                swatches_match_the_map(ws, &localization)
            });
        snapshot["map_names"] = run_workspace_scenario(save_name, "map names", ws, |ws| {
            map_names_are_those_of_the_date(ws, &localization)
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
        run_workspace_scenario(save_name, "steps and views", ws, |ws| {
            a_step_is_what_its_view_paints(ws, save_name)
        });
        run_workspace_scenario(save_name, "selection follows the timeline", ws, |ws| {
            country_selection_follows_the_timeline(ws, &localization, save_name)
        });
        run_workspace_scenario(save_name, "one record of owners", ws, |ws| {
            the_map_and_the_pages_agree_on_past_owners(ws, &localization, save_name)
        });
        run_workspace_scenario(save_name, "no name shows a token", ws, |ws| {
            no_name_shows_a_token(ws, &localization)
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
            "legend follows a filter, not a pick",
            ws,
            values::legend_follows_a_filter_not_a_pick,
        );
        run_workspace_scenario(save_name, "hover stats", ws, |ws| {
            values::hover_stats_follow_the_save(ws, &localization)
        });
        run_workspace_scenario(save_name, "tables", ws, |ws| {
            values::tables_follow_the_save(ws, &localization)
        });
        if save_name == "Poland_1455-01-01.eu5" {
            run_workspace_scenario(save_name, "records of Poland", ws, |ws| {
                values::poland_1455_has_its_records(ws, &localization)
            });
            run_workspace_scenario(save_name, "land of Clanricarde", ws, |ws| {
                values::clanricarde_lost_its_land_and_got_it_back(ws, &localization)
            });
            run_workspace_scenario(save_name, "price of cloth", ws, |ws| {
                values::cloth_is_cheap_in_mubemde(ws, &localization)
            });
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
        .trade_table()
        .markets
        .iter()
        .map(|market| (market.market.key.value(), market.color_hex.0))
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

/// The profile follows the selection: a market selected through the location
/// at its center, a country, and a focused location, in each map mode. Markets
/// have no history, so a market scope stays on a past date.
fn profile_identity_follows_the_selection(ws: &mut Eu5Workspace, localization: &Localization) {
    use eu5app::entity_profile::ActiveProfileIdentity;
    let (market_id, anchor) = find_owned_market_anchor(ws).expect("an owned market center");
    let market = FilterSubject::Market(market_id);
    let country = FilterSubject::Country(ws.country_at(anchor).unwrap());
    let identity = |ws: &Eu5Workspace| ws.presenter(localization).active_profile_identity();

    for mode in [MapMode::Political, MapMode::Markets, MapMode::Population] {
        ws.clear_selection();
        ws.set_map_mode(mode);
        ws.change_filter(SelectionOp::Replace, vec![market]);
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
    ws.change_filter(SelectionOp::Replace, vec![country]);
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

    // The country stays the scope of a focus in the markets mode.
    ws.set_map_mode(MapMode::Markets);
    ws.change_filter(SelectionOp::Replace, vec![country]);
    ws.set_focused_location(anchor);
    ws.clear_focus_or_selection();
    assert!(matches!(
        identity(ws),
        Some(ActiveProfileIdentity::Country { .. })
    ));

    ws.clear_selection();
    ws.set_map_mode(MapMode::Markets);
    ws.change_filter(SelectionOp::Replace, vec![market]);
    let summary = ws.timeline_summary();
    for date in [summary.start, summary.end] {
        ws.set_timeline_date(date);
        assert!(
            matches!(identity(ws), Some(ActiveProfileIdentity::Market { .. })),
            "{date:?} keeps the market"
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

/// The step that the map took is what its view paints afresh on another map of the save,
/// on dates to and fro, in the political mode, for the land of a country and for a price.
/// The app uploads only the buffers that a step reports, so a step that settles or
/// abandons land must report the flags. The rest must not, because playback would then
/// upload them on every step.
fn a_step_is_what_its_view_paints(ws: &mut Eu5Workspace, save_name: &str) {
    let summary = ws.timeline_summary();
    if !summary.available {
        return;
    }
    let arena = bumpalo::Bump::new();
    let mut other = utils::build_workspace(&arena, save_name).workspace;
    let mut matches = |ws: &Eu5Workspace, step: &str| {
        // Another paint first, so that the other map does not take the same step.
        other.set_map_mode(MapMode::Religion);
        other.restore(&ws.view());
        assert_eq!(other.view(), ws.view(), "{save_name}: {step}");
        let (stepped, painted) = (ws.location_arrays(), other.location_arrays());
        assert!(
            stepped.as_data() == painted.as_data(),
            "{save_name}: {step}"
        );
    };

    // The country with the most land has gained some, and the filter is of its land.
    let owner = |ws: &Eu5Workspace, idx| ws.owner_at_timeline_date(idx).real_id();
    let mut held: BTreeMap<_, Vec<LocationIdx>> = BTreeMap::new();
    for idx in ws.gamestate().locations.iter().map(|entry| entry.idx()) {
        if let Some(owner) = owner(ws, idx) {
            held.entry(owner).or_default().push(idx);
        }
    }
    let (&country, own) = held.iter().max_by_key(|(_, land)| land.len()).unwrap();
    let land = land_of(ws, country);

    let past_dates: Vec<_> = summary
        .change_dates
        .iter()
        .copied()
        .filter(|&date| date < summary.end)
        .collect();
    let every = (past_dates.len() / 6).max(1);
    for paint in [
        Paint::Mode {
            mode: MapMode::Political,
        },
        land,
    ] {
        ws.set_timeline_date(summary.start);
        ws.paint(&paint);
        let mut flags = ws.location_arrays().buffers().state_flags().to_vec();
        let steps = past_dates.iter().chain(past_dates.iter().rev()).skip(1);
        for (i, &date) in steps.enumerate() {
            let change = ws.set_timeline_date(date);
            let stepped = ws.location_arrays().buffers().state_flags();
            assert_eq!(
                change.dirty.contains(MapDirty::FLAGS),
                stepped != flags,
                "{save_name}: the step to {date:?} reports whether it changed flags"
            );
            flags.copy_from_slice(stepped);
            if i % every == 0 {
                matches(ws, &format!("{paint:?} on {date:?}"));
            }
        }

        ws.set_timeline_date(summary.end);
        matches(ws, "on the date of the save");
        ws.change_filter(SelectionOp::Replace, vec![FilterSubject::Country(country)]);
        ws.change_filter(SelectionOp::Remove, vec![FilterSubject::Location(own[0])]);
        ws.set_focused_location(own[1]);
        matches(ws, "with a filter");
        ws.set_timeline_date(summary.start);
        matches(ws, "on the first date with a filter");
        assert_eq!(ws.view().paint, paint, "{save_name}: the paint stays");
        ws.clear_selection();
    }

    // A price has no past: it takes the map to the date of the save, and a past date ends it.
    let cloth = Paint::Price {
        good: "cloth".into(),
    };
    ws.paint(&cloth);
    assert!(ws.is_timeline_live(), "{save_name}");
    ws.change_filter(SelectionOp::Replace, vec![FilterSubject::Country(country)]);
    ws.set_focused_location(own[1]);
    matches(ws, "the price of cloth with a filter");
    assert_eq!(ws.view().paint, cloth, "{save_name}");
    ws.set_timeline_date(summary.start);
    matches(ws, "on the first date after the price of cloth");
    assert_eq!(ws.get_map_mode(), MapMode::Political, "{save_name}");

    // What the save cannot show has one answer, whatever the map showed before.
    let mode = |mode| Paint::Mode { mode };
    let nobody = Paint::Land {
        country: LastingCountry {
            id: UiCountryId(u32::MAX - 1),
            tag: "ZZZ".into(),
        },
    };
    let unknown = Paint::Price { good: "".into() };
    let past = Some(summary.start);
    for (asked, shown, date) in [
        (cloth.clone(), cloth, None),
        (nobody, mode(MapMode::Political), past),
        (unknown, mode(MapMode::Markets), None),
    ] {
        let view = |paint, date: Option<Eu5Date>| View {
            paint,
            date: date.map(Into::into),
            ..ws.view()
        };
        let (asked, shown) = (view(asked, past), view(shown, date));
        for _ in 0..2 {
            other.restore(&asked);
            assert_eq!(other.view(), shown, "{save_name}: {asked:?}");
        }
    }
}

fn land_of(ws: &Eu5Workspace, country: RealCountryId) -> Paint {
    let id = country.country_id();
    let countries = &ws.gamestate().countries;
    let tag = countries.index(countries.get(id).unwrap()).tag();
    Paint::Land {
        country: LastingCountry {
            id: UiCountryId::from(id),
            tag: tag.to_str().to_string(),
        },
    }
}

/// A filter is what was asked for, in each kind of part, and the next save gets the same.
/// The land that it has is checked against the owners and markets of the save. The result goes
/// in the snapshot, so a save that stops covering a case shows in the diff.
fn a_filter_keeps_what_was_asked_for(
    ws: &mut Eu5Workspace,
    localization: &Localization,
    save_name: &str,
) -> serde_json::Value {
    use FilterPart::{Exclude, Include};
    use FilterSubject::{Country, Location, Market};
    let land_of = |ws: &Eu5Workspace, is_in: &dyn Fn(LocationIdx) -> bool| -> FxHashSet<_> {
        let locations = ws.gamestate().locations.iter().map(|entry| entry.idx());
        locations.filter(|&idx| is_in(idx)).collect()
    };
    let owner = |ws: &Eu5Workspace, idx| ws.owner_at_timeline_date(idx).real_id();
    let market_of = |ws: &Eu5Workspace, idx| ws.gamestate().locations.index(idx).location().market;
    let check = |ws: &mut Eu5Workspace, parts: &[FilterPart<FilterSubject>], land: FxHashSet<_>| {
        assert_eq!(ws.selection_state().filter().parts(), parts, "{save_name}");
        assert_eq!(
            ws.selection_state().selected_locations(),
            &land,
            "{save_name}: {parts:?}"
        );
        let view = ws.view();
        ws.clear_selection();
        ws.carry_in(&view);
        assert_eq!(
            ws.selection_state().filter().parts(),
            parts,
            "{save_name}: next save"
        );
        assert_eq!(ws.selection_state().selected_locations(), &land);
    };

    // The largest country, and a market that has some of its land and land of others.
    let mut held: BTreeMap<_, usize> = BTreeMap::new();
    for idx in land_of(ws, &|_| true) {
        if let Some(owner) = owner(ws, idx) {
            *held.entry(owner).or_default() += 1;
        }
    }
    let (&country, _) = held.iter().max_by_key(|(_, count)| **count).unwrap();
    let own = land_of(ws, &|idx| owner(ws, idx) == Some(country));
    let others = land_of(ws, &|idx| owner(ws, idx).is_some_and(|id| id != country));
    let shared: BTreeSet<_> = others
        .iter()
        .filter_map(|&idx| market_of(ws, idx))
        .collect();
    let mut one = own
        .iter()
        .filter(|&&idx| market_of(ws, idx).is_some_and(|x| shared.contains(&x)));
    let one = *one.next().expect("a market reaches past the borders");
    let market = market_of(ws, one).unwrap();

    ws.change_filter(SelectionOp::Replace, vec![Country(country)]);
    ws.change_filter(SelectionOp::Add, vec![Market(market)]);
    ws.change_filter(SelectionOp::Remove, vec![Location(one)]);
    let parts = [
        Include(Country(country)),
        Include(Market(market)),
        Exclude(Location(one)),
    ];
    let land = land_of(ws, &|idx| {
        idx != one && (owner(ws, idx) == Some(country) || market_of(ws, idx) == Some(market))
    });
    check(ws, &parts, land);

    // Two halves of a country are the country, and a box over the rest of it takes all of it out.
    let (half, rest): (Vec<_>, Vec<_>) = own.iter().partition(|idx| idx.value() % 2 == 0);
    ws.change_area(SelectionOp::Replace, half);
    let halved = ws.selection_state().filter().parts();
    assert!(!halved.contains(&Include(Country(country))));
    ws.change_area(SelectionOp::Add, rest);
    check(ws, &[Include(Country(country))], own.clone());
    ws.change_area(SelectionOp::Remove, own.iter().copied().skip(1).collect());
    ws.change_area(SelectionOp::Remove, own.iter().copied().take(1).collect());
    assert_eq!(ws.selection_state().filter().parts(), []);

    // A focus stays on land that nobody owned at the start.
    let summary = ws.timeline_summary();
    let settled = summary.available.then(|| {
        ws.set_timeline_date(summary.start);
        let unowned = land_of(ws, &|idx| owner(ws, idx).is_none());
        ws.set_timeline_date(summary.end);
        unowned.into_iter().find(|&idx| owner(ws, idx).is_some())
    });
    let settled = settled.flatten();
    if let Some(location) = settled {
        let country = Country(owner(ws, location).unwrap());
        let parts = [Include(country), Exclude(Location(location))];
        ws.change_filter(SelectionOp::Replace, vec![country]);
        ws.change_filter(SelectionOp::Remove, vec![Location(location)]);
        let view = ws.view();
        ws.set_focused_location(location);
        ws.set_timeline_date(summary.start);
        assert_eq!(ws.selection_state().focused_location(), Some(location));
        assert!(!ws.selection_state().contains(location));
        assert_eq!(ws.selection_state().filter().parts(), &parts[..1]);
        // The next save can open on a date when the exclusion does nothing.
        ws.carry_in(&View {
            date: Some(summary.start.into()),
            ..view
        });
        assert_eq!(ws.selection_state().filter().parts(), parts);
        ws.set_timeline_date(summary.end);
    }

    // A country that is gone is still the same one, also on a date without land.
    let mut gone = BTreeMap::new();
    let every = (summary.change_dates.len() / 20).max(1);
    for &date in summary.change_dates.iter().step_by(every) {
        ws.set_timeline_date(date);
        for idx in land_of(ws, &|_| true) {
            let country = ws.country_at(idx);
            if let Some(id) = country.filter(|&id| ws.gamestate().countries.get(id).is_none()) {
                gone.entry(id).or_insert(date);
            }
        }
    }
    if let Some((&country, &date)) = gone.first_key_value() {
        // What the figures leave out with it is what they have with it alone.
        ws.set_timeline_date(date);
        ws.change_filter(SelectionOp::Replace, vec![Country(country)]);
        let with = ws.scope();
        assert_eq!(with.kind, ScopeKind::Locations, "it has no row to remove");
        ws.clear_selection();
        ws.change_filter(SelectionOp::Remove, vec![Country(country)]);
        let locations = ws.presenter(localization).location_table().location;
        for ((with, without), idx) in with.mask.iter().zip(ws.scope().mask).zip(locations) {
            let is_land = ws.location_terrain(LocationIdx::new(idx)).is_passable();
            assert!(!is_land || with + without == 1, "{save_name}: {idx}");
        }
    }
    ws.set_timeline_date(summary.end);
    for &gone in gone.keys() {
        ws.change_filter(SelectionOp::Replace, vec![Country(country)]);
        ws.change_filter(SelectionOp::Add, vec![Country(gone)]);
        ws.change_filter(SelectionOp::Remove, vec![Country(country)]);
        check(ws, &[Include(Country(gone))], FxHashSet::default());
    }

    serde_json::json!({
        "focus_on_unowned_land": settled.is_some(),
        "gone_countries": gone.len(),
    })
}

/// Players is the land of the countries that people play, without the land
/// of their subjects.
fn players_scope(ws: &mut Eu5Workspace) -> serde_json::Value {
    let owner = |ws: &Eu5Workspace, idx: LocationIdx| {
        let id = ws.owner_at_timeline_date(idx).real_id()?;
        ws.gamestate().countries.get(id.country_id())
    };
    ws.clear_selection();
    ws.change_filter(SelectionOp::Replace, vec![FilterSubject::Players]);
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

    // A player taken out stays out, and is one of the players again when added.
    if let [first, _, ..] = Vec::from_iter(&played)[..] {
        let first = ws.gamestate().countries.index(*first).id().real_id();
        let first = FilterSubject::Country(first.unwrap());
        ws.change_filter(SelectionOp::Remove, vec![first]);
        assert!(!ws.selection_state().filter().is_players());
        assert_eq!(ws.scope().countries.len(), played.len() - 1);
        ws.change_filter(SelectionOp::Add, vec![first]);
        assert!(ws.selection_state().filter().is_players());
    }
    serde_json::json!({
        "players": played.len(),
        "landed_subjects": landed_subjects.len(),
    })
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
            ws.owner_at_timeline_date(idx).real_id().is_none() && ws.country_at(idx).is_some()
        });
    let Some(filled) = filled else {
        return false.into();
    };

    let groups = ws.build_grouping_table();
    let location_ids = ws.location_arrays().buffers().location_ids();
    let hit = location_ids
        .iter()
        .position(|id| id.value() == filled.value())
        .expect("filled terrain is on the map");
    let area: Vec<_> = (0..groups.len())
        .filter(|&gpu| groups[gpu] == groups[hit])
        .collect();
    let area_locations: Vec<_> = area
        .iter()
        .map(|&gpu| LocationIdx::new(location_ids[gpu].value()))
        .collect();

    ws.change_area(SelectionOp::Add, area_locations);
    let country = FilterSubject::Country(ws.country_at(filled).unwrap());
    assert_eq!(
        ws.selection_state().filter().parts(),
        [FilterPart::Include(country)],
        "{save_name}: a box on filled terrain adds the country around it"
    );
    let flags = ws.location_arrays().buffers().state_flags();
    assert!(
        area.iter()
            .all(|&gpu| flags[gpu].contains(pdx_map::LocationFlags::PICKED)),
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

    // Wasteland between countries is in a selection that has all of them.
    let mamluks = ws.owner_at_timeline_date(location("cairo"));
    let mamluks = FilterSubject::Country(mamluks.real_id().unwrap());
    let all = game.locations.iter().map(|entry| entry.idx()).collect();
    let picked_wasteland = |ws: &Eu5Workspace| {
        let buffers = ws.location_arrays().buffers();
        (buffers.location_ids().iter().zip(buffers.state_flags()))
            .filter(|(_, flags)| flags.contains(pdx_map::LocationFlags::PICKED))
            .filter(|(id, _)| colors.get(&LocationIdx::new(id.value())) == Some(&grey))
            .count()
    };
    ws.change_area(SelectionOp::Replace, all);
    let between_all = picked_wasteland(ws);
    ws.change_filter(SelectionOp::Remove, vec![mamluks]);
    let between_others = picked_wasteland(ws);
    ws.change_filter(SelectionOp::Replace, vec![mamluks]);
    assert!(between_all > between_others && between_others > 0);
    assert_eq!(picked_wasteland(ws), 0);
}

/// The locations a country owns on the timeline date.
fn land_on_timeline_date(ws: &Eu5Workspace, country: CountryId) -> FxHashSet<LocationIdx> {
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

    let subject = FilterSubject::Country(country.real_id().unwrap());
    ws.change_filter(SelectionOp::Replace, vec![subject]);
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

/// On each date, the map shows the land of a country that the rows of its page add up to.
fn the_map_and_the_pages_agree_on_past_owners(
    ws: &mut Eu5Workspace,
    localization: &Localization,
    save_name: &str,
) {
    let summary = ws.timeline_summary();
    if !summary.available {
        return;
    }
    let owned = ws.ownership_table();
    let countries = ws.presenter(localization).country_table();
    let locations = ws.presenter(localization).location_table();
    let year_1 = Eu5Date::from_ymd_opt(1, 1, 1).expect("a date");
    let days = summary.start.days_until(&summary.end);
    for part in 0..=6 {
        ws.set_timeline_date(summary.start.add_days(days * part / 6));
        let date = ws.timeline_date();
        let today = (year_1.days_until(&date) + 365) as u32;
        let mut rows = vec![NONE; locations.location.len()];
        for (i, &day) in owned.day.iter().enumerate() {
            if day <= today {
                rows[owned.location[i] as usize] = owned.owner[i];
            }
        }
        for (&idx, &row) in locations.location.iter().zip(&rows) {
            let owner = ws.owner_at_timeline_date(LocationIdx::new(idx));
            // A country that is gone has a row after all of these.
            match countries.id.get(row as usize) {
                Some(&id) => assert_eq!(
                    ws.known_country(owner).map(|id| id.country_id().value()),
                    Some(id),
                    "{save_name}: {idx} on {date:?}"
                ),
                None if row == NONE => {
                    assert!(owner.is_dummy(), "{save_name}: {idx} on {date:?}");
                }
                None => {
                    let is_gone = ws.gamestate().countries.get(owner).is_none();
                    assert!(
                        row != UNKNOWN && !owner.is_dummy() && is_gone,
                        "{save_name}: {idx} on {date:?}"
                    );
                }
            }
        }
    }

    // The rebels won a civil war of Hungary after 1550, which swapped its id with theirs.
    if save_name.starts_with("SP_MLO_1617") {
        let hungary = ws.gamestate().countries.iter();
        let mut hungary = hungary.filter(|entry| entry.tag().as_str() == "HUN");
        let hungary = hungary.next().and_then(|entry| entry.id().real_id());
        ws.set_timeline_date(Eu5Date::from_ymd_opt(1550, 1, 1).expect("a date"));
        ws.change_filter(
            SelectionOp::Replace,
            vec![FilterSubject::Country(hungary.expect("Hungary lives"))],
        );
        assert_eq!(ws.selection_state().selected_locations().len(), 437);
        let caption = ws.presenter(localization).get_overlay_data();
        let row = serde_json::to_value(&caption.left_table.rows[1]).unwrap();
        assert_eq!(row[1]["value"], "Hungary");
        assert_eq!(row[2]["value"], 437);
    }
}

/// The land of each id on the timeline date.
fn land_of_ids(ws: &Eu5Workspace, ids: &[CountryId]) -> FxHashSet<LocationIdx> {
    ids.iter()
        .flat_map(|&id| land_on_timeline_date(ws, id))
        .collect()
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

    let mut land_dates = 0;
    for (country, _, ids) in &returning {
        let country = *country;
        let id = ws.gamestate().countries.index(country).id().real_id();
        let subject = FilterSubject::Country(id.unwrap());
        let mut land_date = None;
        let mut no_land_date = None;
        for &date in &dates {
            ws.set_timeline_date(date);
            ws.clear_selection();
            let land = land_of_ids(ws, ids);
            ws.change_filter(SelectionOp::Replace, vec![subject]);
            assert_eq!(
                ws.selection_state().selected_locations(),
                &land,
                "{save_name}: {date:?} selects the land of each id"
            );
            // With no land, there is nothing to select.
            if !land.is_empty() {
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
                ws.clear_selection();
                ws.click(SelectionOp::Replace, location);
                assert_eq!(
                    ws.selection_state().selected_locations(),
                    &land,
                    "{save_name}: {date:?} a click selects the land of each id"
                );
            }
            if !land.is_empty() {
                ws.change_filter(SelectionOp::Remove, vec![subject]);
            }
            assert!(
                ws.selection_state().is_empty(),
                "{save_name}: {date:?} a removal takes the land of each id"
            );
            ws.change_filter(SelectionOp::Add, vec![subject]);
            assert_eq!(
                ws.selection_state().selected_locations(),
                &land,
                "{save_name}: {date:?} an addition takes the land of each id"
            );
            if land.is_empty() {
                no_land_date.get_or_insert(date);
            } else {
                land_dates += 1;
                land_date.get_or_insert(date);
            }
        }

        let Some(start) = land_date else {
            continue;
        };
        ws.set_timeline_date(start);
        ws.clear_selection();
        ws.change_filter(SelectionOp::Replace, vec![subject]);
        for &date in dates.iter().chain(dates.iter().rev()) {
            ws.set_timeline_date(date);
            let land = land_of_ids(ws, ids);
            assert_eq!(
                ws.selection_state().selected_locations(),
                &land,
                "{save_name}: a step to {date:?} keeps the land when it changes id"
            );
            // Also on dates when it has no land
            assert_eq!(
                active_country(ws, localization),
                Some(country.value()),
                "{save_name}: a step to {date:?} keeps the country profile"
            );
        }

        ws.set_timeline_date(start);
        ws.change_filter(SelectionOp::Remove, vec![subject]);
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
        ws.change_filter(SelectionOp::Replace, vec![subject]);
        ws.set_timeline_date(no_land);
        let mut locations = ws.gamestate().locations.iter();
        let other = locations.find_map(|entry| ws.country_at(entry.idx()));
        let Some(other) = other else {
            continue;
        };
        ws.change_filter(SelectionOp::Add, vec![FilterSubject::Country(other)]);
        ws.change_filter(SelectionOp::Remove, vec![subject]);
        ws.set_timeline_date(start);
        let land = land_of_ids(ws, ids);
        assert!(
            ws.selection_state().selected_locations().is_disjoint(&land),
            "{save_name}: a removed country does not come back with its land"
        );
    }

    ws.set_timeline_date(dates[dates.len() / 2]);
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
        "land_dates": land_dates,
        "dead_id_checked": dead_id.is_some(),
    })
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
/// land, or of the land that has a religion or market. A filter names only its countries.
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
            ws.owner_at_timeline_date(idx).real_id().is_none() && ws.country_at(idx).is_some()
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

    // A pick keeps the name of every realm.
    let location = find_owned_location(ws).expect("an owned location");
    let all = ws.presenter(localization).map_names();
    let country = FilterSubject::Country(ws.country_at(location).unwrap());
    ws.change_filter(SelectionOp::Replace, vec![country]);
    assert!(ws.presenter(localization).map_names() == all);
    ws.clear_selection();

    // The players preset names the players only.
    ws.change_filter(SelectionOp::Replace, vec![FilterSubject::Players]);
    if !ws.selection_state().is_empty() {
        let players = ws.players().count();
        let names = ws.presenter(localization).map_names();
        assert!(
            (1..=players).contains(&names.names().len()),
            "{} names for {players} players",
            names.names().len()
        );
        assert!(ws.presenter(localization).unselected_map_names() == all);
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

    let wars = ws.presenter(localization).wars();
    names.extend(wars.into_iter().map(|war| war.name));
    names.retain(|name| name.is_empty() || name.contains(['$', '[', '_']));
    names.sort();
    names.dedup();
    assert!(names.is_empty(), "names with a raw key or token: {names:?}");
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
