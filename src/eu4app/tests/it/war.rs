use crate::parse;
use eu4app::{AiTagsState, Eu4Workspace, TagFilter, TagsState, WarInfo};

#[test]
fn participation_shares_per_side() {
    if crate::skip_without_assets() {
        return;
    }
    let out = parse("Basileus.eu4");
    let mut save = out.save.clone();
    let name = save.game.previous_wars[0].name.clone();
    for participant in &mut save.game.previous_wars[0].participants {
        participant.value = 0.0;
    }

    let ws = Eu4Workspace::embedded(out.save, out.encoding);
    let filter = TagFilter {
        players: TagsState::All,
        ai: AiTagsState::All,
        include: Vec::new(),
        exclude: Vec::new(),
        include_subjects: false,
    };
    let wars = ws.wars(&filter);
    assert!(wars.len() > 1000);
    for war in &wars {
        for side in [&war.attackers, &war.defenders] {
            let total: f64 = side.members.iter().map(|x| x.participation_percent).sum();
            let none = side.members.iter().all(|x| x.participation == 0.0);
            assert!(
                (total - 1.0).abs() < 1e-9 || (none && total == 0.0),
                "{}",
                war.name
            );
            assert!(
                side.members
                    .iter()
                    .any(|x| x.country.tag == side.original.tag),
                "{}",
                war.name
            );
        }
    }

    let shares = |war: WarInfo| {
        let members = war
            .attackers
            .members
            .into_iter()
            .chain(war.defenders.members);
        members.map(|x| x.participation_percent).collect::<Vec<_>>()
    };
    assert!(shares(ws.war(&name).unwrap()).iter().all(|x| *x > 0.0));
    let edited = Eu4Workspace::embedded(save, out.encoding);
    assert!(shares(edited.war(&name).unwrap()).iter().all(|x| *x == 0.0));
}
