#![no_main]

use eu4app::{
    AiTagsState, Eu4Workspace, MapPayload, MapPayloadKind, TagFilter, TagsState, TimelineKind,
};
use eu4game::shared::Eu4Parser;
use eu4save::{CountryTag, ProvinceId};
use libfuzzer_sys::{fuzz_mutator, fuzz_target, fuzzer_mutate};
use pdx_tools_fuzz::text;
use std::collections::HashMap;

const MAP_KINDS: [MapPayloadKind; 6] = [
    MapPayloadKind::Political,
    MapPayloadKind::Religion,
    MapPayloadKind::Development,
    MapPayloadKind::Battles,
    MapPayloadKind::Technology,
    MapPayloadKind::Terrain,
];

const TIMELINE_KINDS: [TimelineKind; 3] = [
    TimelineKind::Political,
    TimelineKind::Religion,
    TimelineKind::Battles,
];

fn tag_filters() -> [TagFilter; 3] {
    let filter = |players, ai, include_subjects| TagFilter {
        players,
        ai,
        include: Vec::new(),
        exclude: Vec::new(),
        include_subjects,
    };

    [
        filter(TagsState::All, AiTagsState::All, true),
        filter(TagsState::None, AiTagsState::Great, false),
        TagFilter {
            include: vec![CountryTag::new(*b"FRA")],
            exclude: vec![CountryTag::new(*b"ENG")],
            ..filter(TagsState::All, AiTagsState::Dead, true)
        },
    ]
}

fuzz_target!(|data: &[u8]| {
    // Text saves need no tokens, which keeps the mutations readable.
    let Ok(parsed) = Eu4Parser::new().parse(data) else {
        return;
    };
    let ws = Eu4Workspace::embedded(parsed.save, parsed.encoding);

    // What the browser asks for on load.
    let _ = ws.warnings();
    let _ = ws.achievements();
    let _ = ws.starting_country();
    let total_days = ws.total_days();
    let _ = ws.date_at(total_days);
    let _ = ws.date_at(-1);
    let _ = ws.players();
    let _ = ws.player_histories();
    let _ = ws.lucky_countries();
    let _ = ws.great_powers();
    let _ = ws.alive_countries();
    let _ = ws.info();
    let _ = ws.mode();
    let _ = ws.initial_map_position();
    let _ = ws.monitor();
    let _ = ws.countries();
    // What campaign analysis keeps of each save.
    let _ = eu4app::analysis::extract(ws.query(), String::from("fuzz")).map(|x| x.encode());

    for filter in tag_filters() {
        let _ = ws.matching_countries(&filter);
        let _ = ws.income_ledger(&filter);
        let _ = ws.nation_size_ledger(&filter);
        let _ = ws.score_ledger(&filter);
        let _ = ws.inflation_ledger(&filter);
        let _ = ws.provinces(&filter);
        let _ = ws.health(&filter);
        let _ = ws.countries_income(&filter);
        let _ = ws.countries_expenses(&filter);
        let _ = ws.countries_total_expenses(&filter);
        let _ = ws.dev_efficiency(&filter);
        let _ = ws.countries_mana(&filter);
        let _ = ws.development_density(&filter);
        let _ = ws.geographical_development(&filter);
        let _ = ws.owned_development_states(&filter);
        let _ = ws.idea_groups(&filter);
        let _ = ws.war_losses(&filter);
        for war in ws.wars(&filter) {
            let _ = ws.war(&war.name);
        }

        let mut payload = MapPayload {
            kind: MapPayloadKind::Political,
            tag_filter: filter,
            paint_subject_in_overlord_hue: false,
            date: None,
        };
        for kind in MAP_KINDS {
            for date in [None, Some(0), Some(total_days / 2), Some(total_days)] {
                payload.kind = kind;
                payload.date = date;
                payload.paint_subject_in_overlord_hue = date.is_some();
                let _ = ws.map_colors(&payload);
            }
        }
    }

    for kind in TIMELINE_KINDS {
        let _ = ws.timeline(kind);
        let mut cursor = ws.timeline_cursor(kind);
        let _ = cursor.parts();
        for day in [0, total_days / 2, total_days, total_days.saturating_add(1)] {
            let _ = cursor.advance_to(day);
        }
    }

    // Each country page. The player is first, as the browser shows it first.
    let player = ws.query().save_country(&ws.meta().player);
    let overrides = ws
        .query()
        .save()
        .game
        .provinces
        .keys()
        .take(4)
        .map(|&id| (id, 0.5))
        .collect::<HashMap<_, _>>();
    for country in player.into_iter().chain(ws.query().countries()).take(16) {
        let tag = country.tag;
        let _ = ws.localize_country(tag);
        let _ = ws.country_details(country);
        let _ = ws.country_mana(country);
        let _ = ws.country_rulers(country);
        let _ = ws.country_advisors(country);
        let _ = ws.country_history(country);
        let _ = ws.country_religions(tag);
        let _ = ws.country_cultures(tag);
        let _ = ws.country_leaders(country);
        let _ = ws.country_states(country);
        let _ = ws.country_estates(country);
        let _ = ws.country_casualties(tag);
        let _ = ws.country_institutions(country, 0.1, None, false, &HashMap::new());
        let _ = ws.country_institutions(country, -1.0, Some(-50), true, &overrides);
        let _ = ws.map_position_of(tag);
    }

    // Province pages and map tooltips.
    let province_ids = ws
        .query()
        .save()
        .game
        .provinces
        .keys()
        .copied()
        .take(32)
        .collect::<Vec<_>>();
    let edges = [0, 1, -1, 65_536].map(ProvinceId::new);
    for id in province_ids.into_iter().chain(edges) {
        let _ = ws.province_details(id);
        for kind in MAP_KINDS {
            let _ = ws.map_quick_tip(id, kind, None);
            let _ = ws.map_quick_tip(id, kind, Some(total_days / 2));
        }
    }
});

fuzz_mutator!(|data: &mut [u8], size: usize, max_size: usize, seed: u32| {
    text::mutate_in_place(data, size, max_size, seed, fuzzer_mutate)
});
