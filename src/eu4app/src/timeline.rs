use crate::{
    map::WASTELAND,
    models::{MapPayloadKind, TimelineKind},
    workspace::Eu4Workspace,
};
use eu4game::province_control::{DatedTag, ProvinceControl, ProvinceTracking};
use eu4save::{
    CountryTag, Eu4Date, ProvinceId, TagHistory,
    models::CountryEvent,
    query::{NationEventKind, ReligionIndex},
};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Copy, Clone, Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Eu4DateComponents {
    pub year: i16,
    pub month: u8,
    pub day: u8,
}

impl From<eu4save::Eu4Date> for Eu4DateComponents {
    fn from(date: eu4save::Eu4Date) -> Self {
        use eu4save::PdsDate;
        Self {
            year: date.year(),
            month: date.month(),
            day: date.day(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct TimelineNote {
    pub key: String,
    pub label: String,
    pub date: Eu4DateComponents,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct TimelineData {
    pub available: bool,
    pub start: Eu4DateComponents,
    pub end: Eu4DateComponents,
    pub change_days: Vec<u32>,
    pub change_counts: Vec<u32>,
    pub notes: Vec<TimelineNote>,
}

impl Eu4Workspace<'_> {
    pub(crate) fn historical_map_color(
        &self,
        date: eu4save::Eu4Date,
        kind: MapPayloadKind,
    ) -> Vec<u8> {
        match kind {
            MapPayloadKind::Religion => {
                let mut timelapse = ReligionTimelapse::new(self);
                timelapse.advance_to(self, date)
            }
            MapPayloadKind::Battles => {
                let mut timelapse = BattleTimelapse::new(self);
                let prep_date = date.add_days(-365).max(self.query.save().game.start_date);
                let _ = timelapse.advance_to(self, prep_date);
                timelapse.advance_to(self, date)
            }
            _ => {
                let mut timelapse = PoliticalTimelapse::new(self);
                timelapse.advance_to(self, date)
            }
        }
    }

    /// Paint the map as it was a number of days after the start. A step to a
    /// later day of the same kind replays only the events in between.
    pub fn timeline_advance(&mut self, kind: TimelineKind, day: i32) -> TimelapseItem {
        let mut cursor = self
            .timeline_cursor
            .take()
            .filter(|x| x.kind == kind)
            .unwrap_or_else(|| TimelineCursor::new(self, kind));
        let item = cursor.advance_to(self, day);
        self.timeline_cursor = Some(cursor);
        item
    }

    /// Provinces that were settled or abandoned on a given date: an owner
    /// change with no country on one side. Colonization, a native tribe on
    /// the move, and a colony given up are all of this shape.
    fn settlement_provinces(&self) -> HashSet<(Eu4Date, ProvinceId)> {
        self.province_owners
            .changes
            .iter()
            .filter(|change| change.from == CountryTag::NONE || change.to == CountryTag::NONE)
            .map(|change| (change.date, change.province))
            .collect()
    }

    fn timeline_changes(&self, kind: TimelineKind) -> Vec<(Eu4Date, u32)> {
        use std::collections::BTreeMap;

        // The strip counts the changes a player thinks of as history: a
        // province that changes hands between countries, or changes faith.
        // Occupations come and go with every war, and colonies and tribes on
        // the move fill the map with small changes for centuries; both would
        // drown the signal. Changes up to the start date are the scenario's
        // setup, not history: province history reaches back a century before
        // the bookmark, and it all lands on day one of the strip.
        //
        // The counts are read straight from the save. A timelapse would
        // collect the same events, but also every controller change, war,
        // and color change, and then sort them all, only to be dropped.
        let save = self.query.save();
        let start = save.game.start_date;
        match kind {
            TimelineKind::Political => {
                let settlements = self.settlement_provinces();
                let mut changes: BTreeMap<Eu4Date, HashSet<ProvinceId>> = BTreeMap::new();
                for change in &self.province_owners.changes {
                    if change.date > start && !settlements.contains(&(change.date, change.province))
                    {
                        changes
                            .entry(change.date)
                            .or_default()
                            .insert(change.province);
                    }
                }
                changes
                    .into_iter()
                    .map(|(date, provinces)| (date, provinces.len() as u32))
                    .collect()
            }
            TimelineKind::Religion => {
                let settlements = self.settlement_provinces();
                let mut changes: BTreeMap<Eu4Date, HashSet<ProvinceId>> = BTreeMap::new();
                for (id, prov) in save.game.provinces.iter() {
                    for (date, event) in &prov.history.events {
                        if let eu4save::models::ProvinceEvent::Religion(religion) = event
                            && *date > start
                            && self.religion_lookup.index(religion).is_some()
                            && !settlements.contains(&(*date, *id))
                        {
                            changes.entry(*date).or_default().insert(*id);
                        }
                    }
                }
                changes
                    .into_iter()
                    .map(|(date, provinces)| (date, provinces.len() as u32))
                    .collect()
            }
            TimelineKind::Battles => {
                // The strip weighs a day by its casualties, the same measure
                // the battle timelapse paints, so a skirmish does not stand
                // as tall as a decisive battle.
                let previous = save
                    .game
                    .previous_wars
                    .iter()
                    .flat_map(|war| war.history.events.iter());
                let active = save
                    .game
                    .active_wars
                    .iter()
                    .flat_map(|war| war.history.events.iter());
                let mut losses: BTreeMap<Eu4Date, u32> = BTreeMap::new();
                for (date, event) in previous.chain(active) {
                    if let eu4save::models::WarEvent::Battle(b) = event {
                        let total = (b.attacker.losses + b.defender.losses).max(0) as u32;
                        *losses.entry(*date).or_default() += total;
                    }
                }
                losses.into_iter().filter(|(_, x)| *x > 0).collect()
            }
        }
    }

    pub fn timeline(&self, kind: TimelineKind) -> TimelineData {
        let start = self.query.save().game.start_date;
        let end = self.query.save().meta.date;
        let changes = self.timeline_changes(kind);
        let (change_days, change_counts) = changes
            .into_iter()
            .map(|(date, count)| (start.days_until(&date).max(0) as u32, count))
            .unzip();
        TimelineData {
            available: start < end,
            start: start.into(),
            end: end.into(),
            change_days,
            change_counts,
            notes: Vec::new(),
        }
    }
}

/// The province owners and controllers, and the country colors, on a date
struct OwnerTimelapse {
    control: ProvinceControl,
    country_colors: HashMap<CountryTag, [u8; 4]>,
    color_events: Vec<ColorEvent>,
    color_index: usize,
    /// The colors before any change, which are those of the save, kept so a
    /// rewind is a copy and not a second pass over the save.
    initial_colors: HashMap<CountryTag, [u8; 4]>,
}

struct ColorEvent {
    date: Eu4Date,
    tag: CountryTag,
    color: [u8; 4],
}

fn rgba(color: &[u8]) -> [u8; 4] {
    [color[0], color[1], color[2], 255]
}

/// Return the changes of country map colors, by tag and in date order. A tag
/// has its final color until its first change, and again on the date of the
/// save, as some changes go unrecorded, such as the reset of a country's
/// color when it dies.
///
/// Despite its name, a `changed_country_mapcolor_from` entry gives the color
/// that a country has from that day on. A tag switch moves histories between
/// the slots of the countries, so an entry belongs to the tag that the
/// country in its slot held that day. The entries on the day of a switch come
/// from the move, and are skipped, even though they lose the rare recolor
/// that falls on that day.
///
/// A colonial nation is drawn in a shade of its overlord's color, which the
/// save does not record: its entries hold the overlord's color. Its tag also
/// passes from colony to colony. It keeps its final color.
fn color_changes(save: &eu4save::models::Eu4Save) -> Vec<ColorEvent> {
    let histories: Vec<_> = (save.game.countries.iter())
        .map(|entry| {
            let history = TagHistory::from(entry);
            (
                entry,
                history.initial(),
                history.switches().collect::<Vec<_>>(),
            )
        })
        .collect();
    let switch_days: HashSet<(CountryTag, Eu4Date)> = (histories.iter())
        .flat_map(|(_, _, switches)| switches)
        .flat_map(|x| [(x.from, x.date), (x.to, x.date)])
        .collect();

    let mut result = Vec::new();
    for ((slot, country), initial, switches) in &histories {
        for (date, event) in &country.history.events {
            let CountryEvent::ChangedCountryMapColorFrom(color) = event else {
                continue;
            };
            let tag = (switches.iter())
                .take_while(|x| x.date <= *date)
                .last()
                .map_or(*initial, |x| x.to);
            if switch_days.contains(&(*slot, *date))
                || switch_days.contains(&(tag, *date))
                || is_colonial_tag(tag)
            {
                continue;
            }
            result.push(ColorEvent {
                date: *date,
                tag,
                color: rgba(color),
            });
        }
    }

    let changed: HashSet<_> = result.iter().map(|x| x.tag).collect();
    let finals = (save.game.countries.iter())
        .filter(|(tag, _)| changed.contains(tag))
        .map(|(tag, country)| ColorEvent {
            date: save.meta.date,
            tag: *tag,
            color: rgba(&country.colors.map_color),
        });
    result.extend(finals);
    result.sort_by_key(|x| x.date);
    result
}

fn is_colonial_tag(tag: CountryTag) -> bool {
    matches!(tag.as_bytes(), [b'C', a, b] if a.is_ascii_digit() && b.is_ascii_digit())
}

impl OwnerTimelapse {
    pub fn new(ws: &Eu4Workspace<'_>, tracking: ProvinceTracking) -> Self {
        let save = ws.query.save();
        let mut country_colors: HashMap<CountryTag, [u8; 4]> = (save.game.countries.iter())
            .map(|(tag, country)| (*tag, rgba(&country.colors.map_color)))
            .collect();
        country_colors.insert(CountryTag::NONE, [94, 94, 94, 128]);
        let color_events = color_changes(save);

        let control = ProvinceControl::new(
            &ws.query,
            &ws.province_owners,
            &ws.nation_events,
            &ws.tag_resolver,
            tracking,
        );

        OwnerTimelapse {
            control,
            initial_colors: country_colors.clone(),
            country_colors,
            color_events,
            color_index: 0,
        }
    }

    /// Go back to the start date. The sorted events stay; only the running
    /// state is restored.
    fn rewind(&mut self) {
        self.control.rewind();
        self.country_colors.clone_from(&self.initial_colors);
        self.color_index = 0;
    }

    fn advance_to(&mut self, date: Eu4Date) {
        self.control.advance_to(date);

        let remaining_events = &self.color_events[self.color_index..];
        let pos = remaining_events.partition_point(|event| event.date <= date);
        for event in &remaining_events[..pos] {
            self.country_colors.insert(event.tag, event.color);
        }
        self.color_index += pos;
    }
}

enum Timelapse {
    Political(PoliticalTimelapse),
    Religion(ReligionTimelapse),
    Battles(BattleTimelapse),
}

impl std::fmt::Debug for Timelapse {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Timelapse::Political(_) => write!(f, "Timelapse::Political"),
            Timelapse::Religion(_) => write!(f, "Timelapse::Religion"),
            Timelapse::Battles(_) => write!(f, "Timelapse::Battles"),
        }
    }
}

impl Timelapse {
    fn advance_to(&mut self, ws: &Eu4Workspace<'_>, date: Eu4Date) -> Vec<u8> {
        match self {
            Timelapse::Political(x) => x.advance_to(ws, date),
            Timelapse::Religion(x) => x.advance_to(ws, date),
            Timelapse::Battles(x) => x.advance_to(ws, date),
        }
    }

    fn rewind(&mut self) {
        match self {
            Timelapse::Political(x) => x.owners.rewind(),
            Timelapse::Religion(x) => x.rewind(),
            Timelapse::Battles(x) => x.rewind(),
        }
    }

    fn layers(&self) -> usize {
        match self {
            Timelapse::Political(_) => 2,
            Timelapse::Religion(_) | Timelapse::Battles(_) => 3,
        }
    }
}

struct PoliticalTimelapse {
    owners: OwnerTimelapse,
}

impl PoliticalTimelapse {
    pub fn new(ws: &Eu4Workspace<'_>) -> Self {
        let owners = OwnerTimelapse::new(ws, ProvinceTracking::OwnerAndController);

        Self { owners }
    }

    fn advance_to(&mut self, ws: &Eu4Workspace<'_>, date: Eu4Date) -> Vec<u8> {
        let result_len = ws.color_index.len() * 4;
        let mut result: Vec<u8> = vec![0; result_len * 2];
        let resolver = ws.tag_resolver.at(date);
        let (primary, secondary) = result.split_at_mut(result_len);
        self.owners.advance_to(date);

        for province in ws.game.provinces() {
            let prov_ind = usize::from(province.id.as_u16());
            let color = 'color: {
                if !province.is_habitable() {
                    break 'color &WASTELAND;
                }

                let Some(owner) = self.owners.control.owner(province.id) else {
                    break 'color &WASTELAND;
                };

                let tag = owner.current(&resolver);

                self.owners
                    .country_colors
                    .get(&tag)
                    .unwrap_or(&[94, 94, 94, 128])
            };

            let secondary_color = 'color: {
                if !province.is_habitable() {
                    break 'color &WASTELAND;
                }

                let Some(controller) = self.owners.control.controller(province.id) else {
                    break 'color &WASTELAND;
                };

                let tag = controller.current(&resolver);

                self.owners
                    .country_colors
                    .get(&tag)
                    .unwrap_or(&[94, 94, 94, 128])
            };

            let ind = ws.color_index[prov_ind];
            let offset = usize::from(ind) * 4;
            primary[offset..offset + 4].copy_from_slice(color);
            secondary[offset..offset + 4].copy_from_slice(secondary_color);
        }

        result
    }
}

