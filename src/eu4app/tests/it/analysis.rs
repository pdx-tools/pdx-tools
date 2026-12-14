use campaign_analysis::{Observation, Query, Selection, Session, View};
use eu4app::analysis::{
    self, CountryMetric, Eu4Analysis, Eu4Answer, Eu4Query, LineageCell, ManaType,
};
use eu4app::{AiTagsState, TagFilter, TagsState};
use eu4game::shared::Eu4Parser;
use eu4save::models::Eu4Save;
use eu4save::query::Query as SaveQuery;
use eu4save::{CountryTag, ProvinceId};
use std::collections::BTreeSet;
use std::sync::LazyLock;

/// A save, its date, world development, and Italy's provinces, development
/// and men lost in its lifetime, in thousands, in battle and to attrition.
type Save = (&'static str, &'static str, f64, f64, f64, f32);

const SAVES: [Save; 3] = [
    ("ita2.eu4", "1528-07-01", 19311.0, 196.0, 383.0, 181.834),
    (
        "ita2_later.eu4",
        "1528-08-01",
        19316.0,
        196.0,
        383.0,
        181.834,
    ),
    // 250,205 in battle and 69,388 to attrition.
    (
        "ita2_later13.eu4",
        "1547-03-05",
        19888.0,
        198.0,
        583.0,
        319.593,
    ),
];

const ITALY: [u16; 7] = [101, 104, 112, 116, 117, 118, 121];

/// Italy's regiments in each save, all at full strength.
const ITALY_ARMY: [f32; 3] = [38.0, 38.0, 56.0];

fn parse(name: &str) -> SaveQuery {
    SaveQuery::from_save(crate::parse(name).save)
}

/// The saves of `SAVES`, parsed once for every test.
static ITA2: LazyLock<Vec<Eu4Save>> =
    LazyLock::new(|| SAVES.map(|save| crate::parse(save.0).save).into());

/// Each save of `SAVES` and its snapshot.
fn ita2() -> Vec<(SaveQuery, Observation<Eu4Analysis>)> {
    SAVES
        .iter()
        .zip(ITA2.iter())
        .map(|(&(name, ..), save)| {
            let query = SaveQuery::from_save(save.clone());
            let observed = analysis::extract(&query, String::from(name)).unwrap();
            (query, observed)
        })
        .collect()
}

/// A session of the snapshots, read in the binary form that JavaScript
/// moves, and their one campaign.
fn session<'a>(
    snapshots: impl IntoIterator<Item = &'a Observation<Eu4Analysis>>,
) -> (Session<Eu4Analysis>, String) {
    let mut session = Session::<Eu4Analysis>::new();
    let mut campaign = String::new();
    for observed in snapshots {
        session
            .append(0, &observed.encode(), usize::MAX, None)
            .unwrap();
        let id = &observed.descriptor.campaign_id;
        assert!(campaign.is_empty() || &campaign == id, "{campaign} {id}");
        campaign.clone_from(id);
    }
    (session, campaign)
}

#[test]
fn observations_agree_with_the_parsed_save() {
    if crate::skip_without_assets() {
        return;
    }
    let italy = CountryTag::new(*b"ITA");
    let saves = ita2();
    for (
        ((name, date, total, italy_provinces, italy_development, men_lost), army),
        (query, observed),
    ) in SAVES.into_iter().zip(ITALY_ARMY).zip(&saves)
    {
        assert_eq!(
            campaign_analysis::Descriptor::new(observed.descriptor.clone(), ())
                .derived
                .date,
            date
        );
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
        assert_eq!(columns.army_size.get(row), Some(Some(army)), "{name}");
        assert_eq!(columns.men_lost.get(row), Some(Some(men_lost)), "{name}");
        // Autonomy-adjusted development is the figure Country Details shows.
        assert_eq!(
            columns.autonomy_development.get(row),
            Some(Some(country.development)),
            "{name}"
        );

        // 1.29 counts category 38 signed. Only some countries carry mana.
        mana_agrees(query, observed, &[38]);
        assert!(
            observed.payload().country_mana.len() < observed.payload().countries.len(),
            "{name}"
        );

        // The player's rivals carry mana.
        assert!(!country.rivals.is_empty(), "{name}");
        for rival in &country.rivals {
            assert!(
                observed.payload().mana_row(&rival.country).is_some(),
                "{name} {}",
                rival.country
            );
        }

        let mut provinces_total = 0.0;
        for id in ITALY {
            let row = observed
                .payload()
                .provinces
                .row(&ProvinceId::new(id))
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
    }

    let (session, campaign) = session(saves.iter().map(|(_, observed)| observed));
    assert_eq!(session.memory().layouts, 3);

    let view = View::select(session.store(), &campaign, &Selection::All);
    let values = |query: Eu4Query| {
        let Eu4Answer::WorldDevelopment(values) = query.answer(&view) else {
            panic!("values");
        };
        values
    };
    let expected = |pick: fn(&Save) -> f64| {
        SAVES
            .iter()
            .map(|save| Some(pick(save)))
            .collect::<Vec<_>>()
    };
    assert_eq!(values(Eu4Query::WorldDevelopment), expected(|save| save.2));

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
}

#[test]
fn metadata_hints_do_not_split_a_campaign() {
    if crate::skip_without_assets() {
        return;
    }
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
    if crate::skip_without_assets() {
        return;
    }
    // The server keeps the file that the browser uploads, which the browser
    // compresses again.
    let data = crate::read("ita2_later.eu4");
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
    if crate::skip_without_assets() {
        return;
    }
    let old: Vec<_> = ita2().into_iter().map(|(_, observed)| observed).collect();
    let new: Vec<_> = ["PREMADE1.eu4.zst", "PREMADE2.eu4"]
        .map(|name| analysis::extract(&parse(name), String::from(name)).unwrap())
        .into();
    for (layout, snapshots) in [("1.29", old), ("1.35", new)] {
        let (session, campaign) = session(&snapshots);
        let view = View::select(session.store(), &campaign, &Selection::All);
        let tags: BTreeSet<_> = snapshots
            .iter()
            .flat_map(|x| x.payload().country_mana.keys().iter().copied())
            .collect();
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
                        assert!(after >= before, "{layout} {ty:?} {:?}", lineage.lineage);
                        compared += 1;
                    }
                }
            }
        }
        assert!(compared > 1000, "{layout} {compared}");
    }
}

