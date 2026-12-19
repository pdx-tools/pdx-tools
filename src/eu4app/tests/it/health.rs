use eu4app::analysis;
use eu4app::{AiTagsState, TagFilter, TagsState};
use eu4save::CountryTag;
use std::collections::BTreeSet;

fn countries(tags: &[&str]) -> TagFilter {
    TagFilter {
        players: TagsState::None,
        ai: AiTagsState::None,
        include: tags.iter().map(|x| x.parse().unwrap()).collect(),
        exclude: Vec::new(),
        include_subjects: false,
    }
}

/// A 1.29 save: Great Britain and France are at war, and Ragusa has neither
/// a general nor an admiral.
#[test]
fn health_is_raw_values_with_none_for_what_is_missing() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = crate::workspace("ita1.eu4");
    let health = ws
        .health(&countries(&["GBR", "FRA", "BOH", "RAG", "ITA"]))
        .data;
    assert_eq!(health.len(), 5);

    let country = |tag: &str| health.iter().find(|x| x.tag == tag).unwrap();
    let gbr = country("GBR");
    assert_eq!(gbr.wars, ["French Conquest of Artois"]);
    assert_eq!(country("FRA").wars, gbr.wars);
    assert!(country("BOH").wars.is_empty());
    assert_eq!(gbr.war_exhaustion, 6.82);
    assert_eq!((gbr.treasury, gbr.loans), (139.668, 1794.0));
    let fra = country("FRA");
    assert_eq!((fra.income, fra.monthly_income), (44.048, 45.605));
    assert_eq!(
        (gbr.great_power_score, country("FRA").great_power_score),
        (602.0, 619.0)
    );
    assert_eq!((gbr.corruption, country("FRA").corruption), (3.342, 1.294));
    let ita = country("ITA");
    let abilities = [
        &ita.infantry_combat_ability,
        &ita.cavalry_combat_ability,
        &ita.artillery_combat_ability,
    ];
    let abilities = abilities.map(|x| x.as_ref().unwrap().total);
    assert_eq!(abilities, [25.0, 10.0, 0.0]);
    // Professionalism predates 1.30: a 1.29 save has it
    assert_eq!(country("FRA").professionalism, 0.54077);
    let ships = &gbr.ships;
    assert_eq!(ships.heavy + ships.light + ships.galley, 53);
    let general = gbr.best_general.as_ref().unwrap();
    assert_eq!(general.name, "Frederick Augustus Cromwell");

    let rag = country("RAG");
    assert!(rag.best_general.is_none() && rag.best_admiral.is_none());

    // A country without warships has no naval morale to read
    let boh = country("BOH");
    let ships = &boh.ships;
    assert_eq!(ships.heavy + ships.light + ships.galley, 0);
    assert_eq!(boh.naval_morale, None);
}

/// A filter of 40 countries keeps all 40: a lobby with its great powers is
/// more than 30.
#[test]
fn health_keeps_every_country_of_the_filter() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = crate::workspace("ita1.eu4");
    let living = ws
        .query()
        .countries()
        .filter(|x| x.country.num_of_cities > 0);
    let include: Vec<_> = living.map(|x| x.tag).take(40).collect();
    let filter = TagFilter {
        include,
        ..countries(&[])
    };
    assert_eq!(ws.health(&filter).data.len(), 40);
}

/// Great Britain owes its regiments more men than its pool holds, so its
/// manpower after reinforcing is a deficit.
#[test]
fn health_keeps_a_manpower_deficit() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = crate::workspace("kongo2.eu4");
    let health = ws.health(&countries(&["GBR"])).data;
    let gbr = &health[0];
    assert_eq!(gbr.manpower, 0.282);
    assert!(gbr.net_manpower < 0.0, "{}", gbr.net_manpower);
}

/// Every living country is too broad for a lobby: 18 players among 40 of the
/// AI are the 18 players.
#[test]
fn health_of_every_living_country_is_the_players() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = crate::premade2_workspace();
    let players = TagFilter {
        players: TagsState::All,
        ..countries(&[])
    };
    let tags = |filter: &TagFilter| -> BTreeSet<CountryTag> {
        ws.health(filter).data.iter().map(|x| x.tag).collect()
    };
    let players_only = tags(&players);
    assert_eq!(players_only.len(), 18);

    let living = ws
        .query()
        .countries()
        .filter(|x| x.country.num_of_cities > 0);
    let ai = living.map(|x| x.tag).filter(|x| !players_only.contains(x));
    let alive = TagFilter {
        ai: AiTagsState::Alive,
        exclude: ai.skip(40).collect(),
        ..players
    };
    assert_eq!(tags(&alive), players_only);
}

/// The campaign's ships are the overview's, counted by kind from the game's
/// unit data. The save has ships of every
/// kind.
#[test]
fn ships_are_the_health_heatmaps() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = crate::premade2_workspace();
    let observed = analysis::extract(ws.query(), String::from("PREMADE2.eu4")).unwrap();
    let payload = observed.payload();
    let columns = payload.countries.columns();
    let filter = TagFilter {
        players: TagsState::All,
        ai: AiTagsState::Great,
        ..countries(&[])
    };
    let health = ws.health(&filter).data;
    assert!(health.len() > 10, "{}", health.len());
    let mut kinds = [0; 4];
    for country in &health {
        let row = payload.country_offset(&country.tag).unwrap();
        let ships = &country.ships;
        let counts = [ships.heavy, ships.light, ships.galley, ships.transport];
        assert_eq!(
            columns.ships.get(row),
            Some(Some(counts.iter().sum::<usize>() as f32)),
            "{}",
            country.tag
        );
        for (kind, count) in kinds.iter_mut().zip(counts) {
            *kind += count;
        }
    }
    assert!(kinds.iter().all(|&count| count > 0), "{kinds:?}");
}
