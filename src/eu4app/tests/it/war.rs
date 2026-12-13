use crate::{parse, workspace};
use eu4app::{
    AiTagsState, CountryHistoryEventKind, Eu4Workspace, ProvinceConquer, TagFilter, TagsState,
    WarInfo,
};
use eu4save::CountryTag;

#[test]
fn participation_shares_per_side() {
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
    assert_eq!(changes(&ws.war(war).unwrap().province_changes), expected);

    let gains = |tag: &[u8; 3]| {
        let country = ws.query().save_country(&CountryTag::new(*tag)).unwrap();
        let history = ws.country_history(country).unwrap();
        let end = history
            .data
            .iter()
            .flat_map(|year| &year.events)
            .find_map(|x| match &x.event {
                CountryHistoryEventKind::WarEnd(end) if end.war == war => Some(end),
                _ => None,
            });
        changes(&end.unwrap().province_gains)
    };
    assert_eq!(gains(b"BOH"), hun_to_boh);
    assert_eq!(gains(b"ROM"), [change(1826, "HUN", "BYZ")]);
}
