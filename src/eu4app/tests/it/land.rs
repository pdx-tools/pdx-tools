use crate::{parse, premade2_workspace, workspace};
use eu4app::{Eu4Workspace, LandChange};
use eu4save::{CountryTag, PdsDate, ProvinceId};
use std::collections::BTreeSet;

/// An earlier save of the campaign records who owned each province then,
/// apart from the history that the changes come from.
#[test]
fn land_changes_replay_to_an_earlier_save() {
    if crate::skip_without_assets() {
        return;
    }
    let earlier = parse("ita2.eu4").save;
    let ws = workspace("ita2_later13.eu4");
    // Two countries switched tags between the saves
    let now = |tag: CountryTag| match tag.as_bytes() {
        b"ENG" => CountryTag::new(*b"GBR"),
        b"CAS" => CountryTag::new(*b"SPA"),
        _ => tag,
    };

    let (mut then, mut lost_since) = (0, 0);
    for tag in ws.alive_countries() {
        let land = ws.country_land(tag);
        let mut held: BTreeSet<_> = land.held_at_start.iter().copied().collect();
        let replay = |held: &mut BTreeSet<ProvinceId>, change: &LandChange| {
            for id in &change.provinces {
                let changed = if change.gained {
                    held.insert(*id)
                } else {
                    held.remove(id)
                };
                assert!(changed, "{tag} {id:?} {change:?}");
            }
        };

        let split = land
            .changes
            .partition_point(|x| x.date <= earlier.meta.date);
        let (before, since) = land.changes.split_at(split);
        before.iter().for_each(|x| replay(&mut held, x));
        let owned = earlier.game.provinces.iter();
        let owned = owned.filter(|(_, x)| x.owner.map(now) == Some(tag));
        assert_eq!(held, owned.map(|(id, _)| *id).collect(), "{tag}");
        then += held.len();

        let owned_then = held.clone();
        since.iter().for_each(|x| replay(&mut held, x));
        lost_since += owned_then.difference(&held).count();
        let owned = ws.query().save().game.provinces.iter();
        let owned = owned.filter(|(_, x)| x.owner == Some(tag));
        assert_eq!(held, owned.map(|(id, _)| *id).collect(), "{tag}");
    }
    assert!(then > 2000 && lost_since > 100, "{then} {lost_since}");
}

/// The setup files give France the land of the vassals that it starts with.
#[test]
fn land_of_the_start() {
    if crate::skip_without_assets() {
        return;
    }
    let land = premade2_workspace().country_land(CountryTag::new(*b"FRA"));
    let inherited = land.changes.iter().filter(|x| x.gained && x.war.is_none());
    let inherited: Vec<_> = inherited.flat_map(|x| &x.other).map(|x| x.tag).collect();
    for vassal in [*b"BOU", *b"AMG", *b"ORL", *b"AUV", *b"FOI"] {
        assert!(inherited.contains(&CountryTag::new(vassal)));
    }

    let mut provinces = land.provinces.iter();
    let paris = provinces.find(|x| x.id == ProvinceId::new(183)).unwrap();
    assert_eq!(paris.start_development, 23.0);
}

#[test]
fn land_wars() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("Basileus.eu4");
    let history = |ws: &Eu4Workspace, tag: &[u8; 3], province| {
        let province = ProvinceId::new(province);
        let changes = ws.country_land(CountryTag::new(*tag)).changes.into_iter();
        let changes = changes.filter(|x| x.provinces.contains(&province));
        let changes = changes.map(|x| {
            let other = x.other.map_or("nobody".into(), |x| x.tag.to_string());
            let war = x.war.map_or(String::new(), |x| format!(", {x}"));
            let change = if x.gained { "from" } else { "to" };
            format!("{} {change} {other}{war}", x.date.iso_8601())
        });
        changes.collect::<Vec<_>>()
    };

    // Neumark, which Prussia has now. The peace that released Saxony was with
    // Pomerania.
    let neumark = [
        "1454-05-29 from SAX, Brandenburgian Conquest of Wittenberg",
        "1579-09-07 to SAX, Pomeranian Conquest of Neumark",
        "1621-11-29 from SAX, Brandenburgian Conquest of Kolberg",
        "1717-12-10 to ROM, 2nd Byzantine-Brandenburgian Imperialist War",
    ];
    assert_eq!(history(&ws, b"BRA", 59), neumark);

    // Paris was a client state for a while
    let paris = [
        "1754-08-22 from FRA, 2nd Byzantine-French War",
        "1754-08-23 to K00",
        "1770-01-01 from K00",
    ];
    assert_eq!(history(&ws, b"ROM", 183), paris);

    // Portugal left Antigua, which its colonial nation settled later
    let antigua = ["1560-10-12 from nobody", "1561-07-11 to nobody"];
    assert_eq!(history(&ws, b"POR", 495), antigua);

    // The history of London names its last owner England, not Britain
    let london = ["1726-07-22 from GBR, Byzantine-British Imperialist War"];
    assert_eq!(history(&ws, b"ROM", 236), london);

    // The peace gave the natives' land to nobody first
    let ilheus = [
        "1492-02-25 from PTG, Portuguese Conquest of Ilheus",
        "1492-02-26 to C00",
    ];
    assert_eq!(history(&premade2_workspace(), b"POR", 755), ilheus);

    // Medri Bahri also had it from Ethiopia for no more than the day it was
    // founded, in 1507
    let passed_on = [
        "1564-07-22 from MAK",
        "1569-08-11 to MED, Medri Bahri Reconquest of Aksum",
    ];
    assert_eq!(history(&ws, b"BTI", 2771), passed_on);
}
