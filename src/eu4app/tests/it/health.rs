use eu4app::analysis;
use eu4app::{AiTagsState, TagFilter, TagsState};

fn countries(tags: &[&str]) -> TagFilter {
    TagFilter {
        players: TagsState::None,
        ai: AiTagsState::None,
        include: tags.iter().map(|x| x.parse().unwrap()).collect(),
        exclude: Vec::new(),
        include_subjects: false,
    }
}

/// A 1.29 save, from before professionalism: Great Britain and France are
/// at war, and Ragusa has neither a general nor an admiral.
#[test]
fn health_is_raw_values_with_none_for_what_is_missing() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = crate::workspace("ita1.eu4");
    let health = ws.health(&countries(&["GBR", "FRA", "BOH", "RAG"])).data;
    assert_eq!(health.len(), 4);
    assert!(health.iter().all(|x| x.professionalism.is_none()));

    let country = |tag: &str| health.iter().find(|x| x.tag == tag).unwrap();
    let gbr = country("GBR");
    assert_eq!(gbr.wars, ["French Conquest of Artois"]);
    assert_eq!(country("FRA").wars, gbr.wars);
    assert!(country("BOH").wars.is_empty());
    assert_eq!(gbr.war_exhaustion, 6.82);
    assert_eq!((gbr.treasury, gbr.loans), (139.668, 1794.0));
    assert_eq!(gbr.warships, 53);
    let general = gbr.best_general.as_ref().unwrap();
    assert_eq!(general.name, "Frederick Augustus Cromwell");

    let rag = country("RAG");
    assert!(rag.best_general.is_none() && rag.best_admiral.is_none());

    // A country without warships has no naval morale to read
    let boh = country("BOH");
    assert_eq!((boh.warships, boh.naval_morale), (0, None));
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
fn health_keeps_a_manpower_deficit_and_professionalism_from_130() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = crate::workspace("kongo2.eu4");
    let health = ws.health(&countries(&["GBR"])).data;
    let gbr = &health[0];
    assert_eq!(gbr.manpower, 0.282);
    assert!(gbr.net_manpower < 0.0, "{}", gbr.net_manpower);
    assert_eq!(gbr.professionalism, Some(0.04004));
}

/// The campaign's ships are the Health Heatmap's warships and transports,
/// counted by kind from the game's unit data. The save has ships of every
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
        let forces = &country.armed_forces;
        assert_eq!(
            columns.ships.get(row),
            Some(Some((country.warships + forces.transport_units) as f32)),
            "{}",
            country.tag
        );
        for (kind, count) in kinds.iter_mut().zip([
            forces.heavy_ship_units,
            forces.light_ship_units,
            forces.galley_units,
            forces.transport_units,
        ]) {
            *kind += count;
        }
    }
    assert!(kinds.iter().all(|&count| count > 0), "{kinds:?}");
}
