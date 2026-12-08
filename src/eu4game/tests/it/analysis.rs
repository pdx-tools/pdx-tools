use campaign_analysis::{History, Query, Selection, Session, View};
use eu4game::analysis::{
    self, CountryDimension, CountryMetric, Eu4Analysis, Eu4Answer, Eu4Query, LineageCell, ManaType,
    army_size,
};
use eu4game::game::Game;
use eu4game::shared::Eu4Parser;
use eu4save::query::Query as SaveQuery;
use eu4save::{CountryTag, ProvinceId};
use std::collections::{BTreeSet, HashSet};

const SAVES: [(&str, &str, f64, f64, f64); 3] = [
    ("ita2.eu4", "1528-07-01", 19311.0, 196.0, 383.0),
    ("ita2_later.eu4", "1528-08-01", 19316.0, 196.0, 383.0),
    ("ita2_later13.eu4", "1547-03-05", 19888.0, 198.0, 583.0),
];

const ITALY: [u16; 7] = [101, 104, 112, 116, 117, 118, 121];

fn parse(name: &str) -> SaveQuery {
    SaveQuery::from_save(crate::parse(name).save)
}

#[test]
fn observations_agree_with_the_parsed_save() {
    let italy = CountryTag::new(*b"ITA");
    let mut campaigns = Vec::new();
    let mut layouts = Vec::new();
    let mut session = Session::<Eu4Analysis>::new();
    for (name, date, total, italy_provinces, italy_development) in SAVES {
        let mut save = crate::parse(name).save;
        let milan = save.game.provinces.get_mut(&ProvinceId::new(104)).unwrap();
        milan.religion = Some(String::from("catholic"));
        let query = SaveQuery::from_save(save);
        let observed = analysis::extract(&query, String::from(name)).unwrap();
        assert_eq!(observed.descriptor.date, date);
        assert_eq!(observed.payload().owned_development(), total, "{name}");

        let row = observed.payload().country_offset(&italy).unwrap();
        assert_eq!(
            observed.payload().province_development_by_country()[row],
            Some(italy_development)
        );
        let country = query.country(&italy).unwrap();
        let columns = observed.payload().countries.columns();
        assert_eq!(
            columns.max_manpower.get(row),
            Some(Some(country.max_manpower))
        );
        assert_eq!(columns.army_size.get(row), Some(Some(army_size(country))));
        // Autonomy-adjusted development is the figure Country Details shows.
        assert_eq!(
            columns.autonomy_development.get(row),
            Some(Some(country.development)),
            "{name}"
        );

        // The player's mana is the save's: its pools, and each use the sum of
        // the categories that the viewer's mana breakdown names.
        let mana = observed.payload().mana_row(&italy).unwrap();
        let carried = observed.payload().country_mana.columns();
        let pools = [ManaType::Adm, ManaType::Dip, ManaType::Mil].map(|ty| carried.pool(mana, ty));
        assert_eq!(pools, country.powers, "{name}");
        let breakdown = query.country_mana_breakdown(country);
        for (ty, spent, named) in [
            (ManaType::Adm, &country.adm_spent_indexed, &breakdown.adm),
            (ManaType::Dip, &country.dip_spent_indexed, &breakdown.dip),
            (ManaType::Mil, &country.mil_spent_indexed, &breakdown.mil),
        ] {
            let uses = carried.spent(mana, ty);
            let expected = [
                named.advance_tech,
                named.buy_idea,
                named.boost_stab,
                named.develop_prov,
                named.make_province_core,
                peace(named),
                leaders(named, true),
            ];
            assert_eq!(uses[..7], expected, "{name} {ty:?}");
            // Every point spent is in a use, but for 1.29's signed category 38.
            let total: i32 = spent
                .iter()
                .filter(|(index, _)| *index != 38)
                .map(|(_, amount)| amount)
                .sum();
            assert_eq!(uses.iter().sum::<i32>(), total, "{name} {ty:?}");
        }
        assert!(
            carried.pool_adm.len() < observed.payload().countries.len(),
            "{name}"
        );

        // Each country's rivals are the save's, in its order, and the player's
        // rivals carry mana.
        let payload = observed.payload();
        let mut rivals = 0;
        for tag in payload.countries.keys() {
            let Some(record) = query.country(tag) else {
                continue;
            };
            let saved: Vec<_> = record.rivals.iter().map(|rival| rival.country).collect();
            assert_eq!(payload.rivals_of(tag), saved, "{name} {tag}");
            rivals += saved.len();
        }
        assert!(rivals > 100, "{name} {rivals}");
        assert!(!country.rivals.is_empty(), "{name}");
        for rival in &country.rivals {
            assert!(
                payload.mana_row(&rival.country).is_some(),
                "{name} {}",
                rival.country
            );
        }

        // The viewer splits army size by the unit types of the game data. The
        // total needs no game data: every regiment of these saves has a known
        // type, so the split leaves none out.
        let game = Game::new(&query.save().meta.savegame_version);
        let land: HashSet<_> = game.land_units().map(|unit| unit.name).collect();
        let regiments: Vec<_> = query
            .save()
            .game
            .countries
            .iter()
            .flat_map(|(_, country)| &country.armies)
            .filter(|army| army.mercenary_company.is_none())
            .flat_map(|army| &army.regiments)
            .collect();
        assert!(regiments.len() > 1000, "{name}");
        assert!(
            regiments.iter().all(|x| land.contains(x._type.as_str())),
            "{name}"
        );

        let mut provinces_total = 0.0;
        for id in ITALY {
            let row = observed
                .payload()
                .provinces
                .row(&ProvinceId::new(i32::from(id)))
                .unwrap();
            provinces_total += f64::from(
                *observed
                    .payload()
                    .provinces
                    .value(row, |c| &c.development)
                    .unwrap(),
            );
        }
        assert_eq!(provinces_total, italy_provinces, "{name}");

        session.append(0, &observed.encode(), usize::MAX).unwrap();
        campaigns.push(observed.descriptor.campaign_id);
        layouts.push(observed.descriptor.layout_key);
    }

    assert!(campaigns.iter().all(|id| id == &campaigns[0]));
    assert!(layouts.iter().all(|key| key == &layouts[0]));
    assert_eq!(session.memory().layouts, 3);

    let view = View::select(session.store(), &campaigns[0], &Selection::All);
    let rows = |query: Eu4Query| {
        let (Eu4Answer::WorldDevelopment(History { rows })
        | Eu4Answer::ProvinceDevelopment(History { rows })) = query.answer(&view)
        else {
            panic!("history");
        };
        rows.into_iter()
            .map(|row| (row.date, row.value))
            .collect::<Vec<_>>()
    };
    let expected = |pick: fn(&(&str, &str, f64, f64, f64)) -> f64| {
        SAVES
            .iter()
            .map(|save| (save.1.to_owned(), Some(pick(save))))
            .collect::<Vec<_>>()
    };
    assert_eq!(rows(Eu4Query::WorldDevelopment), expected(|save| save.2));
    assert_eq!(
        rows(Eu4Query::ProvinceDevelopment {
            province_ids: ITALY.map(|id| ProvinceId::from(i32::from(id))).to_vec()
        }),
        expected(|save| save.3)
    );

    let Eu4Answer::CountrySeries(series) = (Eu4Query::CountrySeries {
        tags: vec![italy],
        metric: CountryMetric::ProvinceDevelopment,
    })
    .answer(&view) else {
        panic!("country series");
    };
    // The player formed Italy, so its tag is not the first of the lineage.
    let held = series[0]
        .lineage
        .tags()
        .iter()
        .position(|x| x.tag == italy)
        .unwrap();
    let development: Vec<_> = SAVES
        .iter()
        .map(|save| {
            Some(LineageCell::Value {
                tag: italy,
                held,
                value: save.4,
            })
        })
        .collect();
    assert_eq!(series[0].values, development);
    let Eu4Answer::CountryBreakdown(religions) = (Eu4Query::CountryBreakdown {
        tag: italy,
        dimension: CountryDimension::Religion,
    })
    .answer(&view) else {
        panic!("country breakdown");
    };
    let religions: Vec<_> = religions.into_iter().map(|x| (x.key, x.values)).collect();
    let breakdown = vec![
        (String::from("catholic"), vec![Some(40.0); 3]),
        (
            String::from("protestant"),
            vec![Some(343.0), Some(343.0), Some(543.0)],
        ),
    ];
    assert_eq!(religions, breakdown);
}

