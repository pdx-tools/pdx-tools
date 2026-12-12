use crate::parse;
use eu4game::{achievements::AchievementHunter, game::Game};
use eu4save::models::{CountryEvent, Eu4Save, TaxManpowerModifier, WarEvent};
use eu4save::{CountryTag, Encoding, Eu4Date, ProvinceId, query::Query};
use rstest::rstest;

fn completed(save: Eu4Save, encoding: Encoding) -> Option<Vec<i32>> {
    let game = Game::new(&save.meta.savegame_version);
    let query = Query::from_save(save);
    let hunter = AchievementHunter::new(encoding, &query, &game)?;
    let mut ids: Vec<_> = hunter
        .achievements()
        .iter()
        .filter(|x| x.completed())
        .map(|x| x.id)
        .collect();
    ids.sort_unstable();
    Some(ids)
}

#[rstest]
#[case("1.31.0.eu4", vec![])]
#[case("Anizah.eu4", vec![332])]
#[case("Basileus.eu4", vec![47, 10000])]
#[case("Bologna.eu4", vec![301])]
#[case("Dutch_WC.eu4", vec![47, 48, 69, 109])]
#[case("EmpireofMannEnd.eu4", vec![259])]
#[case("King_of_Africa.eu4", vec![42])]
#[case("Lippe.eu4", vec![306])]
#[case("SpaghettiWestern.eu4", vec![301])]
#[case("Stern_des_Sudens.eu4", vec![304])]
#[case("TaleOfTwo.eu4", vec![193])]
#[case("aq.eu4", vec![210])]
#[case("arda-persia.eu4", vec![89, 118])]
#[case("arda-shahansha.eu4", vec![89])]
#[case("cilli.eu4", vec![302])]
#[case("dracula3.eu4", vec![110])]
#[case("eat-your-greens.eu4", vec![275])]
#[case("gra.eu4", vec![64])]
#[case("kongo2.eu4", vec![42])]
#[case("naples.eu4", vec![198])]
#[case("nevers.eu4", vec![281])]
#[case("patch130.eu4", vec![])]
#[case("patch132.eu4", vec![])]
#[case("riga-terra-mariana.eu4", vec![160])]
#[case("riga.eu4", vec![160, 344])]
#[case("rummy3.eu4", vec![242])]
#[case("sis.eu4", vec![277])]
#[case("switzer_godtier.eu4", vec![300])]
#[case("tartar-gold.eu4", vec![208])]
#[case("tartartar.eu4", vec![159])]
#[case("three_mountains.eu4", vec![47, 49, 109, 150])]
#[case("tryone.eu4", vec![55])]
fn completed_achievements(#[case] name: &str, #[case] expected: Vec<i32>) {
    let out = parse(name);
    assert_eq!(completed(out.save, out.encoding), Some(expected));
}

#[test]
fn eligibility_gates() {
    type Edit = fn(&mut Eu4Save);
    let out = parse("kandy2.bin.eu4");
    let edited = |edit: Edit| {
        let mut save = out.save.clone();
        edit(&mut save);
        completed(save, out.encoding)
    };
    assert!(edited(|_| {}).is_some());
    assert_eq!(completed(out.save.clone(), Encoding::Text), None);

    let gates: [(&str, Edit); 10] = [
        ("ironman", |s| s.meta.is_ironman = false),
        ("multiplayer", |s| s.meta.multiplayer = true),
        ("observer", |s| s.meta.not_observer = false),
        ("achievement_ok", |s| s.game.achievement_ok = false),
        ("second human", |s| {
            let (_, country) = s.game.countries.iter_mut().find(|(_, c)| !c.human).unwrap();
            country.human = true;
        }),
        ("tax and manpower", |s| {
            s.game.gameplay_settings.options.tax_manpower_modifier = TaxManpowerModifier::Equal
        }),
        ("random new world", |s| s.meta.is_random_new_world = true),
        ("province count", |s| {
            s.game.provinces.remove(&ProvinceId::new(1));
        }),
        ("future country history", |s| {
            let date = s.meta.date.add_days(1);
            let history = &mut s.game.countries[0].1.history.events;
            history.push((date, CountryEvent::Capital(ProvinceId::new(1))));
        }),
        ("future war history", |s| {
            let date = s.meta.date.add_days(1);
            let history = &mut s.game.previous_wars[0].history.events;
            history.push((date, WarEvent::AddAttacker(s.game.countries[0].0)));
        }),
    ];
    let eligible: Vec<_> = gates
        .iter()
        .filter(|(_, edit)| edited(*edit).is_some())
        .map(|(name, _)| *name)
        .collect();
    assert_eq!(eligible, Vec::<&str>::new());
}

#[rstest]
#[case::empire_of_mann("EmpireofMannEnd.eu4", 259, 12)]
#[case::eat_your_greens("eat-your-greens.eu4", 275, 417)]
#[case::true_heir_of_timur("sis.eu4", 277, 563)]
fn tributary_provinces_do_not_count(#[case] name: &str, #[case] id: i32, #[case] province: u16) {
    let out = parse(name);
    let subject = CountryTag::new(*b"SCO");
    let completes = |tribute_type| {
        let mut save = out.save.clone();
        for (tag, country) in &mut save.game.countries {
            if *tag == save.meta.player {
                country.subjects.push(subject);
            } else if *tag == subject {
                country.tribute_type = tribute_type;
            }
        }
        let prov = save.game.provinces.get_mut(&ProvinceId::new(province));
        prov.unwrap().owner = Some(subject);
        completed(save, out.encoding).unwrap().contains(&id)
    };
    assert_eq!([None, Some(0)].map(completes), [true, false]);
}

#[test]
fn world_conqueror_counts_subjects_of_vassals() {
    let out = parse("Bologna.eu4");
    let (vassal, colony) = (CountryTag::new(*b"SCO"), CountryTag::new(*b"C01"));
    let completes = |tribute_type| {
        let mut save = out.save.clone();
        let player = save.meta.player;
        for prov in save.game.provinces.values_mut() {
            prov.owner = prov.owner.map(|_| player);
        }
        let prov = save.game.provinces.get_mut(&ProvinceId::new(1));
        prov.unwrap().owner = Some(colony);
        for (tag, country) in &mut save.game.countries {
            if *tag == player {
                country.subjects.push(vassal);
            } else if *tag == vassal {
                country.subjects.push(colony);
                country.tribute_type = tribute_type;
            }
        }
        completed(save, out.encoding).unwrap().contains(&48)
    };
    assert_eq!([None, Some(0)].map(completes), [true, false]);
}

#[test]
fn tatarstan_requires_every_tartar_province() {
    let mut out = parse("tartartar.eu4");
    let provinces = out.save.game.provinces.values_mut();
    let crimean = provinces.filter(|x| x.culture.as_deref() == Some("crimean"));
    crimean.last().unwrap().owner = Some(CountryTag::new(*b"MOS"));
    assert!(!completed(out.save, out.encoding).unwrap().contains(&159));
}

#[test]
fn rise_of_the_white_sheep_ends_in_1478() {
    let mut out = parse("aq.eu4");
    out.save.meta.date = Eu4Date::from_ymd(1478, 1, 1);
    assert_eq!(completed(out.save, out.encoding), Some(vec![]));
}
