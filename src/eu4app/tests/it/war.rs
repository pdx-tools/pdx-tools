use crate::{parse, workspace};
use eu4app::{
    AiTagsState, CountryHistoryEventKind, CountryWar, Eu4Workspace, ProvinceConquer, TagFilter,
    TagsState, WarInfo, WarOutcome, WarParticipant,
};
use eu4save::{
    CountryTag, Eu4Date, ProvinceId,
    models::{ProvinceEvent, WarEvent},
};
use std::collections::HashSet;

#[test]
fn participation_shares_per_side() {
    if crate::skip_without_assets() {
        return;
    }
    let out = parse("Basileus.eu4");
    let mut save = out.save.clone();
    let name = save.game.previous_wars[0].name.clone();
    for participant in &mut save.game.previous_wars[0].participants {
        participant.value = 0.0;
    }

    let ws = Eu4Workspace::embedded(out.save, out.encoding);
    let filter = TagFilter {
        players: TagsState::All,
        ai: AiTagsState::All,
        include: Vec::new(),
        exclude: Vec::new(),
        include_subjects: false,
    };
    let wars = ws.wars(&filter);
    assert!(wars.len() > 1000);
    for war in &wars {
        for side in [&war.attackers, &war.defenders] {
            let total: f64 = side.members.iter().map(|x| x.participation_percent).sum();
            let none = side.members.iter().all(|x| x.participation == 0.0);
            assert!(
                (total - 1.0).abs() < 1e-9 || (none && total == 0.0),
                "{}",
                war.name
            );
            assert!(
                side.members
                    .iter()
                    .any(|x| x.country.tag == side.original.tag),
                "{}",
                war.name
            );
        }
    }

    let shares = |war: WarInfo| {
        let members = war
            .attackers
            .members
            .into_iter()
            .chain(war.defenders.members);
        members.map(|x| x.participation_percent).collect::<Vec<_>>()
    };
    assert!(shares(ws.war(&name).unwrap()).iter().all(|x| *x > 0.0));
    let edited = Eu4Workspace::embedded(save, out.encoding);
    assert!(shares(edited.war(&name).unwrap()).iter().all(|x| *x == 0.0));
}

#[test]
fn country_casualties_follow_tag_switches_and_active_wars() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("Basileus.eu4");
    let filter = TagFilter {
        players: TagsState::All,
        ai: AiTagsState::All,
        include: Vec::new(),
        exclude: Vec::new(),
        include_subjects: false,
    };

    let active = ws.wars(&filter).into_iter().find(|x| x.end_date.is_none());
    let active = active.expect("an active war");
    let breakdown = ws.country_casualties(active.attackers.original.tag);
    let listed = breakdown.iter().find(|x| x.war == active.name).unwrap();
    assert_eq!((listed.start, listed.end), (active.start_date, None));
    assert_eq!(ws.war(&active.name).unwrap().outcome, None);

    // The player was BYZ until forming ROM in 1782. Its BYZ wars count, and
    // never beyond its lifetime ledger.
    let rom = "ROM".parse().unwrap();
    let breakdown = ws.country_casualties(rom);
    let switch = eu4save::Eu4Date::from_ymd(1782, 10, 3);
    assert!(breakdown.iter().any(|x| x.end.is_some_and(|d| d < switch)));

    let ledger = ws.war_losses(&filter).into_iter().find(|x| x.tag == rom);
    let ledger = ledger.unwrap().losses;
    for (slot, lifetime) in ledger.into_iter().enumerate() {
        let wars: u32 = breakdown.iter().map(|x| x.losses[slot]).sum();
        assert!(wars <= lifetime, "slot {slot}: {wars} > {lifetime}");
    }
}

