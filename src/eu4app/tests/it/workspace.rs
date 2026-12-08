use crate::{read, workspace};
use eu4app::ProvinceGroup;
use eu4app::Reparse;
use eu4game::shared::Eu4Parser;
use eu4save::{Eu4Date, ProvinceId};
use std::io::Write;

#[test]
fn reparse_keeps_the_save_of_its_campaign() {
    if crate::skip_without_assets() {
        return;
    }
    let tokens = pdx_tokens::Eu4FlatTokens::new();
    let mut ws = workspace("ita2.eu4");
    let playthrough = ws.info().playthrough_id;

    let other = read("gra.eu4");
    let outcome = ws.reparse(&playthrough, &other, tokens.resolver());
    assert!(matches!(outcome.unwrap(), Reparse::OtherCampaign));
    assert_eq!(ws.meta().date, Eu4Date::from_ymd(1528, 7, 1));
    assert_eq!(ws.content_hash(), None);

    let later = read("ita2_later.eu4");
    let outcome = ws.reparse(&playthrough, &later, tokens.resolver());
    assert!(matches!(outcome.unwrap(), Reparse::Updated));
    assert_eq!(ws.meta().date, Eu4Date::from_ymd(1528, 8, 1));
    let imported = Eu4Parser::new().with_hash(true).parse(&later).unwrap();
    assert_eq!(ws.content_hash(), imported.hash.as_deref());
}

/// An area and a region count their land provinces, which the Campaign
/// sheet's provinces read as "2 of 4".
#[test]
fn province_places_count_the_land_provinces_of_each_area_and_region() {
    // The build embeds the tokens and the game data that these files give.
    let assets = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets");
    let game_data = std::fs::read_dir(assets.join("game/eu4"))
        .into_iter()
        .flatten()
        .flatten()
        .any(|entry| entry.path().join("data-raw.bin").exists());
    if !game_data || !assets.join("tokens/eu4-raw.bin").exists() {
        assert!(
            std::env::var("PDX_REQUIRE_TEST_ASSETS").as_deref() != Ok("1"),
            "PDX_REQUIRE_TEST_ASSETS=1, but the test needs the private EU4 tokens and game data"
        );
        // The test harness captures eprintln! from passing tests.
        let _ = writeln!(
            std::io::stderr(),
            "skipped: needs the private EU4 tokens and game data"
        );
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