struct ReligionEvent {
    date: Eu4Date,
    kind: ReligionEventKind,
}

#[derive(Debug)]
enum ReligionEventKind {
    ProvReligion {
        province: ProvinceId,
        new_religion: ReligionIndex,
    },
    TagReligion {
        tag: CountryTag,
        new_religion: ReligionIndex,
    },
}

struct ReligionTimelapse {
    owners: OwnerTimelapse,
    country_religions: HashMap<CountryTag, ReligionIndex>,
    religion_colors: HashMap<ReligionIndex, [u8; 4]>,

    current_religions: Vec<ReligionIndex>,
    event_index: usize,
    events: Vec<ReligionEvent>,
    initial: ReligionState,
}

#[derive(Clone)]
struct ReligionState {
    country_religions: HashMap<CountryTag, ReligionIndex>,
    current_religions: Vec<ReligionIndex>,
}

impl ReligionTimelapse {
    pub fn new(ws: &Eu4Workspace<'_>) -> Self {
        let owners = OwnerTimelapse::new(ws, ProvinceTracking::OnlyOwner);

        let religion_colors = ws
            .query
            .save()
            .game
            .religions
            .iter()
            .map(|(religion, _)| religion)
            .filter_map(|religion| {
                ws.game.religion(religion).and_then(|gr| {
                    ws.religion_lookup
                        .index(religion)
                        .map(|index| (index, [gr.color[0], gr.color[1], gr.color[2], 255]))
                })
            })
            .collect::<HashMap<_, _>>();

        let country_religions = ws
            .query
            .save()
            .game
            .countries
            .iter()
            .filter_map(|(tag, country)| {
                country
                    .history
                    .religion
                    .as_ref()
                    .or_else(|| {
                        // Colonial nations don't store what religion they
                        // started as. And annexed nations don't store their
                        // latest religion. The proper solution would be to copy
                        // the game's logic. From grotaclas:
                        //
                        // > I just did a quick test as Castile and created two
                        // > CNs. One had only animist provinces and started as
                        // > animist and the other had only sunni provinces and
                        // > started as sunni. But in both cases the starting
                        // > ruler was catholic.
                        //
                        // This seems like a lot of work to emulate for not too
                        // much gain, so we just grab the monarch's religion as
                        // an approximation
                        country
                            .history
                            .events
                            .iter()
                            .filter_map(|(_, e)| e.as_monarch())
                            .find_map(|m| m.religion.as_ref())
                    })
                    .or(country.religion.as_ref())
                    .and_then(|religion| ws.religion_lookup.index(religion))
                    .map(|index| (*tag, index))
            })
            .collect::<HashMap<_, _>>();

        let mut events =
            Vec::with_capacity(ws.province_owners.changes.len() + ws.game.total_provinces());

        for (id, prov) in ws.query.save().game.provinces.iter() {
            let extend = prov
                .history
                .events
                .iter()
                .filter_map(|(date, event)| match event {
                    eu4save::models::ProvinceEvent::Religion(new_religion) => ws
                        .religion_lookup
                        .index(new_religion)
                        .map(|i| ReligionEvent {
                            date: *date,
                            kind: ReligionEventKind::ProvReligion {
                                province: *id,
                                new_religion: i,
                            },
                        }),
                    _ => None,
                });
            events.extend(extend);
        }

        let appearances = ws
            .nation_events
            .iter()
            .filter_map(|nation| {
                let appeared = nation
                    .events
                    .iter()
                    .rfind(|event| event.kind == NationEventKind::Appeared)?;
                Some((nation.stored, appeared.date))
            })
            .collect::<HashMap<_, _>>();

        for (tag, country) in &ws.query.save().game.countries {
            let recorded = events.len();
            let extend = country
                .history
                .events
                .iter()
                .filter_map(|(date, event)| match event {
                    CountryEvent::Religion(new_religion) => ws
                        .religion_lookup
                        .index(new_religion)
                        .map(|i| ReligionEvent {
                            date: *date,
                            kind: ReligionEventKind::TagReligion {
                                tag: *tag,
                                new_religion: i,
                            },
                        }),
                    _ => None,
                });
            events.extend(extend);

            let current = country.religion.as_ref();
            let Some(new_religion) = current.and_then(|x| ws.religion_lookup.index(x)) else {
                continue;
            };
            let date = appearances
                .get(tag)
                .copied()
                .filter(|&appeared| events[recorded..].iter().all(|x| x.date < appeared))
                .unwrap_or(ws.query.save().meta.date);
            events.push(ReligionEvent {
                date,
                kind: ReligionEventKind::TagReligion {
                    tag: *tag,
                    new_religion,
                },
            });
        }

        events.sort_by_key(|a| a.date);

        let default_religion = ws
            .religion_lookup
            .index(&String::from("noreligion"))
            .or_else(|| {
                let (first_religion, _) = ws.query.save().game.religions.first()?;
                ws.religion_lookup.index(first_religion)
            });

        let mut current_religions = default_religion
            .map(|religion| vec![religion; owners.control.province_slots()])
            .unwrap_or_default();
        for (id, prov) in &ws.query.save().game.provinces {
            let first_religion = prov
                .history
                .religion
                .as_ref()
                .and_then(|x| ws.religion_lookup.index(x));

            let Some(first_religion) = first_religion else {
                continue;
            };
            let Some(religion) = current_religions.get_mut(usize::from(id.as_u16())) else {
                continue;
            };
            *religion = first_religion;
        }

        Self {
            initial: ReligionState {
                country_religions: country_religions.clone(),
                current_religions: current_religions.clone(),
            },
            owners,
            current_religions,
            country_religions,
            religion_colors,
            events,
            event_index: 0,
        }
    }