#[test]
fn province_changes_at_each_peace() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("Basileus.eu4");
    let war = "Bohemian Conquest of Pozsony";
    let changes = |x: &[ProvinceConquer]| {
        let mut result = x
            .iter()
            .map(|x| {
                (
                    x.province_id.as_u16(),
                    x.from.tag.to_string(),
                    x.to.tag.to_string(),
                )
            })
            .collect::<Vec<_>>();
        result.sort();
        result
    };
    let change = |id: u16, from: &str, to: &str| (id, from.to_string(), to.to_string());

    // Byzantium (now Rome) took 1826 when it made peace with Hungary, before
    // Bohemia did. Country history recorded only Bohemia's gains.
    let hun_to_boh = [135, 154, 1772, 4236].map(|id| change(id, "HUN", "BOH"));
    let mut expected = hun_to_boh.to_vec();
    expected.insert(3, change(1826, "HUN", "BYZ"));
    let info = ws.war(war).unwrap();
    assert_eq!(changes(&info.province_changes), expected);
    // Bohemia attacked and took its provinces at the peace
    assert_eq!(info.attackers.original.tag.to_string(), "BOH");
    assert_eq!(info.outcome, Some(WarOutcome::AttackerWon));

    // A country's history cards for a war: where it joined, and its peace
    let cards = |tag: &[u8; 3], war: &str| {
        let country = ws.query().save_country(&CountryTag::new(*tag)).unwrap();
        let history = ws.country_history(country).unwrap();
        let mut start = None;
        let mut end = None;
        for event in history.data.into_iter().flat_map(|year| year.events) {
            match event.event {
                CountryHistoryEventKind::WarStart(x) if x.war == war => start = Some(x),
                CountryHistoryEventKind::WarEnd(x) if x.war == war => end = Some((event.date, x)),
                _ => {}
            }
        }
        (start, end.unwrap())
    };

    // Bohemia's peace ended the war. Its side leads with it, then its allies
    // by their part in the war.
    let (start, (date, end)) = cards(b"BOH", war);
    let attackers = start
        .unwrap()
        .attackers
        .into_iter()
        .map(|x| x.tag.to_string());
    assert_eq!(
        attackers.collect::<Vec<_>>(),
        ["BOH", "BYZ", "NUM", "GEO", "SYR"]
    );
    assert_eq!(
        (end.war_end, end.outcome),
        (Some(date), Some(WarOutcome::AttackerWon))
    );
    assert_eq!(changes(&end.province_gains), hun_to_boh);

    // Byzantium's separate peace came before the war's end
    let (_, (date, separate)) = cards(b"ROM", war);
    assert_eq!(date, Eu4Date::from_ymd(1549, 4, 22));
    assert!(separate.war_end.is_some_and(|x| x > date));
    assert_eq!(
        changes(&separate.province_gains),
        [change(1826, "HUN", "BYZ")]
    );

    // Britain ceded London, which it has held since it was England
    let war = "Byzantine-British Imperialist War";
    let london = change(236, "GBR", "BYZ");
    assert!(changes(&ws.war(war).unwrap().province_changes).contains(&london));
    let (_, (_, end)) = cards(b"ROM", war);
    assert!(changes(&end.province_gains).contains(&london));

    // Lüneburg was still in the Vogtland war, whose peace ended it for all
    let (_, (date, end)) = cards(b"LUN", "Bohemian Conquest of Vogtland");
    assert_eq!(end.war_end, Some(date));

    // Shirvan left a war that goes on
    let (_, (_, end)) = cards(b"SRV", "2nd Iraqi Purge of Shirvani Heresy");
    assert_eq!(end.war_end, None);
}

#[test]
fn province_changes_between_a_country_and_its_released_old_tag() {
    if crate::skip_without_assets() {
        return;
    }
    // Britain was England until 1528. Put a released England in Poland's place
    // in a war against it, and give England a province that Britain ceded
    let mut out = parse("Basileus.eu4");
    let name = "Byzantine-British Imperialist War";
    let (eng, pol) = (CountryTag::new(*b"ENG"), CountryTag::new(*b"POL"));
    let game = &mut out.save.game;
    let war = game.previous_wars.iter_mut().find(|x| x.name == name);
    let war = war.unwrap();
    for participant in war.participants.iter_mut().filter(|x| x.tag == pol) {
        participant.tag = eng;
    }
    for (_, event) in &mut war.history.events {
        match event {
            WarEvent::AddAttacker(x) | WarEvent::RemoveAttacker(x) if *x == pol => *x = eng,
            _ => {}
        }
    }
    let peace = Eu4Date::from_ymd(1726, 7, 22);
    let ceded = game.provinces.get_mut(&ProvinceId::from(168)).unwrap();
    for (date, event) in &mut ceded.history.events {
        match event {
            ProvinceEvent::Owner(x) if *date == peace => *x = eng,
            _ => {}
        }
    }

    let ws = Eu4Workspace::embedded(out.save, out.encoding);
    let changes = ws.war(name).unwrap().province_changes;
    let ceded = changes.iter().find(|x| x.province_id.as_u16() == 168);
    let ceded = ceded.map(|x| (x.from.tag, x.to.tag));
    assert_eq!(ceded, Some((CountryTag::new(*b"GBR"), eng)));
}

