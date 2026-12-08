use super::utils;
use eu5app::{Eu5AnySaveLoader, Eu5DebugSaveLoader};
use jomini::common::PdsDate;
use std::io::Read;

#[test]
fn streaming_checksum_and_history_match_the_regular_parser() {
    let mut bytes = Vec::new();
    utils::request_file("debug-1.4.eu5")
        .read_to_end(&mut bytes)
        .unwrap();
    let resolver = std::collections::HashMap::<u16, String>::new();
    let arena = bumpalo::Bump::new();
    let regular = Eu5AnySaveLoader::open_with(&bytes, &resolver, eu5app::SaveCheckSummer::new())
        .unwrap()
        .parse(&arena)
        .unwrap();
    let expected = eu5app::map_projection::extract(&regular.gamestate).unwrap();
    let checksum = regular.observer.finish();
    let arena = bumpalo::Bump::new();
    let streaming = Eu5DebugSaveLoader::open_with(
        utils::request_file("debug-1.4.eu5"),
        eu5app::SaveCheckSummer::new(),
    )
    .unwrap()
    .parse(&arena)
    .unwrap();
    assert_eq!(
        eu5app::map_projection::extract(&streaming.gamestate).unwrap(),
        expected
    );
    assert_eq!(streaming.observer.finish(), checksum);
    let compressed = pdx_save_codec::Compression::new(bytes)
        .unwrap()
        .compress()
        .unwrap();
    let arena = bumpalo::Bump::new();
    let loaded =
        Eu5AnySaveLoader::open_with(&compressed, &resolver, eu5app::SaveCheckSummer::new())
            .unwrap()
            .parse(&arena)
            .unwrap();
    assert_eq!(
        eu5app::map_projection::extract(&loaded.gamestate).unwrap(),
        expected
    );
    assert_eq!(loaded.observer.finish(), checksum);
}

#[test]
fn random_access_import_matches_buffered_text_binary_and_zstd() {
    if !utils::has_private_assets() {
        return;
    }
    use std::io::Write;
    let resolver = utils::tokens();
    for name in [
        "debug-1.4.eu5",
        "SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5",
    ] {
        let mut bytes = Vec::new();
        utils::request_file(name).read_to_end(&mut bytes).unwrap();
        let arena = bumpalo::Bump::new();
        let buffered =
            Eu5AnySaveLoader::open_with(&bytes, resolver, eu5app::SaveCheckSummer::new())
                .unwrap()
                .parse(&arena)
                .unwrap();
        let expected = eu5app::map_projection::extract(&buffered.gamestate).unwrap();
        let checksum = buffered.observer.finish();
        // Both an on-disk file and its compressed form use the same ReaderAt loader.
        let compressed = pdx_save_codec::Compression::new(bytes.clone())
            .unwrap()
            .compress()
            .unwrap();
        for content in [bytes, compressed] {
            let mut file = tempfile::tempfile().unwrap();
            file.write_all(&content).unwrap();
            let arena = bumpalo::Bump::new();
            let loaded = Eu5AnySaveLoader::open_at_with(
                rawzip::FileReader::from(file),
                content.len() as u64,
                resolver,
                eu5app::SaveCheckSummer::new(),
            )
            .unwrap()
            .parse(&arena)
            .unwrap();
            assert_eq!(
                eu5app::map_projection::extract(&loaded.gamestate).unwrap(),
                expected,
                "{name}"
            );
            assert_eq!(loaded.observer.finish(), checksum, "{name}");
        }
    }
}

