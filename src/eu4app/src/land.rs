use crate::{
    models::{CountryLand, LandChange, LandProvince},
    workspace::Eu4Workspace,
};
use eu4save::{
    CountryTag, Eu4Date, ProvinceId, TagData, models::WarEvent, query::ProvinceOwnerChange,
};
use std::collections::{BTreeMap, BTreeSet, HashMap};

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
    /// switch changes nothing. Land that it passed on to a colony of its own
    /// is still its land, until the colony loses it or leaves.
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
        let war = |date, gained, other: TagData| {
            let war = peaces.get(&(date, other.stored)).copied();
            // Another enemy's peace can force the country to give land up
            let mut others = peaces.range((date, CountryTag::NONE)..);
            let any = || others.next().filter(|x| x.0.0 == date).map(|x| *x.1);
            if gained { war } else { war.or_else(any) }
        };
        let step = |date, gained, other, province| Step {
            date,
            gained,
            other,
            war: war(date, gained, other),
            province,
        };

        let colonies = self.colonies_of(country, &peaces);
        let is_colony = |holder: TagData, date| {
            let colony = colonies.get(&holder.stored);
            colony.is_some_and(|left| left.is_none_or(|left| date < left))
        };
        // Land that changes hands in the peace that freed its colony goes from the
        // country to its next holder
        let left_by = |holder: TagData, date| {
            let left = colonies.get(&holder.stored).copied().flatten();
            left.filter(|left| *left < date)
        };
        // What the country has itself, or passed on to a colony of its own
        let mut land: Vec<_> = holders.iter().map(|x| x.stored == country).collect();
        let mut steps = Vec::new();
        let mut had_today = false;
        for (i, change) in changes.iter().enumerate() {
            let ProvinceOwnerChange { province, date, .. } = *change;
            let to = self.nation_at(change.to, date);
            had_today |= to.stored == country;
            // Only who held the province before and after the day counts: a peace
            // can hand land to its winner through others or through nobody
            let next = changes.get(i + 1);
            if next.is_some_and(|x| (x.date, x.province) == (date, province)) {
                continue;
            }
            let passed = std::mem::take(&mut had_today);
            let slot = usize::from(province.as_u16());
            let from = std::mem::replace(&mut holders[slot], to);
            if land[slot]
                && let Some(left) = left_by(from, date)
            {
                land[slot] = false;
                steps.push(step(left, false, from, province));
            }

            let kept = land[slot] || (passed && !is_colony(from, date));
            let has = to.stored == country || (kept && is_colony(to, date));
            if has != land[slot] {
                land[slot] = has;
                steps.push(step(date, has, if has { from } else { to }, province));
            }
        }
        for province in provinces.keys() {
            let slot = usize::from(province.as_u16());
            if land[slot]
                && let Some(left) = left_by(holders[slot], save.meta.date)
            {
                steps.push(step(left, false, holders[slot], *province));
            }
        }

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
                    }
                })
                .collect(),
        }
    }

    /// The colonial nations that a country founded, each with the day that it
    /// left, if it did. One that left on a day that the save does not tell is
    /// not among them.
    fn colonies_of(
        &self,
        country: CountryTag,
        peaces: &BTreeMap<(Eu4Date, CountryTag), &str>,
    ) -> HashMap<CountryTag, Option<Eu4Date>> {
        let game = &self.query.save().game;
        let now = self.query.save().meta.date;
        let nation = |tag| self.nation_at(tag, now).stored;
        let founded = game.countries.iter().filter(|(_, x)| {
            let parent = x.colonial_parent;
            parent.is_some_and(|parent| nation(parent) == country)
        });
        // Land changes hands at the peace, so a colony that still fights for its
        // independence has not left
        let fights = |tag| {
            let mut wars = game.active_wars.iter();
            wars.any(|war| {
                let sides = [&war.attackers, &war.defenders];
                let [ours, theirs] = [country, tag]
                    .map(|x| sides.map(|side| side.iter().any(|member| nation(*member) == x)));
                (ours[0] && theirs[1]) || (ours[1] && theirs[0])
            })
        };
        let colonies = founded.filter_map(|(tag, colony)| {
            let stored = nation(*tag);
            // The game flags a colony that takes a nation's name, which is
            // within weeks of its independence
            let mut flags = colony.flags.iter();
            let named = flags.find(|x| x.0 == "changed_from_colonial_nation");
            let mut overlords = game.diplomacy.dependencies.iter();
            if stored == country {
                None
            } else if overlords.any(|x| x.second == *tag && nation(x.first) == country) {
                Some((stored, None))
            } else if let Some((_, date)) = named {
                Some((stored, Some(*date)))
            } else if colony.num_of_cities == 0 || fights(stored) {
                Some((stored, None))
            } else {
                // Its last war with the country is what freed it
                let mut peaces = peaces.keys().rev();
                let freed = peaces.find(|x| x.1 == stored);
                freed.map(|x| (stored, Some(x.0)))
            }
        });
        colonies.collect()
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