#[test]
fn fort_falls_explain_occupied_forts() {
    for name in ["ita1.eu4", "tartartar.eu4"] {
        let ws = workspace(name);
        let game = &ws.query().save().game;

        let (mut occupied, mut held) = (0, 0);
        for war in &game.active_wars {
            let war = ws.war(&war.name).unwrap();
            let side = |tag| {
                let fighting = |x: &WarParticipant| x.country.tag == tag && x.exited.is_none();
                let attacking = war.attackers.members.iter().any(fighting);
                let defending = war.defenders.members.iter().any(fighting);
                (attacking || defending).then_some(attacking)
            };

            // Forts and capitals occupied across the front today, read from
            // the live map rather than history, are exactly the occupations
            // that the latest fall of their province explains
            for (id, province) in &game.provinces {
                let (Some(owner), Some(controller)) = (province.owner, province.controller) else {
                    continue;
                };
                let buildings = &province.buildings;
                let fort = buildings.iter().any(|(k, &v)| v && k.starts_with("fort_"));
                let capital = ws.query().country(&owner).is_some_and(|x| x.capital == *id);
                let crossed = side(owner).is_some_and(|x| side(controller) == Some(!x));
                let latest = war.fort_falls.iter().rfind(|x| x.province_id == *id);
                let holds =
                    controller != owner && latest.is_some_and(|x| x.taken_by.tag == controller);
                if crossed && (fort || capital) {
                    occupied += 1;
                    assert!(holds, "{} in {}", province.name, war.name);
                }
                if holds {
                    held += 1;
                    assert!(fort || capital, "{} in {}", province.name, war.name);
                }
            }
        }
        assert!(occupied > 0 && held > 0, "{name}");
    }
}

#[test]
fn fort_falls_cross_sides_while_both_fight() {
    for name in ["ita1.eu4", "tartartar.eu4"] {
        let ws = workspace(name);
        let game = &ws.query().save().game;
        let active = game.active_wars.iter().map(|x| (&x.name, &x.history));
        let previous = game.previous_wars.iter().map(|x| (&x.name, &x.history));
        let mut seen = HashSet::new();
        let mut falls = 0;
        for (war, history) in active.chain(previous).filter(|(x, _)| seen.insert(*x)) {
            // A country fights on a side from the day it's added until the
            // day it's removed, which is its peace
            let side = |tag, date| {
                let events = history.events.iter().take_while(|(d, _)| *d <= date);
                let membership = events.filter_map(|(_, x)| match x {
                    WarEvent::AddAttacker(x) if *x == tag => Some(Some(true)),
                    WarEvent::AddDefender(x) if *x == tag => Some(Some(false)),
                    WarEvent::RemoveAttacker(x) | WarEvent::RemoveDefender(x) if *x == tag => {
                        Some(None)
                    }
                    _ => None,
                });
                membership.last().flatten()
            };

            for fall in ws.war(war).unwrap().fort_falls {
                falls += 1;
                let by = side(fall.taken_by.tag, fall.date);
                let from = side(fall.taken_from.tag, fall.date);
                assert!(by.is_some() && from == by.map(|x| !x), "{fall:?} in {war}");
            }
        }
        assert!(falls > 0, "{name}");
    }
}

#[test]
fn fort_fall_goes_to_the_days_last_controller() {
    // Mahikantha's history lists Delhi, then its ally Gujarat, as controller
    // on the day Idar lost it
    let ws = workspace("ita1.eu4");
    let war = ws.war("Gujarati Jihad against Marwar").unwrap();
    let falls = war
        .fort_falls
        .iter()
        .filter(|x| x.province_id.as_u16() == 4480);
    let falls = falls
        .map(|x| (x.date, x.taken_from.tag, x.taken_by.tag))
        .collect::<Vec<_>>();
    let expected = (
        eu4save::Eu4Date::from_ymd(1583, 11, 16),
        CountryTag::new(*b"IDR"),
        CountryTag::new(*b"GUJ"),
    );
    assert_eq!(falls, [expected]);
}

