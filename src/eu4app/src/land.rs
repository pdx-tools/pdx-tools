use crate::{
    models::{CountryLand, LandChange, LandProvince},
    workspace::Eu4Workspace,
};
use eu4save::{
    CountryTag, Eu4Date, ProvinceId, TagData,
    models::{Province, ProvinceEvent, WarEvent},
    query::{NationEventKind, ProvinceOwnerChange},
};
use std::collections::{BTreeMap, BTreeSet};

/// One province that a country gained or lost
struct Step<'a> {
    date: Eu4Date,
    gained: bool,
    /// The former owner of a gain, the taker of a loss
    other: TagData,
    war: Option<&'a str>,
    province: ProvinceId,
}

impl Eu4Workspace<'_> {
    /// All the land that a country gained and lost since the start. A tag
    /// switch changes nothing.
    pub fn country_land(&self, tag: CountryTag) -> CountryLand {
        let save = self.query.save();
        let provinces = &save.game.provinces;
        let start = save.game.start_date;
        // A country that left its tag and took it back can have its history
        // under the tag it had in between
        let country = self.nation_at(tag, save.meta.date).stored;

        // Follow the holder and not the tag of each entry: an entry names
        // the last owner by the tag it had when it took the province, which
        // another country can have by now.
        let initial = &self.province_owners.initial;
        let mut holders: Vec<_> = initial.iter().map(|x| self.nation_at(*x, start)).collect();
        // The history up to the start is the game's setup
        let changes = &self.province_owners.changes;
        let (setup, changes) = changes.split_at(changes.partition_point(|x| x.date <= start));
        for change in setup {
            holders[usize::from(change.province.as_u16())] = self.nation_at(change.to, change.date);
        }
        let holding = (0..).map(ProvinceId::new).zip(&holders);
        let holding = holding.filter(|(_, holder)| holder.stored == country);
        let held_at_start: Vec<_> = holding.map(|(id, _)| id).collect();

        let peaces = self.peaces_with(country);
        let annexed = |country, date| {
            let mut nations = self.nation_events.iter().filter(|x| x.stored == country);
            nations.any(|x| {
                let mut events = x.events.iter();
                events.any(|e| e.date == date && e.kind == NationEventKind::Annexed)
            })
        };
        // The last step of each province goes when its next one undoes it within
        // the day, as land taken and passed on at once was never held
        let mut steps: BTreeMap<ProvinceId, Vec<Step>> = BTreeMap::new();
        for (i, change) in changes.iter().enumerate() {
            let ProvinceOwnerChange { province, date, .. } = *change;
            let to = self.nation_at(change.to, date);
            // A peace can hand land to its winner through nobody, or through
            // a dead country that comes back and ends on the day
            let next = changes.get(i + 1);
            let passed_on = next.is_some_and(|x| (x.date, x.province) == (date, province));
            if passed_on && (to.stored == CountryTag::NONE || annexed(to.stored, date)) {
                continue;
            }
            let from = std::mem::replace(&mut holders[usize::from(province.as_u16())], to);
            let gain = to.stored == country;
            if from.stored == to.stored || !(gain || from.stored == country) {
                continue;
            }

            let history = steps.entry(province).or_default();
            if history.last().is_some_and(|x| x.date == date) {
                history.pop();
                continue;
            }
            let other = if gain { from } else { to };
            let mut war = peaces.get(&(date, other.stored)).copied();
            if war.is_none() && !gain {
                // Another enemy's peace can force the country to give land up
                let mut peaces = peaces.range((date, CountryTag::NONE)..);
                war = peaces.next().filter(|x| x.0.0 == date).map(|x| *x.1);
            }
            history.push(Step {
                date,
                gained: gain,
                other,
                war,
                province,
            });
        }

        let mut steps: Vec<_> = steps.into_values().flatten().collect();
        let changed = steps.iter().map(|x| x.province);
        let ids: BTreeSet<_> = held_at_start.iter().copied().chain(changed).collect();
        let key = |x: &Step| (x.date, !x.gained, x.other.stored);
        steps.sort_by_key(key);
        let changes = steps.chunk_by(|a, b| key(a) == key(b)).map(|group| {
            let first = &group[0];
            let owned = first.other.stored != CountryTag::NONE;
            LandChange {
                date: first.date,
                gained: first.gained,
                other: owned.then(|| self.localize_tag(first.other.current)),
                war: first.war.map(String::from),
                provinces: group.iter().map(|x| x.province).collect(),
            }
        });
        CountryLand {
            start,
            held_at_start,
            changes: changes.collect(),
            provinces: ids
                .into_iter()
                .map(|id| {
                    let province = &provinces[&id];
                    LandProvince {
                        id,
                        name: province.name.clone(),
                        start_development: start_development(province, start),
                    }
                })
                .collect(),
        }
    }

    /// The war that ended between a country and another on a day
    fn peaces_with(&self, country: CountryTag) -> BTreeMap<(Eu4Date, CountryTag), &str> {
        let mut result = BTreeMap::new();
        for war in self.listed_wars() {
            let mut sides = [Vec::new(), Vec::new()];
            for (date, event) in &war.history.events {
                let (side, member, joins) = match event {
                    WarEvent::AddAttacker(x) => (0, x, true),
                    WarEvent::AddDefender(x) => (1, x, true),
                    WarEvent::RemoveAttacker(x) => (0, x, false),
                    WarEvent::RemoveDefender(x) => (1, x, false),
                    WarEvent::Battle(_) => continue,
                };
                let member = self.nation_at(*member, *date).stored;
                if joins {
                    sides[side].push(member);
                    continue;
                }
                sides[side].retain(|x| *x != member);
                let enemies = &sides[1 - side];
                if member == country {
                    result.extend(enemies.iter().map(|x| ((*date, *x), war.name)));
                } else if enemies.contains(&country) {
                    result.insert((*date, member), war.name);
                }
            }
        }
        result
    }
}

fn start_development(province: &Province, start: Eu4Date) -> f32 {
    let history = &province.history;
    let mut tax = history.base_tax.unwrap_or_default();
    let mut production = history.base_production.unwrap_or_default();
    let mut manpower = history.base_manpower.unwrap_or_default();
    for (_, event) in history.events.iter().take_while(|(date, _)| *date <= start) {
        match event {
            ProvinceEvent::BaseTax(x) => tax = *x,
            ProvinceEvent::BaseProduction(x) => production = *x,
            ProvinceEvent::BaseManpower(x) => manpower = *x,
            _ => {}
        }
    }
    tax + production + manpower
}
