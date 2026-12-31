use crate::{color_index, read, workspace};
use eu4app::{MapBorders, ProvinceColors, Reparse, TimelineKind};
use eu4save::{Eu4Date, ProvinceId};
use pdx_map::LocationFlags;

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

    // The timeline is on the last day when the later save comes in
    let end = ws.total_days();
    let _ = ws.timeline_advance(TimelineKind::Political, end);

    let later = read("ita2_later.eu4");
    let outcome = ws.reparse(&playthrough, &later, tokens.resolver());
    assert!(matches!(outcome.unwrap(), Reparse::Updated));
    assert_eq!(ws.meta().date, Eu4Date::from_ymd(1528, 8, 1));
    let frame = ws.timeline_advance(TimelineKind::Political, end + 31);
    assert_eq!(frame.days, end + 31);
}

#[test]
fn the_map_tells_land_from_sea_and_wasteland() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("ita1.eu4");
    let index = color_index(&ws);
    let blank = vec![0; index.len() * 4];
    let colors = ProvinceColors {
        primary: &blank,
        secondary: &blank,
        country: &blank,
    };
    let borders = MapBorders {
        province: true,
        country: true,
        map_mode: false,
    };
    let lit = ProvinceId::new(1);
    let map = ws.paint_provinces(colors, borders, &[lit]);
    let terrain = map.buffers().state_flags();
    for (name, province, expected) in [
        ("Stockholm", 1, LocationFlags::empty()),
        ("Baltic", 1269, LocationFlags::WATER),
        ("a lake", 1251, LocationFlags::LAKE),
        ("wasteland", 1782, LocationFlags::IMPASSABLE),
    ] {
        let flags = terrain[index[province]];
        for kind in [
            LocationFlags::WATER,
            LocationFlags::LAKE,
            LocationFlags::IMPASSABLE,
        ] {
            assert_eq!(flags.contains(kind), kind == expected, "{name}");
        }
        let is_lit = flags.contains(LocationFlags::PICKED);
        assert_eq!(is_lit, province == 1, "{name}");
        let id = map.buffers().location_ids()[index[province]];
        assert_eq!(id.value() as usize, province, "{name}");
    }
}