/// In the 1.35 layout, the uses are the viewer's named categories, and every
/// point spent but the two counters that go down, 36 and 37. In the 1.31 to
/// 1.34 layout, all but 37, the counter that goes down there.
#[test]
fn mana_of_newer_layout_saves_agrees_with_the_save() {
    if crate::skip_without_assets() {
        return;
    }
    for (name, minor, signed) in [
        ("PREMADE2.eu4", 35, &[36, 37][..]),
        ("patch132.eu4", 32, &[37][..]),
    ] {
        let query = parse(name);
        assert_eq!(query.save().meta.savegame_version.second, minor);
        let observed = analysis::extract(&query, String::from(name)).unwrap();
        mana_agrees(&query, &observed, signed);
    }
}

/// Each country's mana is the save's: its pools, and each use the sum of the
/// categories that the viewer's mana breakdown names. Every point spent is in
/// a use, but for the `signed` categories.
fn mana_agrees(query: &SaveQuery, observed: &Observation<Eu4Analysis>, signed: &[i32]) {
    let minor = query.save().meta.savegame_version.second;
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

/// The runs of a lineage's provinces give each one's owner and development
/// in every save. Milan formed Italy before these saves.
#[test]
fn province_runs_agree_with_the_parsed_saves() {
    if crate::skip_without_assets() {
        return;
    }
    let italy = CountryTag::new(*b"ITA");
    let snapshots = ita2();
    let saves: Vec<_> = snapshots.iter().map(|(query, _)| query).collect();
    let (session, campaign) = session(snapshots.iter().map(|(_, observed)| observed));
    let view = View::select(session.store(), &campaign, &Selection::All);
    let Eu4Answer::ProvinceRuns(lineages) =
        (Eu4Query::ProvinceRuns { tags: vec![italy] }).answer(&view)
    else {
        panic!("province runs");
    };
    let [lineage] = lineages.as_slice() else {
        panic!("one lineage: {lineages:?}");
    };

    let owned: BTreeSet<_> = saves
        .iter()
        .flat_map(|save| &save.save().game.provinces)
        .filter(|(_, province)| province.owner == Some(italy))
        .map(|(id, _)| *id)
        .collect();
    let listed: BTreeSet<_> = lineage.provinces.iter().map(|x| x.id).collect();
    assert_eq!(listed, owned);
    for province in &lineage.provinces {
        for pair in province.runs.windows(2) {
            assert_ne!(
                (pair[0].owner, pair[0].development),
                (pair[1].owner, pair[1].development),
                "{:?}",
                province.id
            );
        }
        for (i, save) in saves.iter().enumerate() {
            let run = province.runs.iter().rfind(|run| run.from <= i).unwrap();
            let saved = &save.save().game.provinces[&province.id];
            assert_eq!(run.owner, saved.owner, "{:?} {i}", province.id);
            assert_eq!(
                run.held,
                saved.owner == Some(italy),
                "{:?} {i}",
                province.id
            );
            assert_eq!(
                run.development,
                Some(f64::from(analysis::province_development(saved))),
                "{:?} {i}",
                province.id
            );
        }
    }

    // Change counts only while held. Nice lost a point under Savoy before
    // Italy took it, so its hold starts at 9; Roma grew 28 to 30 under Italy.
    let runs = |id: u16| {
        let province = lineage
            .provinces
            .iter()
            .find(|x| x.id == ProvinceId::new(id));
        province
            .unwrap()
            .runs
            .iter()
            .map(|run| {
                (
                    run.from,
                    run.owner.unwrap().to_string(),
                    run.held,
                    run.development.unwrap(),
                )
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(
        runs(102),
        [(0, "SAV".into(), false, 10.0), (2, "ITA".into(), true, 9.0)]
    );
    assert_eq!(
        runs(118),
        [(0, "ITA".into(), true, 28.0), (2, "ITA".into(), true, 30.0)]
    );
}

/// Ships are the Health Heatmap's, which counts each kind of ship from the
/// game's unit data. The save has ships of every kind.
#[test]
fn ships_are_the_health_heatmaps() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = crate::workspace("PREMADE2.eu4");
    let observed = analysis::extract(ws.query(), String::from("PREMADE2.eu4")).unwrap();
    let payload = observed.payload();
    let columns = payload.countries.columns();
    let filter = TagFilter {
        players: TagsState::All,
        ai: AiTagsState::Great,
        include: Vec::new(),
        exclude: Vec::new(),
        include_subjects: false,
    };
    let health = ws.health(&filter).data;
    assert!(health.len() > 10, "{}", health.len());
    let mut kinds = [0; 4];
    for country in &health {
        let row = payload.country_offset(&country.tag).unwrap();
        assert_eq!(
            columns.ships.get(row),
            Some(Some(country.ships.value)),
            "{}",
            country.tag
        );
        let forces = &country.armed_forces;
        for (kind, count) in kinds.iter_mut().zip([
            forces.heavy_ship_units,
            forces.light_ship_units,
            forces.galley_units,
            forces.transport_units,
        ]) {
            *kind += count;
        }
    }
    assert!(kinds.iter().all(|&count| count > 0), "{kinds:?}");
}

/// The men a country lost never go down from one save to a later one, and
/// are at least what the save's war records say it lost on land.
#[test]
fn men_lost_only_grow_and_hold_the_wars_losses() {
    if crate::skip_without_assets() {
        return;
    }
    let saves = ita2();
    let mut tags = BTreeSet::new();
    for ((name, ..), (query, observed)) in SAVES.iter().zip(&saves) {
        tags.extend(observed.payload().countries.keys().iter().copied());

        // Each war keeps what a participant lost, apart from the country's
        // lifetime counters. A country that died in a tag switch is left
        // out: its counters went on with the new tag.
        let game = &query.save().game;
        let records = game
            .previous_wars
            .iter()
            .flat_map(|war| &war.participants)
            .chain(game.active_wars.iter().flat_map(|war| &war.participants));
        let mut in_wars = std::collections::HashMap::<CountryTag, i64>::new();
        for participant in records {
            // Infantry, cavalry and artillery, each in battle, to attrition
            // and one member the game leaves empty.
            let land = &participant.losses.members[..9];
            *in_wars.entry(participant.tag).or_default() +=
                land.iter().map(|&x| i64::from(x)).sum::<i64>();
        }
        let payload = observed.payload();
        let columns = payload.countries.columns();
        let mut alive = 0;
        for (tag, country) in &game.countries {
            if country.num_of_cities == 0 {
                continue;
            }
            alive += 1;
            let row = payload.country_offset(tag).unwrap();
            let men_lost = f64::from(columns.men_lost.get(row).flatten().unwrap()) * 1000.0;
            let in_wars = in_wars.get(tag).copied().unwrap_or(0);
            assert!(
                men_lost + 0.5 >= in_wars as f64,
                "{name} {tag} {men_lost} {in_wars}"
            );
        }
        assert!(alive > 250, "{name} {alive}");
    }
    let (session, campaign) = session(saves.iter().map(|(_, observed)| observed));
    let view = View::select(session.store(), &campaign, &Selection::All);
    let Eu4Answer::CountrySeries(series) = (Eu4Query::CountrySeries {
        tags: tags.into_iter().collect(),
        metric: CountryMetric::MenLost,
    })
    .answer(&view) else {
        panic!("country series");
    };
    let (mut compared, mut grew) = (0, 0);
    for lineage in &series {
        let values: Vec<_> = lineage
            .values
            .iter()
            .flatten()
            .filter_map(|cell| match cell {
                LineageCell::Value { value, .. } => Some(*value),
                LineageCell::NoRecord { .. } => None,
            })
            .collect();
        for pair in values.windows(2) {
            assert!(pair[1] >= pair[0], "{:?} {pair:?}", lineage.lineage);
            compared += 1;
            grew += usize::from(pair[1] > pair[0]);
        }
    }
    assert!(compared > 500 && grew > 100, "{compared} {grew}");
}
