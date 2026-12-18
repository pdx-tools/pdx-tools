//! The land morale, discipline, military tactics, and combat ability of a
//! country's regiments, before what their leaders, mercenary companies, and
//! kinds of regiment add, and its land force limit. The regiments of saves
//! recover to the resolved morale, and countries of the AI at peace rarely
//! have more regiments than the resolved force limit
//! (`pdx-fun modifier-oracles`).

use super::stat::{Line, LineSource};
use super::{Assume, Certainty, GroupDef, fixed};
use super::{MODIFIER_VALUE_SCALE, ModifierResolver, Stat, StatBase, StatDef};
use crate::models::{CountryStat, StatBetter, StatBreakdown, StatOp, StatSummary};
use eu4game::modifiers::{ModifierRole, ModifierSourceKind};
use eu4save::{CountryTag, Eu4Date};
use std::collections::BTreeMap;

const ONE: i32 = MODIFIER_VALUE_SCALE;

pub const LAND_MORALE: StatDef = StatDef {
    label: "Land morale",
    better: StatBetter::Higher,
    digits: 2,
    // From military technology
    base: StatBase::Key("base_land_morale"),
    groups: &[GroupDef {
        label: "Modifiers",
        op: StatOp::Mul,
        keys: &["land_morale"],
        negated: &[],
        min: None,
        max: None,
    }],
    min: None,
    max: None,
    floor: false,
    percent: false,
};

pub const DISCIPLINE: StatDef = StatDef {
    label: "Discipline",
    base: StatBase::Constant(ONE),
    digits: 1,
    percent: true,
    groups: &[GroupDef {
        keys: &["discipline"],
        ..LAND_MORALE.groups[0]
    }],
    ..LAND_MORALE
};

/// What divides the damage regiments take, and which their discipline
/// multiplies (the game's hints: damage is "divided by Military Tactics and
/// then multiplied by Discipline", and discipline "also reduces damage
/// taken"). Every country has half before its technology. A battle's
/// cavalry ratio can take from that of cavalry.
const MILITARY_TACTICS: StatDef = StatDef {
    label: "Military tactics",
    better: StatBetter::Higher,
    digits: 2,
    base: StatBase::Constant(ONE / 2),
    groups: &[
        GroupDef {
            op: StatOp::Count,
            keys: &["military_tactics"],
            ..LAND_MORALE.groups[0]
        },
        GroupDef {
            label: "Discipline",
            ..DISCIPLINE.groups[0]
        },
    ],
    min: None,
    max: None,
    floor: false,
    percent: false,
};

/// What adds to the damage of a kind of regiment
const INFANTRY_COMBAT_ABILITY: StatDef = StatDef {
    label: "Infantry combat ability",
    base: StatBase::Constant(0),
    groups: &[GroupDef {
        op: StatOp::Count,
        keys: &["infantry_power"],
        ..LAND_MORALE.groups[0]
    }],
    ..DISCIPLINE
};

const CAVALRY_COMBAT_ABILITY: StatDef = StatDef {
    label: "Cavalry combat ability",
    groups: &[GroupDef {
        keys: &["cavalry_power"],
        ..INFANTRY_COMBAT_ABILITY.groups[0]
    }],
    ..INFANTRY_COMBAT_ABILITY
};

const ARTILLERY_COMBAT_ABILITY: StatDef = StatDef {
    label: "Artillery combat ability",
    groups: &[GroupDef {
        keys: &["artillery_power"],
        ..INFANTRY_COMBAT_ABILITY.groups[0]
    }],
    ..INFANTRY_COMBAT_ABILITY
};

