use crate::{color_index, read, workspace};
use eu4app::{
    AiTagsState, MapBorders, MapPayload, MapPayloadKind, ProvinceColors, Reparse, TagFilter,
    TagsState, TimelineKind,
};
use eu4save::{CountryTag, Eu4Date, ProvinceId};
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
    let flags = map.buffers().state_flags();
    for (name, province, expected) in [
        ("Stockholm", 1, LocationFlags::empty()),
        ("Baltic", 1269, LocationFlags::WATER),
        ("a lake", 1251, LocationFlags::LAKE),
        ("wasteland", 1782, LocationFlags::IMPASSABLE),
    ] {
        let flags = flags[index[province]];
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

#[test]
fn the_filter_dims_the_land_it_leaves_out() {
    if crate::skip_without_assets() {
        return;
    }
    let dimmed = |name, players, ai, include: &[&[u8; 3]]| {
        let ws = workspace(name);
        let colors = ws.map_colors(&MapPayload {
            kind: MapPayloadKind::Development,
            tag_filter: TagFilter {
                players,
                ai,
                include: include.iter().map(|&&x| CountryTag::new(x)).collect(),
                exclude: Vec::new(),
                include_subjects: false,
            },
            paint_subject_in_overlord_hue: false,
            date: None,
        });
        let (primary, rest) = colors.split_at(colors.len() / 3);
        let (secondary, country) = rest.split_at(primary.len());
        let colors = ProvinceColors {
            primary,
            secondary,
            country,
        };
        let borders = MapBorders {
            province: true,
            country: true,
            map_mode: false,
        };
        let map = ws.paint_provinces(colors, borders, &[]);
        let flags = map.buffers().state_flags().to_vec();
        let index = color_index(&ws);
        move |province: usize| flags[index[province]].contains(LocationFlags::DIMMED)
    };

    let only_france = dimmed("ita1.eu4", TagsState::None, AiTagsState::None, &[b"FRA"]);
    let (paris, stockholm, baltic) = (183, 1, 1269);
    assert_eq!(
        [paris, stockholm, baltic].map(only_france),
        [false, true, true]
    );

    // The filter that a save opens with. Tribes have land but no cities on the first day.
    let everyone = dimmed("patch132.eu4", TagsState::All, AiTagsState::Alive, &[]);
    assert!(!everyone(baltic));
}