/// A ZIP gamestate that another reader decompresses parses as the archive's own.
#[test]
fn external_gamestate_matches_the_archive_gamestate() {
    if !utils::has_private_assets() {
        return;
    }
    let resolver = utils::tokens();
    let mut content = Vec::new();
    utils::request_file("SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5")
        .read_to_end(&mut content)
        .unwrap();
    let open =
        || Eu5AnySaveLoader::open_with(&content, resolver, eu5app::SaveCheckSummer::new()).unwrap();
    let arena = bumpalo::Bump::new();
    let regular = open().parse(&arena).unwrap();
    let expected = eu5app::map_projection::extract(&regular.gamestate).unwrap();
    let checksum = regular.observer.finish();

    let loader = open();
    assert!(loader.has_compressed_gamestate());
    let eu5app::Eu5SaveKind::Zip(loader) = loader.into_kind() else {
        panic!("expected a ZIP save");
    };
    let mut gamestate = Vec::new();
    eu5save::Eu5File::from_slice(content.as_slice())
        .unwrap()
        .gamestate()
        .unwrap()
        .read_to_end(&mut gamestate)
        .unwrap();
    let arena = bumpalo::Bump::new();
    let loaded = loader.parse_with(&arena, gamestate.as_slice()).unwrap();
    assert_eq!(
        eu5app::map_projection::extract(&loaded.gamestate).unwrap(),
        expected
    );
    assert_eq!(loaded.observer.finish(), checksum);
}

/// Paint each mode from an extracted frame and compare it with the live map.
/// The u16 fractions of the frame permit a difference of 1 in a color channel.
#[test]
fn map_projection_preserves_all_modes_and_leaves_the_full_save_unchanged() {
    if !utils::has_private_assets() {
        return;
    }
    let save = "SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5";
    let arena = bumpalo::Bump::new();
    let mut loaded = utils::build_workspace(&arena, save);
    let ws = &mut loaded.workspace;
    ws.clear_selection();
    let mut frame = eu5app::map_projection::extract(ws.gamestate()).unwrap();
    assert_eq!(frame.layout_key, ws.map_projection_layout_key());
    // The store keeps the binary form, and the map paints from it.
    let bytes = eu5app::analysis::observation(
        eu5app::map_projection::extract(ws.gamestate()).unwrap(),
        eu5app::map_projection::world_summary(ws.gamestate()),
        campaign_analysis::SnapshotSource {
            campaign_id: String::from("campaign"),
            content_hash: String::from(save),
            date: jomini::common::Date::from_ymd(1617, 4, 1),
            game_version: String::from("1.0.0"),
        },
    )
    .unwrap()
    .encode();
    let stored =
        campaign_analysis::Observation::<eu5app::analysis::Eu5Analysis>::decode(&bytes).unwrap();
    use eu5app::MapMode::*;
    for mode in crate::ALL_MAP_MODES {
        ws.set_map_mode(mode);
        let original = ws.location_arrays().as_data().to_vec();
        let groups: Vec<u32> = ws
            .build_grouping_table()
            .iter()
            .map(|(_, group)| group.raw())
            .collect();
        let paint = ws.paint_map_projection(frame.as_data(), mode).unwrap();
        let from_bytes = ws
            .paint_validated_map_projection(eu5app::analysis::frame(&stored), mode)
            .unwrap();
        assert_eq!(from_bytes.groups, paint.groups, "{mode:?} stored groups");
        assert_eq!(
            from_bytes.arrays.color_data(),
            paint.arrays.color_data(),
            "{mode:?} stored colors"
        );
        assert_eq!(paint.groups, groups, "{mode:?} groups");
        assert_eq!(ws.location_arrays().as_data(), original, "{mode:?} live");
        let live = ws.location_arrays().buffers();
        let painted = paint.arrays.buffers();
        for (index, (a, b)) in live
            .border_colors()
            .iter()
            .zip(painted.border_colors())
            .enumerate()
        {
            assert_eq!(a, b, "{mode:?} border {index}");
        }
        for (index, (a, b)) in live
            .state_flags()
            .iter()
            .zip(painted.state_flags())
            .enumerate()
        {
            assert_eq!(a, b, "{mode:?} flag {index}");
        }
        for (expected, actual) in [
            (live.primary_colors(), painted.primary_colors()),
            (live.secondary_colors(), painted.secondary_colors()),
        ] {
            for (index, (a, b)) in expected.iter().zip(actual).enumerate() {
                for shift in [0, 8, 16, 24] {
                    let diff = (((a.packed() >> shift) & 255) as i16
                        - ((b.packed() >> shift) & 255) as i16)
                        .abs();
                    assert!(
                        diff <= if matches!(mode, Political | Religion) {
                            0
                        } else {
                            1
                        },
                        "{mode:?} location {index} channel {shift}: {a:?} vs {b:?}"
                    );
                }
            }
        }
    }
    // Validation does not depend on the mode.
    let mut invalid = frame.as_data();
    invalid.layout_key = "wrong-layout";
    assert_eq!(
        ws.paint_map_projection(invalid, Control).err(),
        Some(eu5app::map_projection::MapProjectionError::LayoutMismatch)
    );
    let mut invalid = frame.as_data();
    invalid.population = &frame.population[..1];
    assert!(matches!(
        ws.paint_map_projection(invalid, Control),
        Err(eu5app::map_projection::MapProjectionError::ColumnLength {
            column: "population",
            actual: 1,
            ..
        })
    ));
    let mut ids = frame.location_ids.clone();
    ids[0] = eu5save::models::LocationId::new(ids[0].value().wrapping_add(1));
    let mut invalid = frame.as_data();
    invalid.location_ids = &ids;
    assert!(matches!(
        ws.paint_map_projection(invalid, Control),
        Err(eu5app::map_projection::MapProjectionError::LocationMismatch { index: 0, .. })
    ));
    let mut measurements = frame.population.clone();
    measurements[0] = f32::NAN;
    let mut invalid = frame.as_data();
    invalid.population = &measurements;
    assert_eq!(
        ws.paint_map_projection(invalid, Control).err(),
        Some(eu5app::map_projection::MapProjectionError::NonFinite {
            location: frame.location_ids[0].value()
        })
    );
    let rows = (frame.countries.len() / 4) as u16;
    let mut owners = frame.owners.clone();
    owners[0] = rows;
    let mut invalid = frame.as_data();
    invalid.owners = &owners;
    assert_eq!(
        ws.paint_map_projection(invalid, Control).err(),
        Some(eu5app::map_projection::MapProjectionError::TableRow {
            column: "owners",
            row: rows,
            rows: usize::from(rows),
        })
    );
    let mut invalid = frame.as_data();
    invalid.countries = &frame.countries[..1];
    assert!(matches!(
        ws.paint_map_projection(invalid, Control),
        Err(eu5app::map_projection::MapProjectionError::TableWidth {
            table: "countries",
            ..
        })
    ));
    // A frame with other owners does not change the loaded save.
    ws.set_map_mode(Control);
    let original = ws.location_arrays().as_data().to_vec();
    frame.owners.fill(eu5app::map_projection::NO_ROW);
    let paint = ws.paint_map_projection(frame.as_data(), Control).unwrap();
    assert!(paint.groups.iter().all(|owner| *owner == u32::MAX));
    assert_eq!(ws.location_arrays().as_data(), original);
}

