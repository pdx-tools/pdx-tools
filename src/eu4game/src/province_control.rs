use eu4save::{
    CountryTag, Eu4Date, ProvinceId, TagResolver, TagResolverDated,
    models::{ProvinceEvent, WarEvent},
    query::{NationEventKind, NationEvents, ProvinceOwners, Query},
};
use std::collections::HashMap;

/// The province data that [ProvinceControl] keeps current.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProvinceTracking {
    OnlyOwner,
    OwnerAndController,
}

/// A tag and the date on which the save recorded it. Give the two to a tag
/// resolver to find the tag that the country has later.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DatedTag {
    pub date: Eu4Date,
    pub tag: CountryTag,
}

impl DatedTag {
    /// Return the tag that the country has on the date of the resolver
    pub fn current(self, resolver: &TagResolverDated) -> CountryTag {
        resolver
            .resolve(self.tag, self.date)
            .map(|x| x.current)
            .unwrap_or(self.tag)
    }
}

/// A nation that took control of a province from another, as in a siege or
/// an owner's recapture. A new owner that takes control, as at a peace or an
/// inheritance, makes no capture, and neither does a peace that gives an
/// occupation back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Capture {
    pub date: Eu4Date,
    pub province: ProvinceId,
    pub from: DatedTag,
    pub by: DatedTag,
    pub owner: DatedTag,
}

/// Saves do not record when a rebel occupation ends
const REBELS: CountryTag = CountryTag::new(*b"REB");

/// Replays the owner and controller history of all provinces up to a date.
///
/// Saves do not record when an occupation ends at a peace. To find it, the
/// replay keeps the occupations of each pair of nations at war, and gives the
/// provinces back to their owners when the pair makes peace: when their war
/// ends, or when either of them leaves it in a separate peace.
#[derive(Debug)]
pub struct ProvinceControl {
    owners: Vec<Holder>,
    controllers: Vec<Holder>,
    conflicts: HashMap<(CountryTag, CountryTag), Vec<ProvinceId>>,
    events: Vec<ControlEvent>,
    event_index: usize,

    /// The state at the start date, kept so a rewind is a copy and not a
    /// second pass over the save.
    initial_owners: Vec<Holder>,
}

/// The owner or controller of a province
#[derive(Debug, Clone, Copy)]
struct Holder {
    recorded: DatedTag,
    nation: CountryTag,
}

#[derive(Debug)]
struct ControlEvent {
    date: Eu4Date,
    kind: ControlEventKind,
}

#[derive(Debug)]
enum ControlEventKind {
    Owner {
        province: ProvinceId,
        owner: Holder,
    },
    Controller {
        province: ProvinceId,
        controller: Holder,
        /// No owner was recorded on the day, so a new controller took it
        captured: bool,
    },
    Peace {
        pairs: Vec<(CountryTag, CountryTag)>,
    },
}

/// Return the tag that the nation which has the tag on the date is stored
/// under. The stored tag does not change when the nation switches tags, so
/// it identifies the nation across the full history.
fn nation(tag_resolver: &TagResolver, tag: CountryTag, date: Eu4Date) -> CountryTag {
    tag_resolver
        .resolve(tag, date)
        .map(|x| x.stored)
        .unwrap_or(tag)
}

fn holder(tag_resolver: &TagResolver, tag: CountryTag, date: Eu4Date) -> Holder {
    Holder {
        recorded: DatedTag { date, tag },
        nation: nation(tag_resolver, tag, date),
    }
}

fn slot(province: ProvinceId) -> usize {
    usize::from(province.as_u16())
}

/// Return the index of the first event after the date
fn events_until(events: &[ControlEvent], date: Eu4Date) -> usize {
    events.partition_point(|event| event.date <= date)
}

fn nation_pair(a: CountryTag, b: CountryTag) -> (CountryTag, CountryTag) {
    if a > b { (b, a) } else { (a, b) }
}

