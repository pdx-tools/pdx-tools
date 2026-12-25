use crate::{
    analysis::province_development,
    development::held_tags,
    models::{CountryLand, LandChange, LandHow, LandProvince, ProvinceGroup},
    workspace::Eu4Workspace,
};
use eu4save::{
    CountryTag, Eu4Date, ProvinceId, TagData,
    models::{Province, ProvinceEvent, WarEvent},
    query::{NationEventKind, ProvinceOwnerChange},
};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// One province that a country gained or lost
struct Step<'a> {
    date: Eu4Date,
    /// Counts the changes of the province on the day, as land can be taken
    /// and passed on at once
    nth: usize,
    /// The former owner of a gain, the taker of a loss
    other: TagData,
    how: LandHow,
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
        let on_day = |country, date, kind| {
            let mut nations = self.nation_events.iter().filter(|x| x.stored == country);
            nations.any(|x| x.events.iter().any(|e| e.date == date && e.kind == kind))
        };
        let mut steps: Vec<Step> = Vec::new();
        // The step that lost each province that has not come back
        let mut lost = HashMap::new();
        for (i, change) in changes.iter().enumerate() {
            let ProvinceOwnerChange { province, date, .. } = *change;
            let to = self.nation_at(change.to, date);
            // A peace can hand land to its winner through nobody, or through
            // a dead country that comes back and ends on the day
            let next = changes.get(i + 1);
            let passed_on = next.is_some_and(|x| (x.date, x.province) == (date, province));
            if passed_on
                && (to.stored == CountryTag::NONE
                    || on_day(to.stored, date, NationEventKind::Annexed))
            {
                continue;
            }
            let from = std::mem::replace(&mut holders[usize::from(province.as_u16())], to);
            let gain = to.stored == country;
            if from.stored == to.stored || !(gain || from.stored == country) {
                continue;
            }

            let other = if gain { from } else { to };
            let unowned = other.stored == CountryTag::NONE;
            let mut war = peaces.get(&(date, other.stored)).copied();
            let how = if gain {
                let loss = lost.remove(&province).map(|i: usize| &mut steps[i]);
                if unowned {
                    LandHow::Settled
                } else if war.is_some() {
                    LandHow::TakenInWar
                } else if on_day(country, date, NationEventKind::Appeared) {
                    LandHow::Founding
                } else if !on_day(other.stored, date, NationEventKind::Annexed) {
                    LandHow::Received
                } else if let Some(loss) = loss
                    && loss.other.stored == other.stored
                    && loss.how != LandHow::LostInWar
                {
                    loss.hand_over();
                    LandHow::Returned
                } else {
                    LandHow::Integrated
                }
            } else {
                lost.insert(province, steps.len());
                if unowned {
                    LandHow::Abandoned
                } else if war.is_some() {
                    LandHow::LostInWar
                } else {
                    // Another enemy's peace can force the country to give land up
                    let mut peaces = peaces.range((date, CountryTag::NONE)..);
                    war = peaces.next().filter(|x| x.0.0 == date).map(|x| *x.1);
                    if on_day(to.stored, date, NationEventKind::Appeared) {
                        LandHow::NewCountry
                    } else if on_day(country, date, NationEventKind::Annexed) {
                        LandHow::Annexed
                    } else {
                        LandHow::GivenAway
                    }
                }
            };
            let last = steps.last();
            let same_day = last.filter(|x| x.date == date && x.province == province);
            steps.push(Step {
                date,
                nth: same_day.map_or(0, |x| x.nth + 1),
                other,
                how,
                war,
                province,
            });
        }

        let subjects = (save.game.diplomacy.dependencies.iter())
            .filter(|x| x.first == tag)
            .map(|x| self.nation_at(x.second, save.meta.date).stored)
            .collect::<HashSet<_>>();
        for step in lost.into_values() {
            let step = &mut steps[step];
            let holder = holders[usize::from(step.province.as_u16())].stored;
            // A subject can also settle land that the country abandoned long before
            let given = !matches!(step.how, LandHow::LostInWar | LandHow::Abandoned);
            if given && subjects.contains(&holder) {
                step.hand_over();
            }
        }

        let changed: HashSet<_> = steps.iter().map(|x| x.province).collect();
        let ids: BTreeSet<_> = held_at_start.iter().chain(&changed).copied().collect();
        let entry = save.game.countries.iter().find(|x| x.0 == tag);
        let tags = entry.map_or(vec![tag], |(_, x)| held_tags(tag, x));
        let records_growth = save.meta.savegame_version.second >= 30;
        let developed = |id, province: &Province, start_development| {
            // The save's count misses development that was destroyed
            let growth = if !changed.contains(&id) {
                province_development(province) - start_development
            } else {
                let counts = province.country_improve_count.iter();
                let own = counts.filter(|(by, _)| tags.contains(by));
                own.map(|(_, x)| *x as f32).sum()
            };
            records_growth.then_some(growth)
        };
        let areas = self.game.province_area_lookup();
        let mut groups = HashMap::new();
        let mut area_of = |id| {
            let key = *areas.get(&id)?;
            let group = groups.entry(key).or_insert_with(|| {
                let provinces = self.game.area_provinces(key).into_iter().flatten();
                let land = provinces.filter_map(|x| self.game.get_province(&x));
                ProvinceGroup {
                    key: String::from(key),
                    name: String::from(self.game.localize(key).unwrap_or(key)),
                    provinces: land.filter(|x| x.is_habitable()).count(),
                }
            });
            Some(group.clone())
        };

        let key = |x: &Step| (x.date, x.nth, x.other.stored, x.how);
        steps.sort_by_key(key);
        let changes = steps.chunk_by(|a, b| key(a) == key(b)).map(|group| {
            let first = &group[0];
            let owned = first.other.stored != CountryTag::NONE;
            LandChange {
                date: first.date,
                how: first.how,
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
                    let start_development = start_development(province, start);
                    LandProvince {
                        id,
                        name: province.name.clone(),
                        area: area_of(id),
                        start_development,
                        development: province_development(province),
                        developed: developed(id, province, start_development),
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

impl Step<'_> {
    /// Make a loss one to the country's own subject, which no war took
    fn hand_over(&mut self) {
        self.how = LandHow::HandedOver;
        self.war = None;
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
