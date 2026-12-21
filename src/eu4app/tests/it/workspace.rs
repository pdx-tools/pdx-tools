use crate::{read, workspace};
use eu4app::ProvinceGroup;
use eu4save::{Eu4Date, ProvinceId};

#[test]
fn a_later_save_of_the_campaign_is_parsed_with_its_game_data() {
    if crate::skip_without_assets() {
        return;
    }
    let tokens = pdx_tokens::Eu4FlatTokens::new();
    let next = workspace("ita2.eu4").parse_next(&read("ita2_later.eu4"), tokens.resolver());
    assert_eq!(next.unwrap().meta().date, Eu4Date::from_ymd(1528, 8, 1));
}

/// An area and a region count their land provinces, which the Campaign
/// sheet's provinces read as "2 of 4".
#[test]
fn province_places_count_the_land_provinces_of_each_area_and_region() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("ita2.eu4");
    // The save has no province 9999.
    let ids = [361, 118, 9999].map(ProvinceId::new);
    let places = ws.province_places(&ids);
    let group = |group: &Option<ProvinceGroup>| {
        let group = group.as_ref().unwrap();
        (group.name.clone(), group.provinces)
    };
    let read: Vec<_> = places
        .iter()
        .map(|x| (x.name.as_str(), group(&x.area), group(&x.region)))
        .collect();
    assert_eq!(
        read,
        [
            ("Qahirah", ("Bahari".into(), 4), ("Egypt".into(), 29)),
            ("Roma", ("Lazio-Campania".into(), 3), ("Italy".into(), 44)),
        ]
    );
}