    fn rewind(&mut self) {
        self.owners.rewind();
        self.country_religions
            .clone_from(&self.initial.country_religions);
        self.current_religions
            .clone_from(&self.initial.current_religions);
        self.event_index = 0;
    }

    fn advance_to(&mut self, ws: &Eu4Workspace<'_>, date: Eu4Date) -> Vec<u8> {
        let result_len = ws.color_index.len() * 4;
        let mut result: Vec<u8> = vec![0; result_len * 3];
        let resolver = ws.tag_resolver.at(date);
        let (religion_colors, country_colors) = result.split_at_mut(result_len * 2);
        let (primary, secondary) = religion_colors.split_at_mut(result_len);

        self.owners.advance_to(date);

        let remaining_events = &self.events[self.event_index..];
        let pos = remaining_events.partition_point(|event| event.date <= date);
        let events = &remaining_events[..pos];
        self.event_index += pos;

        for event in events {
            match event.kind {
                ReligionEventKind::ProvReligion {
                    province,
                    new_religion,
                } => {
                    let ind = usize::from(province.as_u16());
                    if let Some(religion) = self.current_religions.get_mut(ind) {
                        *religion = new_religion;
                    }
                }
                ReligionEventKind::TagReligion { tag, new_religion } => {
                    self.country_religions.insert(tag, new_religion);
                }
            }
        }

        for province in ws.game.provinces() {
            let prov_ind = usize::from(province.id.as_u16());
            let (primary_color, country_color) = 'color: {
                if !province.is_habitable() {
                    break 'color (&WASTELAND, &WASTELAND);
                }

                let Some(DatedTag { date, tag: owner }) = self.owners.control.owner(province.id)
                else {
                    break 'color (&WASTELAND, &WASTELAND);
                };

                if owner.is_none() {
                    break 'color (&[94, 94, 94, 128], &[94, 94, 94, 128]);
                }

                let tag = resolver
                    .resolve(owner, date)
                    .map(|x| x.stored)
                    .unwrap_or(owner);

                let owner_religion_color = self
                    .country_religions
                    .get(&tag)
                    .and_then(|religion| self.religion_colors.get(religion))
                    .unwrap_or(&[94, 94, 94, 128]);

                let country_color = self
                    .owners
                    .country_colors
                    .get(&tag)
                    .unwrap_or(&[94, 94, 94, 128]);
                (owner_religion_color, country_color)
            };

            let secondary_color = 'color: {
                // If the owner doesn't have a religion color then also mark the
                // province as not having a religion color. This is so we don't
                // clutter the map by showing colors for unowned provinces.
                if primary_color == &[94, 94, 94, 128] {
                    break 'color primary_color;
                }

                if !province.is_habitable() {
                    break 'color &WASTELAND;
                }

                let Some(religion) = self.current_religions.get(prov_ind) else {
                    break 'color &WASTELAND;
                };

                self.religion_colors
                    .get(religion)
                    .unwrap_or(&[94, 94, 94, 128])
            };

