use crate::{color_index, parse, workspace};
use eu4app::{AiTagsState, TagFilter, TagsState, TimelineKind};
use eu4game::province_control::{ProvinceControl, ProvinceTracking};
use eu4save::{CountryTag, ProvinceId, query::Query};

#[test]
fn political_and_religion_timelapses_end_at_the_save_state() {
    if crate::skip_without_assets() {
        return;
    }
    let mut ws = workspace("Basileus.eu4");
    let total_days = ws.total_days();
    let political = ws.timeline_advance(TimelineKind::Political, total_days);
    let religion = ws.timeline_advance(TimelineKind::Religion, total_days);
    let part = political.data.len() / political.layers;
    assert_eq!(religion.data.len() / religion.layers, part);
    let (political, religion) = (political.data, religion.data);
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
        assert_eq!(pixel(&political, 1, id), controller, "{}", province.id);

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
fn controllers_match_earlier_saves_of_the_campaign() {
    if crate::skip_without_assets() {
        return;
    }

    // Ragusa hands sieges to allies and has members leave wars in separate
    // peaces. In Arda, nations switch tags, which the save records as
    // controllers on the day of each capture, before the switch. Province
    // 4653 is retaken from EJZ with no record of it.
    let campaigns = [
        ("ragusa.bin.eu4", "ragusa2.bin.eu4", &[][..]),
        ("arda-shahansha.eu4", "arda-persia.eu4", &[4653]),
    ];
    for (early, late, unrecorded) in campaigns {
        let early = parse(early).save;
        let late = Query::from_save(parse(late).save);
        let owners = late.province_owners();
        let nation_events = late.nation_events(&owners);
        let tag_resolver = late.tag_resolver(&nation_events);
        let mut control = ProvinceControl::new(
            &late,
            &owners,
            &nation_events,
            &tag_resolver,
            ProvinceTracking::OwnerAndController,
        );
        let date = early.meta.date;
        control.advance_to(date);
        let resolver = tag_resolver.at(date);

        // Rebel occupations are not replayed, as saves do not record their end
        let saved = (early.game.provinces.iter())
            .filter_map(|(id, x)| Some((*id, x.controller.or(x.owner)?)))
            .filter(|(_, controller)| *controller != CountryTag::new(*b"REB"))
            .collect::<Vec<_>>();
        let mut wrong = (saved.iter())
            .filter(|(id, controller)| {
                control.controller(*id).unwrap().current(&resolver) != *controller
            })
            .map(|(id, _)| id.as_u16())
            .collect::<Vec<_>>();
        wrong.sort_unstable();
        assert_eq!(wrong, unrecorded);
        assert!(saved.len() > 2000);
    }
}

#[test]
fn religion_timelapse_matches_an_earlier_save_of_the_campaign() {
    if crate::skip_without_assets() {
        return;
    }
    let early = workspace("ita2.eu4");
    let mut late = workspace("ita2_later13.eu4");
    let index = color_index(&late);
    let days = late.start_date().days_until(&early.meta().date);
    let religion = late.timeline_advance(TimelineKind::Religion, days).data;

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

#[test]
fn political_timelapse_colors_match_an_earlier_save_of_the_campaign() {
    if crate::skip_without_assets() {
        return;
    }

    // Aden forms Yemen, and the save moves the color history of each tag
    // into the slot of the other.
    let early = parse("arda-shahansha.eu4").save;
    let mut late = workspace("arda-persia.eu4");
    let index = color_index(&late);
    let days = late.start_date().days_until(&early.meta.date);
    let political = late.timeline_advance(TimelineKind::Political, days).data;

    let mut checked = 0;
    for province in late.game().provinces().filter(|x| x.is_habitable()) {
        let saved = early.game.provinces.get(&province.id);
        let Some(owner) = saved.and_then(|x| x.owner) else {
            continue;
        };
        let (_, country) = (early.game.countries.iter())
            .find(|(tag, _)| *tag == owner)
            .unwrap();
        let color = country.colors.map_color;
        let offset = index[usize::from(province.id.as_u16())] * 4;
        assert_eq!(
            political[offset..offset + 4],
            [color[0], color[1], color[2], 255],
            "{}",
            province.id
        );
        checked += 1;
    }
    assert!(checked > 2000);
}

#[test]
fn political_map_shows_each_fort_fall_on_its_day() {
    if crate::skip_without_assets() {
        return;
    }
    // The war report's chart axis seeks to a fort's fall, so the map's
    // occupation stripe must change on that day and not the day before
    let mut ws = workspace("gra.eu4");
    let index = color_index(&ws);
    let filter = TagFilter {
        players: TagsState::All,
        ai: AiTagsState::All,
        include: Vec::new(),
        exclude: Vec::new(),
        include_subjects: false,
    };
    let mut falls = (ws.wars(&filter).iter())
        .flat_map(|x| ws.war(&x.name).unwrap().fort_falls)
        .collect::<Vec<_>>();
    falls.sort_by_key(|x| x.date);
    assert!(falls.len() > 300);

    let stripe = |data: &[u8], id: ProvinceId| {
        let offset = data.len() / 2 + index[usize::from(id.as_u16())] * 4;
        <[u8; 4]>::try_from(&data[offset..offset + 4]).unwrap()
    };
    for falls in falls.chunk_by(|a, b| a.date == b.date) {
        let day = ws.start_date().days_until(&falls[0].date);
        let before = ws.timeline_advance(TimelineKind::Political, day - 1).data;
        let on = ws.timeline_advance(TimelineKind::Political, day).data;
        for fall in falls {
            let id = fall.province_id;
            assert_ne!(stripe(&before, id), stripe(&on, id), "{}", fall.name);
        }
    }
}

#[test]
fn battle_stripes_cover_the_days_since_the_previous_frame() {
    if crate::skip_without_assets() {
        return;
    }
    let mut ws = workspace("gra.eu4");
    let end = ws.total_days();
    let jump = ws.timeline_advance(TimelineKind::Battles, end);
    let _ = ws.timeline_advance(TimelineKind::Battles, end - 365);
    let step = ws.timeline_advance(TimelineKind::Battles, end).data;

    // Only the stripes differ: a jump shows the battles of the last 90 days
    let part = jump.data.len() / jump.layers;
    let jump = jump.data;
    assert!(step[..part] == jump[..part]);
    let stripes = |data: &[u8]| {
        let (pixels, _) = data[part..part * 2].as_chunks::<4>();
        pixels.iter().filter(|x| **x == [15, 23, 42, 255]).count()
    };
    assert!(stripes(&step) > stripes(&jump));
}
