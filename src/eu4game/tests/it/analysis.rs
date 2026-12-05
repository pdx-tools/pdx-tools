use campaign_analysis::{History, Query, Selection, Session, View};
use eu4game::analysis::{self, CountryDimension, CountryMetric, Eu4Analysis, Eu4Answer, Eu4Query};
use eu4save::query::Query as SaveQuery;
use eu4save::{CountryTag, ProvinceId};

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
            italy_development
        );
        assert_eq!(
            observed.payload().countries.columns().max_manpower.get(row),
            Some(Some(query.country(&italy).unwrap().max_manpower))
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

    let development: Vec<_> = SAVES.iter().map(|save| Some(save.4)).collect();
    let Eu4Answer::CountrySeries(series) = (Eu4Query::CountrySeries {
        tags: vec![italy],
        metric: CountryMetric::ProvinceDevelopment,
    })
    .answer(&view) else {
        panic!("country series");
    };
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
