use crate::{color_index, parse};
use eu4app::{
    AiTagsState, Eu4Workspace, MapPayload, MapPayloadKind, TagFilter, TagsState, TimelineKind,
};
use eu4save::{CountryTag, ProvinceId, models::WarEvent};

const GRAY: [u8; 4] = [94, 94, 94, 128];
const WASTELAND: [u8; 4] = [61, 61, 61, 0];

fn timelapse_end(mut ws: Eu4Workspace, kind: TimelineKind) -> Vec<u8> {
    ws.timeline_advance(kind, ws.total_days()).data
}

#[test]
fn battle_losses_count_both_sides_and_only_paint_on_the_map() {
    if crate::skip_without_assets() {
        return;
    }
    let out = parse("gra.eu4");
    let with_battle_in = |location: u16, attacker: i32, defender: i32| {
        let mut save = out.save.clone();
        let end = save.meta.date;
        let (war, mut battle) = save
            .game
            .previous_wars
            .iter_mut()
            .find_map(|war| {
                let battle = war
                    .history
                    .events
                    .iter()
                    .find_map(|(_, event)| match event {
                        WarEvent::Battle(battle) => Some(battle.clone()),
                        _ => None,
                    })?;
                Some((war, battle))
            })
            .unwrap();
        battle.location = ProvinceId::new(location);
        battle.attacker.losses = attacker;
        battle.defender.losses = defender;
        war.history.events.push((end, WarEvent::Battle(battle)));
        Eu4Workspace::embedded(save, out.encoding)
    };

    let ws = Eu4Workspace::embedded(out.save.clone(), out.encoding);
    let unedited = timelapse_end(ws, TimelineKind::Battles);
    let [attacker, defender] = [(1_000_000, 0), (0, 1_000_000)].map(|(attacker, defender)| {
        let ws = with_battle_in(223, attacker, defender);
        let strip = ws.timeline(TimelineKind::Battles);
        assert_eq!(strip.change_counts.last(), Some(&1_000_000));
        timelapse_end(ws, TimelineKind::Battles)
    });
    assert!(attacker != unedited);
    assert!(attacker == defender);
    let ws = with_battle_in(10000, 1_000_000, 0);
    assert!(timelapse_end(ws, TimelineKind::Battles) == unedited);
}

#[test]
fn religion_map_paints_provinces_of_unknown_owners() {
    if crate::skip_without_assets() {
        return;
    }
    let granada = ProvinceId::new(223);
    let out = parse("gra.eu4");
    let mut save = out.save.clone();
    save.game.provinces.get_mut(&granada).unwrap().owner = Some(CountryTag::new(*b"XXX"));

    let payload = MapPayload {
        kind: MapPayloadKind::Religion,
        tag_filter: TagFilter {
            players: TagsState::None,
            ai: AiTagsState::None,
            include: Vec::new(),
            exclude: Vec::new(),
            include_subjects: false,
        },
        paint_subject_in_overlord_hue: false,
        date: None,
    };
    let edited = Eu4Workspace::embedded(save, out.encoding);
    let unedited = Eu4Workspace::embedded(out.save, out.encoding);
    let mut expected = unedited.map_colors(&payload);
    let offset = color_index(&unedited)[223] * 4;
    assert_ne!(expected[offset..offset + 4], [106, 108, 128, 255]);
    // The color of the state religion, and that of the country
    for offset in [offset, expected.len() / 3 * 2 + offset] {
        expected[offset..offset + 4].copy_from_slice(&[106, 108, 128, 255]);
    }
    assert!(edited.map_colors(&payload) == expected);
}

#[test]
fn religion_timelapse_without_religion_data() {
    if crate::skip_without_assets() {
        return;
    }
    let out = parse("gra.eu4");
    let mut save = out.save.clone();
    save.game.religions.clear();

    let edited = Eu4Workspace::embedded(save, out.encoding);
    let unedited = Eu4Workspace::embedded(out.save, out.encoding);
    let unedited = timelapse_end(unedited, TimelineKind::Religion);
    let religion_bytes = unedited.len() / 3 * 2;
    let expected: Vec<u8> = unedited
        .chunks(4)
        .enumerate()
        .flat_map(|(i, color)| match color {
            _ if i * 4 >= religion_bytes => color,
            [0, 0, 0, 0] => color,
            _ if color == WASTELAND => color,
            _ => &GRAY,
        })
        .copied()
        .collect();
    assert!(expected != unedited);
    assert!(timelapse_end(edited, TimelineKind::Religion) == expected);
}
