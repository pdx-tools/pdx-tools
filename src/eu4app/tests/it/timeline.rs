use crate::{color_index, workspace};
use eu4app::TimelineKind;
use eu4save::CountryTag;

#[test]
fn political_and_religion_timelapses_end_at_the_save_state() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("Basileus.eu4");
    let save = &ws.query().save().game;
    let index = color_index(&ws);
    let country_color = |tag: Option<CountryTag>| {
        tag.and_then(|tag| ws.query().country(&tag))
            .map(|c| {
                [
                    c.colors.map_color[0],
                    c.colors.map_color[1],
                    c.colors.map_color[2],
                    255,
                ]
            })
            .unwrap_or([94, 94, 94, 128])
    };
    let religion_color = |religion: Option<&String>| {
        let color = ws.game().religion(religion.unwrap()).unwrap().color;
        [color[0], color[1], color[2], 255]
    };

    let political = ws
        .timeline_cursor(TimelineKind::Political)
        .advance_to(ws.total_days())
        .data;
    let religion = ws
        .timeline_cursor(TimelineKind::Religion)
        .advance_to(ws.total_days())
        .data;
    let part = political.len() / 2;
    let pixel = |data: &[u8], part_index: usize, id: usize| {
        let offset = part_index * part + index[id] * 4;
        <[u8; 4]>::try_from(&data[offset..offset + 4]).unwrap()
    };

    let mut checked = 0;
    for province in ws.game().provinces().filter(|x| x.is_habitable()) {
        let Some(saved) = save.provinces.get(&province.id) else {
            continue;
        };
        let id = usize::from(province.id.as_u16());
        let owner = country_color(saved.owner);
        let controller = saved.controller.filter(|x| *x != CountryTag::new(*b"REB"));
        let controller = country_color(controller.or(saved.owner));
        assert_eq!(pixel(&political, 0, id), owner, "{}", province.id);
        if ![1112, 1113, 1116, 2237].contains(&id) {
            assert_eq!(pixel(&political, 1, id), controller, "{}", province.id);
        }

        if let Some(tag) = saved.owner {
            let state_religion =
                religion_color(ws.query().country(&tag).unwrap().religion.as_ref());
            assert_eq!(pixel(&religion, 0, id), state_religion, "{}", province.id);
            let province_religion = religion_color(saved.religion.as_ref());
            assert_eq!(
                pixel(&religion, 1, id),
                province_religion,
                "{}",
                province.id
            );
            assert_eq!(pixel(&religion, 2, id), owner, "{}", province.id);
        }
        checked += 1;
    }
    assert!(checked > 1000);
}

#[test]
fn religion_timelapse_matches_an_earlier_save_of_the_campaign() {
    if crate::skip_without_assets() {
        return;
    }
    let early = workspace("ita2.eu4");
    let late = workspace("ita2_later13.eu4");
    let index = color_index(&late);
    let days = late.start_date().days_until(&early.meta().date);
    let religion = late
        .timeline_cursor(TimelineKind::Religion)
        .advance_to(days)
        .data;

    let mut checked = 0;
    for province in late.game().provinces().filter(|x| x.is_habitable()) {
        let saved = early.query().save().game.provinces.get(&province.id);
        let Some(owner) = saved.and_then(|x| x.owner) else {
            continue;
        };
        let state_religion = early.query().country(&owner).unwrap().religion.as_ref();
        let color = late.game().religion(state_religion.unwrap()).unwrap().color;
        let offset = index[usize::from(province.id.as_u16())] * 4;
        assert_eq!(
            religion[offset..offset + 4],
            [color[0], color[1], color[2], 255],
            "{}",
            province.id
        );
        checked += 1;
    }
    assert!(checked > 2000);
}
