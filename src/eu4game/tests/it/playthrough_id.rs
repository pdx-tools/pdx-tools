use crate::{parse, request};
use eu4game::shared::{playthrough_id, read_playthrough_id};
use eu4save::file::{Eu4FileEntryName, Eu4SliceFileKind};
use eu4save::{Eu4File, query::Query};
use std::collections::HashSet;
use std::io::Read;

#[test]
fn groups_match_within_and_differ_across_campaigns() {
    let groups = [
        &["arda-shahansha.eu4", "arda-persia.eu4"][..],
        &["ragusa.bin.eu4", "ragusa2.bin.eu4"],
        &["ita2.eu4", "ita2_later.eu4", "ita2_later13.eu4"],
        &["tartartar.eu4", "tartar-gold.eu4"],
        &["PREMADE1.eu4.zst", "PREMADE2.eu4"],
    ];
    let tokens = pdx_tokens::Eu4FlatTokens::new();
    let ids: Vec<HashSet<String>> = groups
        .iter()
        .map(|group| {
            group
                .iter()
                .map(|name| {
                    let id = playthrough_id(&Query::from_save(parse(name).save));
                    let data = request(name);
                    let read = read_playthrough_id(&data, tokens.resolver()).unwrap();
                    assert_eq!(read, id, "{name}");

                    // The gamestate alone stands in for an uncompressed save.
                    if let Ok(file) = Eu4File::from_slice(&data)
                        && let Eu4SliceFileKind::Zip(zip) = file.kind()
                    {
                        let mut gamestate = Vec::new();
                        let mut entry = zip.get(Eu4FileEntryName::Gamestate).unwrap();
                        entry.read_to_end(&mut gamestate).unwrap();
                        let read = read_playthrough_id(&gamestate, tokens.resolver()).unwrap();
                        assert_eq!(read, id, "{name} gamestate");
                    }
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