            let ind = ws.color_index[prov_ind];
            let offset = usize::from(ind) * 4;
            primary[offset..offset + 4].copy_from_slice(primary_color);
            secondary[offset..offset + 4].copy_from_slice(secondary_color);
            country_colors[offset..offset + 4].copy_from_slice(country_color);
        }

        result
    }
}

struct BattleEvent {
    date: Eu4Date,
    province: ProvinceId,
    kind: BattleEventKind,
}

#[derive(Debug)]
enum BattleEventKind {
    Battle { losses: i32 },
}

/// The shortest a battle's stripe stays on the map, in campaign days. At
/// playback pace (a year a second) this is a quarter of a second.
const BATTLE_FLASH_MIN_DAYS: i32 = 90;

/// The longest a stripe stays after a jump forward, so a scrub across a
/// century shows the battles of its last year and not all of them.
const BATTLE_FLASH_MAX_DAYS: i32 = 365;

pub(crate) struct BattleTimelapse {
    owners: OwnerTimelapse,
    current_losses: Vec<i32>,
    /// Days after the start of the latest battle in each province, or
    /// `i32::MIN` for a province that has seen none yet.
    last_battle: Vec<i32>,
    /// The date of the previous frame, if the cursor moved forward to reach
    /// this one. A rewind clears it.
    previous: Option<Eu4Date>,
    event_index: usize,
    events: Vec<BattleEvent>,
}

