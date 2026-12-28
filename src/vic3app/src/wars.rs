use crate::world::{CountryIdx, World, day_number};
use vic3save::models::{CountryId, Gamestate};

/// A war that goes on
#[derive(Debug, PartialEq)]
pub struct War {
    /// What the initiator demands, like "Return State, Celebes"
    pub demand: String,
    pub initiator: CountryIdx,
    pub target: CountryIdx,
    pub start_day: i32,
    /// The dead and the wounded of all countries
    pub casualties: i64,
    /// The countries in the war, and those that left it with losses and still exist, each with its
    /// dead and wounded
    pub sides: Vec<(CountryIdx, i64)>,
}

/// The wars that still run, the most casualties first
pub(crate) fn running_wars(
    save: &Gamestate<'_>,
    world: &World,
    country_row: impl Fn(CountryId) -> Option<CountryIdx>,
) -> Vec<War> {
    let plays = || save.diplomatic_plays.values();
    let mut running: Vec<_> = save
        .wars
        .iter()
        .filter(|(_, war)| !war.dead)
        .filter_map(|(id, war)| {
            let play = plays().find(|x| x.war == Some(id))?;
            let mut demand = world.game.data.demand_name(play.kind).into_owned();
            // The other kinds name a state too, and it says nothing of them
            if play.kind.ends_with("_state") || play.kind.ends_with("_port") {
                let state = world.states().find(|(_, x)| Some(x.id) == play.state);
                if let Some((_, state)) = state {
                    demand = format!("{demand}, {}", state.name);
                }
            }
            let lost = |country| {
                let of_country = play.casualties.iter().filter(|x| x.country == country);
                of_country.map(|x| x.total()).sum::<i64>()
            };
            let fighting = war.war_participants.iter().map(|x| x.country);
            let mut sides: Vec<_> = fighting
                .chain(play.casualties.iter().map(|x| x.country))
                .filter_map(|id| Some((country_row(id)?, lost(id))))
                .collect();
            sides.sort_unstable();
            sides.dedup();
            Some(War {
                demand,
                initiator: country_row(play.initiator)?,
                target: country_row(play.target)?,
                start_day: day_number(&war.start_date?),
                casualties: play.casualties.iter().map(|x| x.total()).sum(),
                sides,
            })
        })
        .collect();
    running.sort_by_key(|x| std::cmp::Reverse(x.casualties));
    running
}

impl World {
    /// The most casualties first. Of an ended war, the save does not keep who fought it.
    pub fn running_wars(&self) -> &[War] {
        &self.wars
    }
}