/// What a country has, what its provinces have, less their autonomy, and
/// a share of what its subjects have, all multiplied by its modifiers. Only
/// the whole regiments count.
const LAND_FORCE_LIMIT: StatDef = StatDef {
    label: "Land force limit",
    better: StatBetter::Higher,
    digits: 0,
    base: StatBase::Constant(0),
    groups: &[
        GroupDef {
            label: "Regiments",
            op: StatOp::Count,
            keys: &["land_forcelimit"],
            negated: &[],
            min: None,
            max: None,
        },
        GroupDef {
            label: "Modifiers",
            op: StatOp::Mul,
            keys: &["land_forcelimit_modifier"],
            negated: &[],
            min: None,
            max: None,
        },
    ],
    min: None,
    max: None,
    floor: true,
    percent: false,
};

/// The group of [`LAND_FORCE_LIMIT`] that provinces and subjects add to
const REGIMENTS: usize = 0;

/// Deeper than subjects of subjects go
const MAX_SUBJECT_DEPTH: u8 = 4;

impl CountryStat {
    fn def(self) -> StatDef {
        match self {
            CountryStat::LandMorale => LAND_MORALE,
            CountryStat::Discipline => DISCIPLINE,
            CountryStat::MilitaryTactics => MILITARY_TACTICS,
            CountryStat::InfantryCombatAbility => INFANTRY_COMBAT_ABILITY,
            CountryStat::CavalryCombatAbility => CAVALRY_COMBAT_ABILITY,
            CountryStat::ArtilleryCombatAbility => ARTILLERY_COMBAT_ABILITY,
            CountryStat::LandForceLimit => LAND_FORCE_LIMIT,
        }
    }
}

impl Stat {
    pub(crate) fn summary(&self) -> StatSummary {
        StatSummary {
            total: self.def.shown(self.evaluate(Assume::Certain).total.value),
            range: (self.range()).map(|(lo, hi)| (self.def.shown(lo), self.def.shown(hi))),
        }
    }
}

impl ModifierResolver<'_, '_> {
    pub fn country_stat(&self, tag: CountryTag, stat: CountryStat) -> Option<Stat> {
        if let CountryStat::LandForceLimit = stat {
            return self.land_force_limit(tag, 0);
        }
        let modifiers = self.country_modifiers(tag)?;
        Some(Stat::new(stat.def(), self.catalog(), modifiers))
    }

    /// The land force limit of a country that is `depth` subjects below the
    /// one asked for
    fn land_force_limit(&self, tag: CountryTag, depth: u8) -> Option<Stat> {
        let modifiers = self.country_modifiers(tag)?;
        let mut out = Stat::new(LAND_FORCE_LIMIT, self.catalog(), modifiers);
        // What subject types give their overlords is in the line of each
        // subject
        let lines = &mut out.groups[REGIMENTS].lines;
        lines.retain(|x| match x.source {
            LineSource::Row(row, _) => {
                let row = self.catalog().row_by_id(row);
                !(row.kind() == ModifierSourceKind::SubjectType
                    && row.role() == ModifierRole::Overlord)
            }
            _ => true,
        });
        lines.extend(self.force_limit_of_provinces(tag));
        lines.extend(self.force_limit_of_subjects(tag, depth));
        Some(out)
    }

