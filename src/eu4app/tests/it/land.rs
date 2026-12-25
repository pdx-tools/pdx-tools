use crate::{parse, premade2_workspace, workspace};
use eu4app::{Eu4Workspace, LandChange, LandHow};
use eu4save::{CountryTag, PdsDate, ProvinceId};
use std::collections::{BTreeSet, HashMap};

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
                let changed = match change.how {
                    LandHow::TakenInWar
                    | LandHow::Integrated
                    | LandHow::Returned
                    | LandHow::Settled
                    | LandHow::Received
                    | LandHow::Founding => held.insert(*id),
                    LandHow::LostInWar
                    | LandHow::HandedOver
                    | LandHow::NewCountry
                    | LandHow::GivenAway
                    | LandHow::Annexed
                    | LandHow::Abandoned => held.remove(id),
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
    let integrated = land.changes.iter().filter(|x| x.how == LandHow::Integrated);
    let vassals = integrated.map(|x| x.other.as_ref().unwrap().tag.to_string());
    let vassals = vassals.collect::<Vec<_>>();
    assert_eq!(vassals, ["BOU", "AMG", "ORL", "AUV", "FOI"]);

    // Paris has grown since the start
    let mut provinces = land.provinces.iter();
    let paris = provinces.find(|x| x.id == ProvinceId::new(183)).unwrap();
    assert_eq!((paris.start_development, paris.development), (23.0, 32.0));
    assert_eq!(paris.developed, Some(9.0));
}

#[test]
fn land_causes() {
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
            format!("{} {:?} {other}{war}", x.date.iso_8601(), x.how)
        });
        changes.collect::<Vec<_>>()
    };

    // Neumark, which Prussia has now. The peace that released Saxony was with
    // Pomerania.
    let neumark = [
        "1454-05-29 TakenInWar SAX, Brandenburgian Conquest of Wittenberg",
        "1579-09-07 NewCountry SAX, Pomeranian Conquest of Neumark",
        "1621-11-29 TakenInWar SAX, Brandenburgian Conquest of Kolberg",
        "1717-12-10 LostInWar ROM, 2nd Byzantine-Brandenburgian Imperialist War",
    ];
    assert_eq!(history(&ws, b"BRA", 59), neumark);

    // Paris was a client state for a while
    let paris = [
        "1754-08-22 TakenInWar FRA, 2nd Byzantine-French War",
        "1754-08-23 HandedOver K00",
        "1770-01-01 Returned K00",
    ];
    assert_eq!(history(&ws, b"ROM", 183), paris);

    // Portugal left Antigua, which its colonial nation settled later
    let antigua = ["1560-10-12 Settled nobody", "1561-07-11 Abandoned nobody"];
    assert_eq!(history(&ws, b"POR", 495), antigua);

    // The history of London names its last owner England, not Britain
    let london = ["1726-07-22 TakenInWar GBR, Byzantine-British Imperialist War"];
    assert_eq!(history(&ws, b"ROM", 236), london);

    // Medri Bahri's land that Ethiopia had, passed on the day it was founded
    let passed_on = ["1507-04-12 Founding ETH", "1507-04-12 GivenAway ADA"];
    assert_eq!(history(&ws, b"BTI", 2771)[..2], passed_on);

    // The peace gave the natives' land to nobody first. Brazil, which got it
    // from Portugal, is a subject to this day.
    let ilheus = [
        "1492-02-25 TakenInWar PTG, Portuguese Conquest of Ilheus",
        "1492-02-26 HandedOver C00",
    ];
    assert_eq!(history(&premade2_workspace(), b"POR", 755), ilheus);

    // A colonial nation starts with its overlord's colonies and gets more
    let mexico = workspace("Bologna.eu4").country_land(CountryTag::new(*b"MEX"));
    let mut causes = HashMap::<_, usize>::new();
    for change in &mexico.changes {
        *causes.entry(change.how).or_default() += change.provinces.len();
    }
    let expected = [
        (LandHow::Founding, 21),
        (LandHow::Received, 15),
        (LandHow::Settled, 6),
    ];
    assert_eq!(causes, HashMap::from(expected));
}

#[test]
fn land_developed_by_the_country() {
    if crate::skip_without_assets() {
        return;
    }
    // Arabia, once Anizah, took Masqat from Oman. Of its growth from 9 to 26,
    // Anizah added 3, Arabia 11 and Oman 3.
    let land = workspace("Anizah.eu4").country_land(CountryTag::new(*b"ARB"));
    let mut provinces = land.provinces.iter();
    let masqat = provinces.find(|x| x.id == ProvinceId::new(400)).unwrap();
    assert_eq!((masqat.start_development, masqat.development), (9.0, 26.0));
    assert_eq!(masqat.developed, Some(14.0));

    // 1.29 does not record it
    let land = workspace("ita2_later13.eu4").country_land(CountryTag::new(*b"FRA"));
    assert!(land.provinces.iter().all(|x| x.developed.is_none()));
}
