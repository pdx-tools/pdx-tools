use eu4app::analysis::is_generated_tag;
use eu4app::{AiTagsState, SaveMode, TagFilter, TagsState};

#[test]
fn chart_countries_cuts_the_same_countries_each_call() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = crate::premade2_workspace();
    assert_eq!(ws.mode(), SaveMode::Multiplayer);
    let generated = ws
        .query()
        .countries()
        .filter(|x| is_generated_tag(&x.tag) && x.country.num_of_cities > 0)
        .map(|x| x.tag)
        .min()
        .unwrap();
    let filter = TagFilter {
        players: TagsState::None,
        ai: AiTagsState::All,
        include: Vec::new(),
        exclude: ws
            .query()
            .countries()
            .map(|x| x.tag)
            .filter(|tag| *tag < generated && !is_generated_tag(tag))
            .collect(),
        include_subjects: false,
    };
    let limit = 20;
    let chart = ws.chart_countries(&filter, limit);
    assert_eq!(ws.chart_countries(&filter, limit), chart);

    assert_eq!(chart.tags.len(), limit);
    assert!(chart.tags.is_sorted() && chart.left_out.is_sorted());
    for tag in &chart.tags {
        let country = ws.query().country(tag).unwrap();
        assert!(!is_generated_tag(tag), "{tag}");
        assert!(!filter.exclude.contains(tag), "{tag}");
        assert!(!(country.was_player && country.num_of_cities > 0), "{tag}");
    }
    assert!(chart.left_out.contains(&generated));
    assert!(chart.left_out.iter().all(is_generated_tag));
}