    /// The force limit of the provinces of a country, which their autonomy
    /// takes its share of, as a line for each source
    fn force_limit_of_provinces(&self, tag: CountryTag) -> Vec<Line> {
        let catalog = self.catalog();
        let Some(key) = catalog.key("land_forcelimit") else {
            return Vec::new();
        };

        // Saves record autonomy before its minimum: what the country has
        // everywhere, and in territories, the provinces outside its states,
        // what the game's territory modifiers have, which the country can
        // lower
        let total = |name| {
            let key = catalog.key(name)?;
            Some(self.country_modifiers(tag)?.total(key))
        };
        let least = |name| {
            let key = catalog.key("min_local_autonomy")?;
            let rows = catalog.source(ModifierSourceKind::StaticModifier, name);
            let entries = rows.flat_map(|row| row.entries()).filter(|x| x.key == key);
            entries.map(|x| x.value / 100).max()
        };
        let everywhere = total("min_autonomy").unwrap_or_default() / 100;
        let lowered = total("min_autonomy_in_territories").unwrap_or_default();
        let territory = |core| {
            let least = least(if core {
                "territory_core"
            } else {
                "territory_non_core"
            });
            least.map_or(0, |x| x + lowered)
        };

        let mut sums: BTreeMap<(LineSource, Certainty, Option<Eu4Date>), i64> = BTreeMap::new();
        for (&id, province) in &self.ws.query.save().game.provinces {
            if province.owner != Some(tag) {
                continue;
            }
            let mut least = everywhere;
            if self.world.state(id, tag).is_none() {
                least = least.max(territory(province.cores.contains(&tag)));
            }
            let autonomy = fixed(province.local_autonomy / 100.0).max(least);
            let kept = i64::from(ONE - autonomy.clamp(0, ONE));
            for x in self.collect_province(id, province, tag) {
                if x.key == key {
                    let line = (LineSource::Row(x.row, x.key), x.certainty, x.until);
                    *sums.entry(line).or_default() += i64::from(x.value) * kept;
                }
            }
        }
        sums.into_iter()
            .map(|((source, certainty, until), value)| Line {
                source,
                value: (value / i64::from(ONE)) as i32,
                certainty,
                until,
            })
            .filter(|x| x.value != 0)
            .collect()
    }

    /// What each subject gives the country: what its type gives every
    /// overlord, like the regiment of a vassal, and the share of its force
    /// limit, which `vassal_forcelimit_bonus` increases. What may not apply
    /// has lines of its own.
    fn force_limit_of_subjects(&self, tag: CountryTag, depth: u8) -> Vec<Line> {
        let catalog = self.catalog();
        let Some(key) = catalog.key("land_forcelimit") else {
            return Vec::new();
        };
        let share_key = catalog.key("forcelimit_to_overlord");
        let bonus = catalog.key("vassal_forcelimit_bonus");
        let bonus = bonus.and_then(|key| Some(self.country_modifiers(tag)?.total(key)));
        let bonus = i64::from(ONE + bonus.unwrap_or_default());
        let mut lines = Vec::new();
        for (subject, kind) in self.world.subjects.get(&tag).into_iter().flatten() {
            let mut line = Line {
                source: LineSource::Subject(*subject),
                value: 0,
                certainty: Certainty::Certain,
                until: None,
            };
            let overlord = self.collect_from_subject(*subject, kind, ModifierRole::Overlord);
            for x in overlord.into_iter().filter(|x| x.key == key) {
                match x.certainty {
                    Certainty::Certain => line.value += x.value,
                    Certainty::Uncertain => lines.push(Line::from(&x)),
                }
            }
            let share: i32 = (self.collect_from_subject(*subject, kind, ModifierRole::ToOverlord))
                .iter()
                .filter(|x| Some(x.key) == share_key && x.certainty == Certainty::Certain)
                .map(|x| x.value)
                .sum();
            // Its whole regiments, as the game's tooltip has them, and as
            // deep as subjects of subjects go, unless a save's subjects loop
            let force_limit = (share != 0 && depth < MAX_SUBJECT_DEPTH)
                .then(|| self.land_force_limit(*subject, depth + 1))
                .flatten()
                .map(|x| x.evaluate(Assume::Certain).total.value);
            if let Some(force_limit) = force_limit {
                let value = i64::from(force_limit) * i64::from(share) / i64::from(ONE) * bonus
                    / i64::from(ONE);
                line.value += value as i32;
            }
            if line.value != 0 {
                lines.push(line);
            }
        }
        lines
    }

    pub fn country_stat_breakdown(
        &self,
        tag: CountryTag,
        stat: CountryStat,
    ) -> Option<StatBreakdown> {
        let stat = self.country_stat(tag, stat)?;
        Some(stat.breakdown(self, &self.ws.localize_country(tag)))
    }
}