impl BattleTimelapse {
    pub fn new(ws: &Eu4Workspace<'_>) -> Self {
        let owners = OwnerTimelapse::new(ws, ProvinceTracking::OnlyOwner);

        let previous_events = ws
            .query
            .save()
            .game
            .previous_wars
            .iter()
            .flat_map(|war| war.history.events.iter());
        let active_events = ws
            .query
            .save()
            .game
            .active_wars
            .iter()
            .flat_map(|war| war.history.events.iter());
        let war_events = previous_events.chain(active_events);

        let battles = war_events.filter_map(|(date, event)| match event {
            eu4save::models::WarEvent::Battle(b) => {
                Some((*date, b.location, b.attacker.losses + b.defender.losses))
            }
            _ => None,
        });

        let mut events: Vec<_> = battles
            .map(|(date, province, losses)| BattleEvent {
                date,
                province,
                kind: BattleEventKind::Battle { losses },
            })
            .collect();

        events.sort_by_key(|a| a.date);

        let current_losses = vec![0; owners.control.province_slots()];
        let last_battle = vec![i32::MIN; owners.control.province_slots()];
        Self {
            owners,
            current_losses,
            last_battle,
            previous: None,
            events,
            event_index: 0,
        }
    }

    fn rewind(&mut self) {
        self.owners.rewind();
        self.current_losses.fill(0);
        self.last_battle.fill(i32::MIN);
        self.previous = None;
        self.event_index = 0;
    }