#[test]
fn metadata_hints_do_not_split_a_campaign() {
    let first = parse("arda-shahansha.eu4");
    let second = parse("arda-persia.eu4");
    assert_ne!(
        first.save().meta.campaign_id,
        second.save().meta.campaign_id
    );
    assert_eq!(
        analysis::extract(&first, String::from("a"))
            .unwrap()
            .descriptor
            .campaign_id,
        analysis::extract(&second, String::from("b"))
            .unwrap()
            .descriptor
            .campaign_id
    );
}

#[test]
fn an_upload_has_the_snapshot_of_its_file() {
    // The server keeps the file that the browser uploads, which the browser
    // compresses again.
    let data = crate::request("ita2_later.eu4");
    let stored = pdx_save_codec::Compression::new(data.clone())
        .unwrap()
        .compress()
        .unwrap();
    assert_ne!(stored, data);
    let observe = |data: &[u8]| {
        let out = Eu4Parser::new().with_hash(true).parse(data).unwrap();
        analysis::extract(&SaveQuery::from_save(out.save), out.hash.unwrap()).unwrap()
    };
    let file = observe(&data);
    let upload = observe(&stored);
    assert_eq!(upload.descriptor, file.descriptor);
    assert_eq!(upload.encode(), file.encode());
}

/// Spend only grows, so no use of any type goes down between two saves of a
/// lineage. A signed category that slipped into a use would. The 1.29 saves
/// have the old category layout, and the 1.35 saves the new one.
#[test]
fn no_mana_use_goes_down_between_saves() {
    let old = SAVES.map(|save| save.0);
    for saves in [&old[..], &["PREMADE1.eu4.zst", "PREMADE2.eu4"][..]] {
        let mut session = Session::<Eu4Analysis>::new();
        let mut tags = BTreeSet::new();
        let mut campaign = String::new();
        for name in saves {
            let observed = analysis::extract(&parse(name), String::from(*name)).unwrap();
            tags.extend(observed.payload().country_mana.keys().iter().copied());
            campaign = observed.descriptor.campaign_id.clone();
            session.append(0, &observed.encode(), usize::MAX).unwrap();
        }
        let view = View::select(session.store(), &campaign, &Selection::All);
        let mut compared = 0;
        for ty in [ManaType::Adm, ManaType::Dip, ManaType::Mil] {
            let Eu4Answer::ManaUses(lineages) = (Eu4Query::ManaUses {
                tags: tags.iter().copied().collect(),
                types: vec![ty],
            })
            .answer(&view) else {
                panic!("mana uses");
            };
            for lineage in lineages {
                let values: Vec<_> = lineage.values.iter().flatten().collect();
                for pair in values.windows(2) {
                    for (before, after) in pair[0].iter().zip(pair[1]) {
                        assert!(after >= before, "{saves:?} {ty:?} {:?}", lineage.lineage);
                        compared += 1;
                    }
                }
            }
        }
        assert!(compared > 1000, "{saves:?} {compared}");
    }
}

