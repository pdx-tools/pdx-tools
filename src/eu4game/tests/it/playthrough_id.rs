use crate::{parse, request};
use eu4game::shared::{playthrough_id, read_playthrough_id};
use eu4save::query::Query;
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
                .map(|name| {
                    let id = playthrough_id(&Query::from_save(parse(name).save));
                    let tokens = pdx_tokens::Eu4FlatTokens::new();
                    let read = read_playthrough_id(&request(name), tokens.resolver()).unwrap();
                    assert_eq!(read, id, "{name}");
                    id
                })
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