#[test]
fn fort_fall_matches_a_member_by_a_later_tag() {
    // Roma's history names Byzantium's recapture by ROM, the tag it took in
    // 1782, while the war lists it as BYZ
    let ws = workspace("Basileus.eu4");
    let war = ws.war("War of the Protestant League").unwrap();
    let date = eu4save::Eu4Date::from_ymd(1557, 6, 14);
    let roma = war
        .fort_falls
        .iter()
        .filter(|x| x.province_id.as_u16() == 118);
    let fall = roma.clone().find(|x| x.date == date).unwrap();
    let tags = (fall.taken_from.tag, fall.taken_by.tag);
    assert_eq!(tags, (CountryTag::new(*b"PAL"), CountryTag::new(*b"BYZ")));
    // The Palatinate took Byzantium's Roma on 1557-05-08, which Byzantium retook
    let taken = eu4save::Eu4Date::from_ymd(1557, 5, 8);
    let retaken = roma.map(|x| (x.date, x.retaken)).collect::<Vec<_>>();
    assert_eq!(retaken[..2], [(taken, false), (date, true)]);
}

#[test]
fn fort_fall_follows_a_peace_that_gave_the_fort_back() {
    if crate::skip_without_assets() {
        return;
    }
    // Quito occupied Chimu's Tucume in 1476 and 1506, and each peace gave it
    // back without a record. Cusco then took it from Chimu, not Quito.
    let ws = workspace("Basileus.eu4");
    let war = ws.war("Cuscoan Conquest of Tucume").unwrap();
    let falls = war
        .fort_falls
        .iter()
        .filter(|x| x.province_id.as_u16() == 2822);
    let falls = falls
        .map(|x| (x.date, x.taken_from.tag, x.taken_by.tag))
        .collect::<Vec<_>>();
    let expected = (
        Eu4Date::from_ymd(1585, 9, 22),
        CountryTag::new(*b"CHM"),
        CountryTag::new(*b"CSU"),
    );
    assert_eq!(falls, [expected]);
}

#[test]
fn fort_fall_from_rebels_is_a_fall_from_their_nation() {
    if crate::skip_without_assets() {
        return;
    }
    // Rebels held Lithuania's Smolensk when Muscovy took it, so Lithuania
    // lost it as the map shows
    let ws = workspace("ita1.eu4");
    let war = ws.war("Muscovite Conquest of Toropecas").unwrap();
    let falls = war
        .fort_falls
        .iter()
        .filter(|x| x.province_id.as_u16() == 293);
    let falls = falls
        .map(|x| (x.date, x.taken_from.tag, x.taken_by.tag))
        .collect::<Vec<_>>();
    let expected = (
        Eu4Date::from_ymd(1497, 3, 30),
        CountryTag::new(*b"LIT"),
        CountryTag::new(*b"MOS"),
    );
    assert_eq!(falls, [expected]);
}

/// A country's wars are the World › Wars table's, also those it fought
/// under its former tag: Milan's, before it formed Italy. The Ottomans'
/// leave out the Crusade of Varna, a war of the history before 1444 that the
/// game closes on the start day.
#[test]
fn a_countrys_wars_follow_it_through_its_tags() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = crate::workspace("ita2_later13.eu4");
    let table = |tag| {
        let filter = TagFilter {
            players: TagsState::None,
            ai: AiTagsState::None,
            include: vec![tag],
            exclude: Vec::new(),
            include_subjects: false,
        };
        let mut names: Vec<_> = ws.wars(&filter).into_iter().map(|war| war.name).collect();
        names.sort_unstable();
        names
    };
    let names = |wars: &[CountryWar]| {
        let mut names: Vec<_> = wars.iter().map(|war| war.name.clone()).collect();
        names.sort_unstable();
        names
    };

    let ottomans = "TUR".parse().unwrap();
    let wars = ws.country_wars(ottomans);
    assert_eq!(names(&wars), table(ottomans));
    assert!(!wars.is_empty());

    let italy = "ITA".parse().unwrap();
    let wars = ws.country_wars(italy);
    let names = names(&wars);
    assert_eq!(names, table(italy));
    assert!(
        names
            .iter()
            .any(|name| name == "Milanese Conquest of Genoa")
    );
    // Augsburg declared the one war Milan defended.
    let defended: Vec<_> = wars.iter().filter(|war| war.defender).collect();
    assert_eq!(
        defended,
        [&CountryWar {
            name: String::from("Augsburgian-Milanese Punitive War"),
            tag: "MLO".parse().unwrap(),
            joined: Eu4Date::from_ymd(1495, 7, 10),
            exited: Some(Eu4Date::from_ymd(1499, 3, 20)),
            defender: true,
            men_lost: 74_201,
        }]
    );
}
