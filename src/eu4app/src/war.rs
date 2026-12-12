use crate::{
    models::{
        BattleInfo, BattleSide, CountryCasualties, CountryWar, RawWarInfo,
        SingleCountryWarCasualties, War, WarInfo, WarInfoSide, WarOverview, WarParticipant,
    },
    tag_filter::TagFilter,
    workspace::Eu4Workspace,
};
use eu4game::SaveGameQuery;
use eu4save::{
    CountryTag, Eu4Date, PdsDate,
    models::{WarEvent, WarHistory},
};
use std::collections::{HashMap, HashSet};

/// The members of a losses record that count men lost on land: infantry,
/// cavalry and artillery, each in battle and to attrition.
pub(crate) const LAND_LOSSES: [usize; 6] = [0, 1, 3, 4, 6, 7];

pub(crate) fn create_losses(data: &[i32]) -> [u32; 21] {
    let mut values = [0u32; 21];
    const LOSSES_MAX: i32 = i32::MAX / 1000;
    const LOSSES_MIN: i32 = -LOSSES_MAX;
    for (&x, y) in data.iter().zip(values.iter_mut()) {
        *y += match x {
            0.. => x as u32,
            LOSSES_MIN..=-1 => (x + 2 * LOSSES_MAX) as u32,
            _ => x.unsigned_abs(),
        };
    }
    values
}

