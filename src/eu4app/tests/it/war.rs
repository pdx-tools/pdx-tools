use crate::parse;
use eu4app::{AiTagsState, CountryWar, Eu4Workspace, TagFilter, TagsState, WarInfo};
use eu4save::Eu4Date;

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
            joined: Eu4Date::from_ymd(1495, 7, 10),
            exited: Some(Eu4Date::from_ymd(1499, 3, 20)),
            defender: true,
            men_lost: 74_201,
        }]
    );
}