/// In the 1.35 layout, the uses are the viewer's named categories, and every
/// point spent but the two counters that go down, 36 and 37. In the 1.31 to
/// 1.34 layout, all but 37, the counter that goes down there.
#[test]
fn mana_of_newer_layout_saves_agrees_with_the_save() {
    for (name, minor, signed) in [
        ("PREMADE2.eu4", 35, &[36, 37][..]),
        ("patch132.eu4", 32, &[37][..]),
    ] {
        mana_agrees(name, minor, signed);
    }
}

fn mana_agrees(name: &str, minor: u16, signed: &[i32]) {
    let query = parse(name);
    assert_eq!(query.save().meta.savegame_version.second, minor);
    let observed = analysis::extract(&query, String::from(name)).unwrap();
    let payload = observed.payload();
    let mut checked = 0;
    for tag in payload.country_mana.keys() {
        let country = query.country(tag).unwrap();
        let row = payload.mana_row(tag).unwrap();
        let carried = payload.country_mana.columns();
        let pools = [ManaType::Adm, ManaType::Dip, ManaType::Mil].map(|ty| carried.pool(row, ty));
        assert_eq!(pools, country.powers, "{tag}");
        let named = query.country_mana_breakdown(country);
        for (ty, spent, named) in [
            (ManaType::Adm, &country.adm_spent_indexed, &named.adm),
            (ManaType::Dip, &country.dip_spent_indexed, &named.dip),
            (ManaType::Mil, &country.mil_spent_indexed, &named.mil),
        ] {
            let uses = carried.spent(row, ty);
            let expected = [
                named.advance_tech,
                named.buy_idea,
                named.boost_stab,
                named.develop_prov,
                named.make_province_core,
                peace(named),
                leaders(named, minor < 35),
            ];
            assert_eq!(uses[..7], expected, "{tag} {ty:?}");
            let total: i32 = spent
                .iter()
                .filter(|(index, _)| !signed.contains(index))
                .map(|(_, amount)| amount)
                .sum();
            assert_eq!(uses.iter().sum::<i32>(), total, "{tag} {ty:?}");
        }
        checked += 1;
    }
    assert!(checked > 20, "{checked}");
}

/// The viewer's named peace terms and war exhaustion.
fn peace(named: &eu4save::query::CountryManaSpend) -> i32 {
    named.demand_non_wargoal_prov + named.harsh_treatment + named.reduce_we + named.raise_war_taxes
}

/// The viewer's named leader, army and fleet actions, artillery barrage only
/// where it counts.
fn leaders(named: &eu4save::query::CountryManaSpend, artillery: bool) -> i32 {
    named.buy_general
        + named.buy_admiral
        + named.buy_conq
        + named.buy_explorer
        + named.create_leader
        + named.force_march
        + named.assault
        + named.seize_colony
        + named.burn_colony
        + named.attack_natives
        + named.scorch_earth
        + named.siege_sorties
        + named.naval_barrage
        + if artillery {
            named.artillery_barrage
        } else {
            0
        }
}
