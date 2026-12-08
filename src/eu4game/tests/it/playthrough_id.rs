use crate::parse;
use eu4game::shared::playthrough_id;
use eu4save::{CountryTag, models::CountryEvent, query::Query};
use std::collections::HashSet;

#[test]
fn groups_match_within_and_differ_across_campaigns() {
    let groups = [
        &["arda-shahansha.eu4", "arda-persia.eu4"][..],
        &["ragusa.bin.eu4", "ragusa2.bin.eu4"],
        &["ita2.eu4", "ita2_later.eu4", "ita2_later13.eu4"],
        &["tartartar.eu4", "tartar-gold.eu4"],
        &["PREMADE1.eu4.zst", "PREMADE2.eu4"],
    ];
    let ids: Vec<HashSet<String>> = groups
        .iter()
        .map(|group| {
            group
                .iter()
                .map(|name| playthrough_id(&Query::from_save(parse(name).save)))
                .collect()
        })
        .collect();

    assert!(ids.iter().all(|x| x.len() == 1), "{ids:?}");
    assert_eq!(
        ids.iter().flatten().collect::<HashSet<_>>().len(),
        groups.len()
    );
    assert!(ids[0].contains("FpJbGYETcYNEH+yTTFZ6vxbhZOKd9nEFD/idoXfEo2Y="));
}

#[test]
fn ignores_rulers_and_follows_rebel_pirate_native_seeds() {
    let id = |save| playthrough_id(&Query::from_save(save));
    let expected = id(parse("arda-persia.eu4").save);

    // Rewind to a start-date save, which lacks the rulers the game creates
    // after the start. Then rename a ruler, and write another's accented
    // character as a space, as some multiplayer saves do.
    let mut save = parse("arda-persia.eu4").save;
    let start = save.game.start_date;
    for (_, country) in &mut save.game.countries {
        country.history.events.retain(|(date, event)| {
            date <= &start || !matches!(event, CountryEvent::Monarch(_) | CountryEvent::Queen(_))
        });
    }
    let mut rulers = save
        .game
        .countries
        .iter_mut()
        .flat_map(|(_, country)| &mut country.history.events)
        .filter_map(|(_, event)| match event {
            CountryEvent::Monarch(x) | CountryEvent::Queen(x) => Some(x),
            _ => None,
        });
    rulers.next().unwrap().name = String::from("Juan de Villena");
    let accented = rulers.find(|x| !x.name.is_ascii()).unwrap();
    accented.name = accented
        .name
        .chars()
        .map(|c| if c.is_ascii() { c } else { ' ' })
        .collect();
    assert_eq!(id(save), expected);

    let mut save = parse("arda-persia.eu4").save;
    let pirates = CountryTag::new(*b"PIR");
    let (_, country) = save
        .game
        .countries
        .iter_mut()
        .find(|(tag, _)| *tag == pirates)
        .unwrap();
    country.decision_seed += 1;
    assert_ne!(id(save), expected);
}