/// The world population of the map observations: the population of each
/// owned location, as the world summary counts it.
fn observed_world_population(projection: &eu5app::map_projection::MapProjection) -> u32 {
    projection
        .owners
        .iter()
        .enumerate()
        .filter(|(_, owner)| **owner != eu5app::map_projection::NO_ROW)
        .map(|(row, _)| projection.population[row] as u32)
        .sum()
}

#[test]
fn world_population_of_the_map_observations_agrees_with_the_world_summary() {
    if !utils::has_private_assets() {
        return;
    }
    use campaign_analysis::{Query, Selection, Session, SnapshotSource, View};
    use eu5app::analysis::{Eu5Analysis, Eu5Answer, Eu5Query};
    use jomini::common::Date;
    let mut layouts = Vec::new();
    let mut session = Session::<Eu5Analysis>::new();
    for (save, date, population) in [
        ("Poland_1339-02-03.eu5", (1339, 2, 3), 355_459_580),
        ("Poland_1455-01-01.eu5", (1455, 1, 1), 358_275_487),
    ] {
        let file = eu5save::Eu5File::from_file(utils::request_file(save)).unwrap();
        let arena = bumpalo::Bump::new();
        let game = eu5app::Eu5SaveLoader::open(file, utils::tokens())
            .unwrap()
            .parse(&arena)
            .unwrap()
            .gamestate;
        let meta_date = game.metadata().date;
        assert_eq!(
            (meta_date.year(), meta_date.month(), meta_date.day()),
            date,
            "{save}"
        );
        let projection = eu5app::map_projection::extract(&game).unwrap();
        let summary = eu5app::map_projection::world_summary(&game);
        assert_eq!(summary.total_population, population, "{save}");
        assert_eq!(
            observed_world_population(&projection),
            summary.total_population,
            "{save}"
        );
        layouts.push(projection.layout_key.clone());

        let source = SnapshotSource {
            campaign_id: String::from("poland"),
            content_hash: String::from(save),
            date: Date::from_ymd(date.0, date.1, date.2),
            game_version: String::from("1.0.0"),
        };
        let observed = eu5app::analysis::observation(projection, summary, source).unwrap();
        // The store reads the binary form that JavaScript moves.
        session.append(0, &observed.encode(), usize::MAX).unwrap();
    }
    assert_eq!(layouts[0], layouts[1]);
    let view = View::select(session.store(), "poland", &Selection::All);
    let Eu5Answer::WorldPopulation(world) = Eu5Query::WorldPopulation.answer(&view) else {
        panic!("another answer kind");
    };
    let values: Vec<_> = world.rows.iter().map(|row| row.value).collect();
    assert_eq!(values, [Some(355_459_580.0), Some(358_275_487.0)]);
}