    /// How far back a battle can be and still stripe its province. A frame
    /// that follows another covers at least the days between them, so no
    /// battle falls between two frames unseen; the window is otherwise
    /// bounded so a stripe reads as a flash at any pace.
    fn flash_window(&self, date: Eu4Date) -> i32 {
        let step = self
            .previous
            .map(|previous| previous.days_until(&date))
            .unwrap_or(0);
        step.clamp(BATTLE_FLASH_MIN_DAYS, BATTLE_FLASH_MAX_DAYS)
    }

    pub(crate) fn advance_to(&mut self, ws: &Eu4Workspace<'_>, date: Eu4Date) -> Vec<u8> {
        let result_len = ws.color_index.len() * 4;
        let mut result: Vec<u8> = vec![0; result_len * 3];
        let resolver = ws.tag_resolver.at(date);
        let (religion_colors, country_colors) = result.split_at_mut(result_len * 2);
        let (primary, secondary) = religion_colors.split_at_mut(result_len);

        self.owners.advance_to(date);

        let remaining_events = &self.events[self.event_index..];
        let pos = remaining_events.partition_point(|event| event.date <= date);
        let events = &remaining_events[..pos];
        self.event_index += pos;

        let start = ws.query.save().game.start_date;
        for event in events {
            let ind = usize::from(event.province.as_u16());
            let (Some(last_battle), Some(current_losses)) = (
                self.last_battle.get_mut(ind),
                self.current_losses.get_mut(ind),
            ) else {
                continue;
            };

            match event.kind {
                BattleEventKind::Battle { losses } => {
                    *last_battle = start.days_until(&event.date);
                    *current_losses += losses;
                }
            }
        }

        // The stripe is a flash: a province keeps it only while its latest
        // battle is within the window behind this frame.
        let flash_since = start.days_until(&date) - self.flash_window(date);
        self.previous = Some(date);

        let max_losses = self
            .current_losses
            .iter()
            .max()
            .copied()
            .unwrap_or(0)
            .max(1);
        let min_color = [203., 213., 225.];
        let diff_color = [244. - 203., 63. - 213., 94. - 225.];

        for province in ws.game.provinces() {
            let prov_ind = usize::from(province.id.as_u16());
            let (primary_color, country_color) = 'color: {
                if !province.is_habitable() {
                    break 'color (WASTELAND, &WASTELAND);
                }

                let Some(DatedTag { date, tag: owner }) = self.owners.control.owner(province.id)
                else {
                    break 'color (WASTELAND, &WASTELAND);
                };

                let tag = resolver
                    .resolve(owner, date)
                    .map(|x| x.stored)
                    .unwrap_or(owner);

                let losses = self.current_losses.get(prov_ind).copied().unwrap_or(0);
                let ratio = losses as f64 / max_losses as f64;
                let battle_color = [
                    (min_color[0] + ratio * diff_color[0]).round() as u8,
                    (min_color[1] + ratio * diff_color[1]).round() as u8,
                    (min_color[2] + ratio * diff_color[2]).round() as u8,
                    255,
                ];

                let country_color = self
                    .owners
                    .country_colors
                    .get(&tag)
                    .unwrap_or(&[94, 94, 94, 128]);
                (battle_color, country_color)
            };

            let secondary_color = primary_color;
            let ind = ws.color_index[prov_ind];
            let offset = usize::from(ind) * 4;
            primary[offset..offset + 4].copy_from_slice(&primary_color);
            secondary[offset..offset + 4].copy_from_slice(&secondary_color);
            country_colors[offset..offset + 4].copy_from_slice(country_color);
        }