impl Eu4Workspace<'_> {
    pub fn war_losses(&self, filter: &TagFilter) -> Vec<CountryCasualties> {
        let countries = self.matching_tags(filter);
        let save_game_query = SaveGameQuery::new(&self.query, &self.game);

        self.query
            .save()
            .game
            .countries
            .iter()
            .filter(|(tag, _)| countries.contains(tag))
            .map(|(tag, c)| CountryCasualties {
                tag: *tag,
                name: save_game_query.localize_country(tag),
                losses: create_losses(&c.losses.members),
            })
            .collect()
    }

    pub fn wars(&self, filter: &TagFilter) -> Vec<War> {
        let tags = self.matching_tags(filter);
        let previous_wars = &self.query.save().game.previous_wars;
        let active_wars = &self.query.save().game.active_wars;
        let prev = previous_wars.iter().map(WarOverview::from);
        let act = active_wars.iter().map(WarOverview::from);

        prev.chain(act)
            .filter(|x| !x.name.is_empty() && x.original_attacker.is_some())
            .map(|x| {
                let battles = x
                    .history
                    .events
                    .iter()
                    .filter(|(_d, event)| matches!(event, WarEvent::Battle(_)))
                    .count();

                let war = self.war_info(&x);
                War {
                    name: war.name,
                    start_date: war.start_date,
                    end_date: war.end_date,
                    days: war.days,
                    attackers: war.attackers,
                    defenders: war.defenders,
                    battles,
                }
            })
            .filter(|war| war.start_date > self.query.save().game.start_date)
            .filter(|war| {
                let mut all_participants = war
                    .attackers
                    .members
                    .iter()
                    .chain(war.defenders.members.iter());

                all_participants.any(|part| {
                    tags.contains(
                        &self
                            .tag_resolver
                            .resolve(part.country.tag, part.joined)
                            .map(|x| x.current)
                            .unwrap_or(part.country.tag),
                    )
                })
            })
            .collect::<Vec<_>>()
    }

    fn commander_stats<'a>(
        &'a self,
        date: Eu4Date,
        tags: impl Iterator<Item = &'a CountryTag>,
        commander: &str,
    ) -> String {
        tags.filter_map(|tag| self.query.country(tag))
            .flat_map(|country| {
                let leaders = country
                    .history
                    .events
                    .iter()
                    .rev()
                    .skip_while(|(d, _)| d > &date)
                    .map(|(_, event)| event)
                    .filter_map(|x| x.as_leader());

                let merc_leaders = country
                    .mercenary_companies
                    .iter()
                    .flat_map(|x| x.leader.as_ref());

                leaders.chain(merc_leaders)
            })
            .find(|leader| leader.name == commander)
            .map(|x| format!("({} / {} / {} / {})", x.fire, x.shock, x.maneuver, x.siege))
            .unwrap_or_else(|| String::from("(? / ? / ? / ?)"))
    }

    pub fn country_casualties(&self, tag: CountryTag) -> Vec<SingleCountryWarCasualties> {
        let previous_wars = self.query.save().game.previous_wars.iter().filter_map(|x| {
            x.participants.iter().find(|p| p.tag == tag).map(|p| {
                let start = x.history.events.first().map(|(date, _)| *date);
                let end = x.history.events.last().map(|(date, _)| *date);
                let total_participation: f64 =
                    x.participants.iter().map(|o| f64::from(o.value)).sum();
                let share = if total_participation > 0.0 {
                    f64::from(p.value) / total_participation
                } else {
                    0.0
                };
                (x, p, share, start, end)
            })
        });

        let mut result = Vec::new();
        for (war, participant, participation_percent, start, end) in previous_wars {
            result.push(SingleCountryWarCasualties {
                war: war.name.clone(),
                losses: create_losses(&participant.losses.members),
                participation: participant.value,
                participation_percent,
                start: start.map(|x| x.iso_8601().to_string()),
                end: end.map(|x| x.iso_8601().to_string()),
            });
        }

        result
    }

    /// The wars of a country since the game's start, past and running. A
    /// participant is recorded under the tag it held then, so a country that
    /// changed its tag keeps the wars of its former tags.
    pub fn country_wars(&self, tag: CountryTag) -> Vec<CountryWar> {
        let game = &self.query.save().game;
        let start = game.start_date;
        let previous = game.previous_wars.iter().map(WarOverview::from);
        let active = game.active_wars.iter().map(WarOverview::from);
        previous
            .chain(active)
            .filter(|war| !war.name.is_empty() && war.original_attacker.is_some())
            .filter_map(|war| {
                let info = self.war_info(&war);
                let attackers = info.attackers.members.iter().map(|x| (false, x));
                let defenders = info.defenders.members.iter().map(|x| (true, x));
                let (defender, member) = attackers.chain(defenders).find(|(_, member)| {
                    let held = member.country.tag;
                    let resolved = self.tag_resolver.resolve(held, member.joined);
                    resolved.map_or(held, |x| x.current) == tag
                })?;
                Some(CountryWar {
                    joined: member.joined,
                    // A war ends for everyone left in it at its peace.
                    exited: member.exited.or(info.end_date),
                    defender,
                    men_lost: LAND_LOSSES.map(|i| member.losses[i]).iter().sum(),
                    name: info.name,
                })
            })
            // The game closes the wars of the history before the start on the
            // start day; a war declared that day ends later, so it stays.
            .filter(|war| war.exited.is_none_or(|exit| exit > start))
            .collect()
    }

    pub(crate) fn war_info(&self, war: &WarOverview) -> RawWarInfo {
        let mut attackers = HashSet::new();
        let mut joined = HashMap::new();
        let mut exited = HashMap::new();

        let start_date = war.history.events.iter().map(|(date, _)| date).min();
        let start_date = start_date.copied().unwrap_or_else(eu4save::eu4_start_date);
        let last_date = war.history.events.iter().map(|(date, _)| date).max();
        let last_date = last_date.copied();

        for (date, event) in &war.history.events {
            match event {
                WarEvent::AddAttacker(x) => {
                    joined.insert(x, date);
                    attackers.insert(x);
                }
                WarEvent::AddDefender(x) => {
                    joined.insert(x, date);
                }
                WarEvent::RemoveAttacker(x) => {
                    exited.insert(x, date);
                }
                WarEvent::RemoveDefender(x) => {
                    exited.insert(x, date);
                }
                WarEvent::Battle(_) => {}
            }
        }

        let mut attacker_participants = Vec::new();
        let mut defender_participants = Vec::new();

        let mut total_attacker_participation: f64 = 0.0;
        let mut total_defender_participation: f64 = 0.0;
        for participant in war.participants {
            if attackers.contains(&participant.tag) {
                total_attacker_participation += f64::from(participant.value);
            } else {
                total_defender_participation += f64::from(participant.value);
            }
        }

        for participant in war.participants {
            let exit = exited
                .get(&participant.tag)
                .filter(|&&&x| matches!(last_date, Some(e) if e >= x))
                .map(|&&x| x);

            let join = joined
                .get(&participant.tag)
                .filter(|&&&x| start_date < x)
                .map(|&&x| x)
                .unwrap_or(start_date);

            let mut participant = WarParticipant {
                country: self.localize_tag(participant.tag),
                participation: participant.value,
                participation_percent: f64::from(participant.value),
                losses: create_losses(&participant.losses.members),
                joined: join,
                exited: exit,
            };

            let is_attacker = attackers.contains(&participant.country.tag);
            let side_participation = if is_attacker {
                total_attacker_participation
            } else {
                total_defender_participation
            };

            // A side that nobody scored participation on has no shares to give
            if side_participation > 0.0 {
                participant.participation_percent /= side_participation;
            }

            if is_attacker {
                attacker_participants.push(participant);
            } else {
                defender_participants.push(participant);
            }
        }

        let days = if let Some(d) = (!war.is_active).then_some(last_date).flatten() {
            start_date.days_until(&d)
        } else {
            start_date.days_until(&self.query.save().meta.date)
        };

        RawWarInfo {
            name: String::from(war.name),
            start_date,
            end_date: if war.is_active { None } else { last_date },
            days,
            attackers: WarInfoSide {
                original: self.localize_tag(war.original_attacker),
                members: attacker_participants,
            },
            defenders: WarInfoSide {
                original: self.localize_tag(war.original_defender),
                members: defender_participants,
            },
        }
    }

    fn battle_info(&self, history: &WarHistory) -> Vec<BattleInfo> {
        let mut attackers = HashSet::new();
        let mut defenders = HashSet::new();
        let mut battles = Vec::new();
        let mut commanders = HashMap::new();

        for (date, event) in &history.events {
            match event {
                WarEvent::AddAttacker(x) => {
                    attackers.insert(x);
                }
                WarEvent::AddDefender(x) => {
                    defenders.insert(x);
                }
                WarEvent::RemoveAttacker(x) => {
                    attackers.remove(x);
                }
                WarEvent::RemoveDefender(x) => {
                    defenders.remove(x);
                }
                WarEvent::Battle(b) => {
                    let attacker_commander_stats = match b.attacker.commander.as_ref() {
                        Some(name) => {
                            let stats = commanders.entry(name).or_insert_with(|| {
                                self.commander_stats(
                                    *date,
                                    attackers.iter().copied(),
                                    name.as_str(),
                                )
                            });
                            Some(stats.clone())
                        }
                        None => None,
                    };

                    let defender_commander_stats = match b.defender.commander.as_ref() {
                        Some(name) => {
                            let stats = commanders.entry(name).or_insert_with(|| {
                                self.commander_stats(
                                    *date,
                                    defenders.iter().copied(),
                                    name.as_str(),
                                )
                            });
                            Some(stats.clone())
                        }
                        None => None,
                    };

                    let attacker = BattleSide::new(
                        &b.attacker,
                        self.localize_tag(b.attacker.country),
                        attacker_commander_stats,
                    );
                    let defender = BattleSide::new(
                        &b.defender,
                        self.localize_tag(b.defender.country),
                        defender_commander_stats,
                    );

                    let x = BattleInfo {
                        name: b.name.clone(),
                        date: *date,
                        location: b.location.as_u16(),
                        loser_alliance: b.loser_alliance,
                        winner_alliance: b.winner_alliance,
                        attacker_won: b.attacker_won,
                        forces: attacker.forces() + defender.forces(),
                        losses: attacker.losses + defender.losses,
                        attacker,
                        defender,
                    };
                    battles.push(x)
                }
            }
        }

        battles
    }

    pub fn war(&self, name: &str) -> Option<WarInfo> {
        let active_war = self
            .query
            .save()
            .game
            .active_wars
            .iter()
            .find(|x| x.name == name);

        let previous_war = self
            .query
            .save()
            .game
            .previous_wars
            .iter()
            .find(|x| x.name == name);

        let war = active_war
            .map(WarOverview::from)
            .or_else(|| previous_war.map(WarOverview::from))?;

        let battles = self.battle_info(war.history);
        let result = self.war_info(&war);
        Some(WarInfo {
            name: result.name,
            start_date: result.start_date,
            end_date: result.end_date,
            days: result.days,
            attackers: result.attackers,
            defenders: result.defenders,
            battles,
        })
    }
}