/// Return the controller at the end of each day of province history.
///
/// A day's entries are read in order: an owner takes control, as at a peace
/// or an inheritance, even if it already owned the province, and a
/// controller takes it from them. A day can list
/// several controllers, as when a siege is handed to an ally, and the last
/// one holds the province.
///
/// When a nation switches tags, the save lists its new tag as a controller of
/// each province that it holds, dated on the day it took the province, after
/// that day's capture. Such an entry is no change of hands, and is skipped:
/// on that day the tag may belong to another country or to none.
fn controller_changes(
    query: &Query,
    nation_events: &[NationEvents],
    tag_resolver: &TagResolver,
) -> Vec<ControlEvent> {
    let mut adoptions: HashMap<CountryTag, Vec<(Eu4Date, CountryTag)>> = HashMap::new();
    for nation in nation_events {
        for event in &nation.events {
            if let NationEventKind::TagSwitch(tag) = event.kind {
                adoptions
                    .entry(tag)
                    .or_default()
                    .push((event.date, nation.stored));
            }
        }
    }

    let renamed = |current, tag, date| {
        adoptions.get(&tag).is_some_and(|switches| {
            let current = nation(tag_resolver, current, date);
            switches
                .iter()
                .any(|&(switched, by)| switched >= date && by == current)
        })
    };

    let mut result = Vec::new();
    for (&province, data) in &query.save().game.provinces {
        let mut controller = data.history.owner;
        for day in data.history.events.chunk_by(|(a, _), (b, _)| a == b) {
            let date = day[0].0;
            let mut day_controller = None;
            let mut captured = true;
            for (_, event) in day {
                day_controller = match event {
                    ProvinceEvent::Owner(tag) => {
                        captured = false;
                        Some(*tag)
                    }
                    ProvinceEvent::Controller(x)
                        if x.tag != REBELS
                            && !day_controller
                                .or(controller)
                                .is_some_and(|current| renamed(current, x.tag, date)) =>
                    {
                        Some(x.tag)
                    }
                    _ => continue,
                };
            }

            if let Some(tag) = day_controller {
                controller = Some(tag);
                result.push(ControlEvent {
                    date,
                    kind: ControlEventKind::Controller {
                        province,
                        controller: holder(tag_resolver, tag, date),
                        captured,
                    },
                });
            }
        }
    }

    result
}

/// Return the peaces of each war: a member that leaves makes peace with the
/// other side, and a war that ends makes peace between its sides.
fn peaces(query: &Query, tag_resolver: &TagResolver) -> Vec<ControlEvent> {
    let save = query.save();
    let ended = save.game.previous_wars.iter().map(|x| (&x.history, true));
    let ongoing = save.game.active_wars.iter().map(|x| (&x.history, false));

    let mut result = Vec::new();
    for (history, has_ended) in ended.chain(ongoing) {
        // Use the nation and not the tag. A tag switch during the war gives
        // the peace a different tag than the occupation, and the occupation
        // then stays forever.
        let mut attackers = Vec::new();
        let mut defenders = Vec::new();
        for (date, event) in &history.events {
            let (member, enemies) = match event {
                WarEvent::AddAttacker(x) => {
                    attackers.push(nation(tag_resolver, *x, *date));
                    continue;
                }
                WarEvent::AddDefender(x) => {
                    defenders.push(nation(tag_resolver, *x, *date));
                    continue;
                }
                // A member that left makes no later peace in the war
                WarEvent::RemoveAttacker(x) => {
                    let member = nation(tag_resolver, *x, *date);
                    attackers.retain(|x| *x != member);
                    (member, &defenders)
                }
                WarEvent::RemoveDefender(x) => {
                    let member = nation(tag_resolver, *x, *date);
                    defenders.retain(|x| *x != member);
                    (member, &attackers)
                }
                WarEvent::Battle(_) => continue,
            };

            result.push(ControlEvent {
                date: *date,
                kind: ControlEventKind::Peace {
                    pairs: enemies.iter().map(|x| nation_pair(member, *x)).collect(),
                },
            });
        }

        if has_ended {
            let date = history
                .events
                .last()
                .map_or(save.meta.date, |(date, _)| *date);
            let pairs = attackers
                .iter()
                .flat_map(|a| defenders.iter().map(|d| nation_pair(*a, *d)))
                .collect();
            result.push(ControlEvent {
                date,
                kind: ControlEventKind::Peace { pairs },
            });
        }
    }

    result
}

