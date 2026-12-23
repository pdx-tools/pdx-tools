use crate::{
    models::{
        BattleInfo, BattleSide, CountryCasualties, CountryWar, FortFall, LeaderStats,
        ProvinceConquer, RawWarInfo, SingleCountryWarCasualties, War, WarInfo, WarInfoSide,
        WarOutcome, WarOverview, WarParticipant,
    },
    tag_filter::TagFilter,
    workspace::Eu4Workspace,
};
use eu4game::province_control::{DatedTag, ProvinceControl, ProvinceTracking};
use eu4save::{
    CountryTag, Eu4Date,
    models::{
        CountryEvent, ProvinceEvent, ProvinceEventValue, ProvinceHistory, WarEvent, WarHistory,
    },
    query::ProvinceOwnerChange,
};
use std::{
    collections::{HashMap, HashSet},
    sync::{Mutex, PoisonError},
};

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
        let save_game_query = self.save_game();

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

    /// Previous and active wars that can open a war report
    pub(crate) fn listed_wars(&self) -> impl Iterator<Item = WarOverview<'_>> {
        let game = &self.query.save().game;
        let prev = game.previous_wars.iter().map(WarOverview::from);
        let act = game.active_wars.iter().map(WarOverview::from);
        prev.chain(act)
            .filter(|x| !x.name.is_empty() && x.original_attacker.is_some())
    }

    pub fn wars(&self, filter: &TagFilter) -> Vec<War> {
        let tags = self.matching_tags(filter);
        self.listed_wars()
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
    ) -> Option<LeaderStats> {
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
            .map(|x| LeaderStats {
                fire: x.fire,
                shock: x.shock,
                maneuver: x.maneuver,
            })
    }

    pub fn country_casualties(&self, tag: CountryTag) -> Vec<SingleCountryWarCasualties> {
        self.listed_wars()
            .filter_map(|x| {
                let war = self.war_info(&x);
                let members = war.attackers.members.iter();
                let member = members.chain(&war.defenders.members).find(|m| {
                    let resolved = self.tag_resolver.resolve(m.country.tag, m.joined);
                    resolved.map_or(m.country.tag, |r| r.current) == tag
                })?;
                Some(SingleCountryWarCasualties {
                    losses: member.losses,
                    start: war.start_date,
                    end: war.end_date,
                    war: war.name,
                })
            })
            .collect()
    }

    /// The wars of a country since the game's start, past and running. A
    /// participant is recorded under the tag it held then, so a country that
    /// changed its tag keeps the wars of its former tags.
    pub fn country_wars(&self, tag: CountryTag) -> Vec<CountryWar> {
        let start = self.query.save().game.start_date;
        self.listed_wars()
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
                    tag: member.country.tag,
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
                // A member that rejoins is back in the war, so its earlier exit goes
                WarEvent::AddAttacker(x) => {
                    joined.insert(x, date);
                    exited.remove(x);
                    attackers.insert(x);
                }
                WarEvent::AddDefender(x) => {
                    joined.insert(x, date);
                    exited.remove(x);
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
            outcome: war.outcome.map(|x| match x {
                eu4save::models::WarOutcome::WhitePeace => WarOutcome::WhitePeace,
                eu4save::models::WarOutcome::AttackerWon => WarOutcome::AttackerWon,
                eu4save::models::WarOutcome::DefenderWon => WarOutcome::DefenderWon,
            }),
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
                    // Commanders are looked up among their side's members,
                    // so the same name on each side is two commanders
                    let mut stats = |is_attacker: bool, side: &eu4save::models::BattleSide| {
                        let name = side.commander.as_ref()?;
                        let members = if is_attacker { &attackers } else { &defenders };
                        *commanders
                            .entry((is_attacker, name.clone()))
                            .or_insert_with(|| {
                                self.commander_stats(*date, members.iter().copied(), name)
                            })
                    };
                    let attacker_commander_stats = stats(true, &b.attacker);
                    let defender_commander_stats = stats(false, &b.defender);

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
                        attacker_won: b.attacker_won,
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
        let province_changes = self.war_province_changes(&result);
        let fort_falls = self.war_fort_falls(&result);
        Some(WarInfo {
            name: result.name,
            start_date: result.start_date,
            end_date: result.end_date,
            days: result.days,
            attackers: result.attackers,
            defenders: result.defenders,
            battles,
            province_changes,
            fort_falls,
            outcome: result.outcome,
        })
    }

    /// Provinces that went from one side to the other on a day that a member
    /// made peace. Unrelated transfers between the sides on such a day count too.
    pub(crate) fn war_province_changes(&self, info: &RawWarInfo) -> Vec<ProvinceConquer> {
        let country = |tag, date| {
            let resolved = self.tag_resolver.resolve(tag, date);
            resolved.map_or(tag, |x| x.stored)
        };
        let members = |side: &WarInfoSide| {
            let members = side.members.iter().map(|x| {
                let tag = x.country.tag;
                (country(tag, x.joined), tag)
            });
            members.collect::<HashMap<_, _>>()
        };
        let attackers = members(&info.attackers);
        let defenders = members(&info.defenders);

        let save = self.query.save();
        let provinces = &save.game.provinces;
        // The history names the last owner by the tag it had when it took the
        // province, which it can have switched since
        let taken = |change: &ProvinceOwnerChange| {
            let history = &provinces.get(&change.province)?.history;
            let events = history.events.iter().rev();
            let mut events = events.skip_while(|(date, _)| *date > change.date);
            let took = events.find(
                |(_, event)| matches!(event, ProvinceEvent::Owner(tag) if *tag == change.from),
            );
            took.map(|(date, _)| *date)
        };

        let members = info.attackers.members.iter().chain(&info.defenders.members);
        let mut peaces = members.filter_map(|x| x.exited).collect::<Vec<_>>();
        peaces.sort_unstable();
        peaces.dedup();

        let attacking = |tag| info.attackers.members.iter().any(|x| x.country.tag == tag);
        let defending = |tag| info.defenders.members.iter().any(|x| x.country.tag == tag);

        let changes = peaces
            .into_iter()
            .flat_map(|date| self.province_owners.events_on(date))
            .filter_map(|x| {
                // A country released under a tag that another gave up resolves
                // to the other, so members named by the history come first
                if (attacking(x.from) && defending(x.to)) || (defending(x.from) && attacking(x.to))
                {
                    return Some(x.clone());
                }

                let from = country(x.from, taken(x).unwrap_or(save.game.start_date));
                let to = country(x.to, x.date);
                let ceded = attackers.get(&from).zip(defenders.get(&to));
                let (from, to) = ceded.or_else(|| defenders.get(&from).zip(attackers.get(&to)))?;
                Some(ProvinceOwnerChange {
                    from: *from,
                    to: *to,
                    ..x.clone()
                })
            });
        self.province_conquered(changes)
    }

    /// Forts and capitals captured by a member of one side from a member of
    /// the other while both fought. Changes on the day a member made peace
    /// are that peace's returns and transfers.
    ///
    /// The captures come from the replay that the political map shows, so the
    /// two agree on who took a province.
    pub(crate) fn war_fort_falls(&self, info: &RawWarInfo) -> Vec<FortFall> {
        let save = self.query.save();
        let end = info.end_date.unwrap_or(save.meta.date);

        // Province history names a country by its tag at the time, so a member
        // that later switched tags is matched as the same country
        let country = |tag, date| {
            self.tag_resolver
                .resolve(tag, date)
                .map_or(tag, |x| x.current)
        };
        let attackers = info.attackers.members.iter().map(|x| (true, x));
        let members = (attackers.chain(info.defenders.members.iter().map(|x| (false, x))))
            .map(|(attacking, x)| (country(x.country.tag, x.joined), attacking, x))
            .collect::<Vec<_>>();
        let fighting = |held: DatedTag, date| {
            let country = country(held.tag, held.date);
            let mut fighting = members.iter().filter(|(c, _, x)| {
                *c == country && x.joined <= date && x.exited.is_none_or(|e| date < e)
            });
            fighting
                .next()
                .map(|(_, attacking, x)| (*attacking, &x.country))
        };
        let capital = |tag, date| {
            let history = &self.query.country(&tag)?.history;
            let moves = history.events.iter().take_while(|(d, _)| *d <= date);
            let moves = moves.filter_map(|(_, event)| match event {
                CountryEvent::Capital(id) => Some(*id),
                _ => None,
            });
            moves.last().or(history.capital)
        };
        fn is_fort(key: &str, value: &ProvinceEventValue) -> bool {
            key.starts_with("fort_") && !matches!(value, ProvinceEventValue::Bool(false))
        }
        let has_fort = |history: &ProvinceHistory, date| {
            let mut forts = (history.other.iter())
                .filter(|(key, value)| is_fort(key, value))
                .map(|(key, _)| key.as_str())
                .collect::<Vec<_>>();
            for (_, event) in history.events.iter().take_while(|(d, _)| *d <= date) {
                if let ProvinceEvent::KV((key, value)) = event
                    && key.starts_with("fort_")
                {
                    forts.retain(|x| x != key);
                    if is_fort(key, value) {
                        forts.push(key);
                    }
                }
            }
            !forts.is_empty()
        };

        let control = self.war_control.get_or_init(|| {
            Mutex::new(ProvinceControl::new(
                &self.query,
                &self.province_owners,
                &self.nation_events,
                &self.tag_resolver,
                ProvinceTracking::OwnerAndController,
            ))
        });
        // The rewind undoes whatever a replay that panicked left
        let mut control = control.lock().unwrap_or_else(PoisonError::into_inner);
        control.rewind();

        let mut result = Vec::new();
        control.advance_observing(end, |capture| {
            let date = capture.date;
            let (Some((by_attackers, by)), Some((from_attackers, lost))) =
                (fighting(capture.by, date), fighting(capture.from, date))
            else {
                return;
            };
            let Some(province) = save.game.provinces.get(&capture.province) else {
                return;
            };
            if by_attackers != from_attackers
                && (capital(capture.owner.tag, date) == Some(capture.province)
                    || has_fort(&province.history, date))
            {
                // A fall back into its owner's camp undoes an earlier one
                let owners = fighting(capture.owner, date);
                result.push(FortFall {
                    date,
                    province_id: capture.province,
                    name: province.name.clone(),
                    taken_by: by.clone(),
                    taken_from: lost.clone(),
                    retaken: owners.is_some_and(|(attacking, _)| attacking == by_attackers),
                });
            }
        });

        result.sort_by_key(|x| (x.date, x.province_id));
        result
    }
}