        let flashing = self
            .last_battle
            .iter()
            .zip(&ws.color_index)
            .enumerate()
            .filter(|(_, (last, _))| **last >= flash_since);
        for (id, (_, ind)) in flashing {
            let on_land = ws
                .game
                .get_province(&ProvinceId::new(id as u16))
                .is_some_and(|x| x.is_habitable());
            // The dark stripe of a battle on land does not show on the sea
            let color = if on_land {
                [15, 23, 42, 255]
            } else {
                [244, 63, 94, 255]
            };
            let offset = usize::from(*ind) * 4;
            secondary[offset..offset + 4].copy_from_slice(&color);
        }

        result
    }
}

/// Where the timeline last stopped, kept by the workspace whose save it
/// replays
#[derive(Debug)]
pub(crate) struct TimelineCursor {
    kind: TimelineKind,
    timelapse: Timelapse,
    start: Eu4Date,
    current: Eu4Date,
    end: Eu4Date,
}

impl TimelineCursor {
    fn new(ws: &Eu4Workspace<'_>, kind: TimelineKind) -> Self {
        let start = ws.query.save().game.start_date;
        let end = ws.query.save().meta.date;
        let timelapse = match kind {
            TimelineKind::Political => Timelapse::Political(PoliticalTimelapse::new(ws)),
            TimelineKind::Religion => Timelapse::Religion(ReligionTimelapse::new(ws)),
            TimelineKind::Battles => Timelapse::Battles(BattleTimelapse::new(ws)),
        };
        Self {
            kind,
            timelapse,
            start,
            current: start,
            end,
        }
    }

    fn advance_to(&mut self, ws: &Eu4Workspace<'_>, day: i32) -> TimelapseItem {
        let next_date = self.start.add_days(day).clamp(self.start, self.end);
        if next_date < self.current {
            self.timelapse.rewind();
        }
        let data = self.timelapse.advance_to(ws, next_date);
        self.current = next_date;
        TimelapseItem {
            days: self.start.days_until(&next_date),
            layers: self.timelapse.layers(),
            data,
        }
    }
}

#[derive(Clone)]
pub struct TimelapseItem {
    /// Days after the timeline start, after the cursor clamped the request.
    /// The date itself is derived by the caller from the same calendar.
    pub days: i32,
    /// The equal parts of `data`: the primary, secondary and country colors.
    /// There are two when the primary colors are also the country colors.
    pub layers: usize,
    pub data: Vec<u8>,
}

impl std::fmt::Debug for TimelapseItem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TimelapseItem")
            .field("days", &self.days)
            .field("layers", &self.layers)
            .field("data_len", &self.data.len())
            .finish()
    }
}