impl ProvinceControl {
    pub fn new(
        query: &Query,
        province_owners: &ProvinceOwners,
        nation_events: &[NationEvents],
        tag_resolver: &TagResolver,
        tracking: ProvinceTracking,
    ) -> Self {
        let start = Eu4Date::from_ymd(1, 1, 1);
        let owners: Vec<_> = province_owners
            .initial
            .iter()
            .map(|tag| holder(tag_resolver, *tag, start))
            .collect();

        let mut events: Vec<_> = province_owners
            .changes
            .iter()
            .map(|change| ControlEvent {
                date: change.date,
                kind: ControlEventKind::Owner {
                    province: change.province,
                    owner: holder(tag_resolver, change.to, change.date),
                },
            })
            .collect();

        let controllers = if tracking == ProvinceTracking::OwnerAndController {
            events.extend(controller_changes(query, nation_events, tag_resolver));
            events.extend(peaces(query, tag_resolver));
            owners.clone()
        } else {
            Vec::new()
        };

        // The sort must be stable: on the same date, an owner change must
        // come before the day's controller, and a capture before a peace.
        events.sort_by_key(|a| a.date);

        ProvinceControl {
            initial_owners: owners.clone(),
            owners,
            controllers,
            conflicts: HashMap::new(),
            events,
            event_index: 0,
        }
    }

    /// Return the owner of the province
    pub fn owner(&self, province: ProvinceId) -> Option<DatedTag> {
        self.owners.get(slot(province)).map(|x| x.recorded)
    }

    /// Return the controller of the province. There is no controller when
    /// only the owner is tracked.
    pub fn controller(&self, province: ProvinceId) -> Option<DatedTag> {
        self.controllers.get(slot(province)).map(|x| x.recorded)
    }

    /// Return the number of province slots, which is one more than the
    /// largest province id
    pub fn province_slots(&self) -> usize {
        self.owners.len()
    }

    /// Go back to the start date. The sorted events stay; only the running
    /// state is restored.
    pub fn rewind(&mut self) {
        self.owners.clone_from(&self.initial_owners);
        if !self.controllers.is_empty() {
            self.controllers.clone_from(&self.initial_owners);
        }
        self.conflicts.clear();
        self.event_index = 0;
    }

    /// Apply all events up to and including the date. The date must not be
    /// before the date of the last call, unless there was a rewind.
    pub fn advance_to(&mut self, date: Eu4Date) {
        self.advance_observing(date, |_| {});
    }

    /// Apply all events up to and including the date, as
    /// [advance_to](Self::advance_to) does, and pass each capture on the way
    /// to the observer in date order.
    pub fn advance_observing(&mut self, date: Eu4Date, mut observe: impl FnMut(Capture)) {
        let remaining_events = &self.events[self.event_index..];
        let pos = events_until(remaining_events, date);
        let events = &remaining_events[..pos];
        self.event_index += pos;

        for event in events {
            match &event.kind {
                ControlEventKind::Owner { province, owner } => {
                    self.owners[slot(*province)] = *owner;
                }
                ControlEventKind::Controller {
                    province,
                    controller,
                    captured,
                } => {
                    let ind = slot(*province);
                    let from = std::mem::replace(&mut self.controllers[ind], *controller);
                    if *captured && from.nation != controller.nation {
                        observe(Capture {
                            date: event.date,
                            province: *province,
                            from: from.recorded,
                            by: controller.recorded,
                            owner: self.owners[ind].recorded,
                        });
                    }

                    let owner = self.owners[ind].nation;
                    if owner != controller.nation {
                        let provs = self
                            .conflicts
                            .entry(nation_pair(owner, controller.nation))
                            .or_default();
                        provs.push(*province);
                    }
                }
                ControlEventKind::Peace { pairs } => {
                    for pair in pairs {
                        let Some(provinces) = self.conflicts.remove(pair) else {
                            continue;
                        };

                        for province in provinces {
                            // A province taken since by a third nation stays
                            // with them
                            let ind = slot(province);
                            let controller = self.controllers[ind].nation;
                            if controller == pair.0 || controller == pair.1 {
                                self.controllers[ind] = self.owners[ind];
                            }
                        }
                    }
                }
            }
        }
    }
}