/// The history of Poland: its religions are pinned, and the world's religions
/// and its market prices are those of the save.
#[test]
fn country_and_market_history_agree_with_parsed_saves() {
    if !utils::has_private_assets() {
        return;
    }
    use campaign_analysis::{Query, Selection, Session, SnapshotSource, View};
    use eu5app::analysis::{
        CountryDimension, CountryMetric, Eu5Analysis, Eu5Answer, Eu5Query, MarketMetric,
    };
    use jomini::common::Date;
    use std::collections::{BTreeMap, BTreeSet};

    let mut session = Session::<Eu5Analysis>::new();
    let mut centers = BTreeSet::new();
    let mut prices = Vec::new();
    let mut expected_world_religions = Vec::new();
    for (save, date) in [
        ("Poland_1339-02-03.eu5", (1339, 2, 3)),
        ("Poland_1455-01-01.eu5", (1455, 1, 1)),
    ] {
        let file = eu5save::Eu5File::from_file(utils::request_file(save)).unwrap();
        let arena = bumpalo::Bump::new();
        let game = eu5app::Eu5SaveLoader::open(file, utils::tokens())
            .unwrap()
            .parse(&arena)
            .unwrap()
            .gamestate;
        let markets = &game.market_manager;
        for entry in game.locations.iter() {
            let location = entry.location();
            if let Some(market) = location.market.and_then(|id| markets.get(id))
                && game
                    .countries
                    .get_entry(location.owner)
                    .map(|c| c.tag().to_str())
                    == Some("POL")
            {
                centers.insert(market.center.value());
            }
        }
        let mut snapshot_prices = BTreeMap::new();
        for market in markets.database.iter() {
            for good in market.goods {
                let key = (market.center.value(), good.good.to_str().to_owned());
                snapshot_prices.insert(key, f64::from(good.price as f32));
            }
        }
        prices.push(snapshot_prices);

        // Each country keeps its own total as an f32.
        let mut country_religions = BTreeMap::<(u32, String), f64>::new();
        for entry in game.locations.iter() {
            let loc = entry.location();
            if loc.owner.is_dummy() {
                continue;
            }
            let Some(owner) = game.countries.get_entry(loc.owner) else {
                continue;
            };
            for &pop_id in loc.population.pops {
                if let Some(pop) = game.population.database.lookup(pop_id)
                    && let Some(religion) = game.religion_manager.lookup(pop.religion)
                {
                    *country_religions
                        .entry((owner.id().value(), religion.key.to_str().to_owned()))
                        .or_default() += (pop.size * eu5app::population::POP_SIZE_SCALE).floor();
                }
            }
        }
        let mut world_religions = BTreeMap::<String, f64>::new();
        for ((_, religion), total) in country_religions {
            *world_religions.entry(religion).or_default() += f64::from(total as f32);
        }
        expected_world_religions.push(world_religions);

        let source = SnapshotSource {
            campaign_id: String::from("poland"),
            content_hash: String::from(save),
            date: Date::from_ymd(date.0, date.1, date.2),
            game_version: String::from("1.0.0"),
        };
        let observed = eu5app::analysis::extract(&game, source).unwrap();
        session.append(0, &observed.encode(), usize::MAX).unwrap();
    }
    let view = View::select(session.store(), "poland", &Selection::All);

    let Eu5Answer::AnalyticsCatalog(catalog) = Eu5Query::AnalyticsCatalog.answer(&view) else {
        panic!("catalog");
    };
    assert!(
        catalog
            .countries
            .iter()
            .all(|country| !eu5save::models::CountryId::new(country.country_id).is_dummy())
    );
    let poland = catalog
        .countries
        .iter()
        .find(|country| country.tag == "POL")
        .map(|country| eu5save::models::CountryId::new(country.country_id))
        .expect("POL in the catalog");

    let Eu5Answer::WorldSeries(locations) = (Eu5Query::WorldSeries {
        metric: CountryMetric::Locations,
    })
    .answer(&view) else {
        panic!("world series");
    };
    let locations: Vec<_> = locations.rows.into_iter().map(|row| row.value).collect();
    assert_eq!(locations, [Some(13_589.0), Some(13_677.0)]);

    let Eu5Answer::CountryBreakdown(religions) = (Eu5Query::CountryBreakdown {
        country_id: Some(poland),
        dimension: CountryDimension::Religion,
    })
    .answer(&view) else {
        panic!("country breakdown");
    };
    let religions: Vec<_> = religions
        .into_iter()
        .map(|series| (series.key, series.values))
        .collect();
    assert_eq!(
        religions,
        [
            (
                String::from("catholic"),
                vec![Some(971_317.0), Some(2_322_441.0)]
            ),
            (String::from("judaism"), vec![Some(6_689.0), Some(7_145.0)]),
            (String::from("romuva"), vec![Some(0.0), Some(22_261.0)]),
        ]
    );

    // The world is the sum of the countries, and every religion with a pop
    // has a series, sorted by name.
    let Eu5Answer::CountryBreakdown(world) = (Eu5Query::CountryBreakdown {
        country_id: None,
        dimension: CountryDimension::Religion,
    })
    .answer(&view) else {
        panic!("world breakdown");
    };
    // A religion whose pops are all empty has no row, so it has no series.
    let names: BTreeSet<_> = expected_world_religions
        .iter()
        .flat_map(|totals| totals.iter().filter(|(_, total)| **total > 0.0))
        .map(|(name, _)| name.as_str())
        .collect();
    assert_eq!(
        world
            .iter()
            .map(|series| series.key.as_str())
            .collect::<Vec<_>>(),
        names.into_iter().collect::<Vec<_>>()
    );
    for series in &world {
        let expected: Vec<_> = expected_world_religions
            .iter()
            .map(|totals| Some(totals.get(&series.key).copied().unwrap_or(0.0)))
            .collect();
        assert_eq!(series.values, expected, "{}", series.key);
    }

    let Eu5Answer::CountryMarketCenters(actual) =
        (Eu5Query::CountryMarketCenters { country_id: poland }).answer(&view)
    else {
        panic!("market centers");
    };
    assert_eq!(actual, centers.iter().copied().collect::<Vec<_>>());

    let center = *centers.first().unwrap();
    let good = prices[1]
        .keys()
        .find(|(at, _)| *at == center)
        .map(|(_, good)| good.clone())
        .unwrap();
    let Eu5Answer::MarketSeries(series) = (Eu5Query::MarketSeries {
        good: good.clone(),
        centers: vec![eu5save::models::LocationId::new(center)],
        metric: MarketMetric::Price,
    })
    .answer(&view) else {
        panic!("market series");
    };
    let expected: Vec<_> = prices
        .iter()
        .map(|prices| prices.get(&(center, good.clone())).copied())
        .collect();
    assert_eq!(series[0].values, expected, "{good} at {center}");

    let first = view.snapshots()[0];
    assert!(eu5app::analysis::encode_map_frame(first).len() < first.encode().len());
}
