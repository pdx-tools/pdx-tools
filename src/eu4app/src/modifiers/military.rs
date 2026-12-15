//! The land morale and discipline of a country's regiments, before what
//! their leaders, mercenary companies, and kinds of regiment add, and its
//! land force limit. The regiments of saves recover to the resolved morale,
//! and countries of the AI at peace rarely have more regiments than the
//! resolved force limit (`pdx-fun modifier-oracles`).

use super::stat::{Line, LineSource};
use super::{Assume, Certainty, GroupDef, fixed, stat::to_f64};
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

/// As a percentage, like the game shows it
pub const DISCIPLINE: StatDef = StatDef {
    label: "Discipline",
    base: StatBase::Constant(100 * ONE),
    digits: 1,
    percent: true,
    groups: &[GroupDef {
        keys: &["discipline"],
        ..LAND_MORALE.groups[0]
    }],
    ..LAND_MORALE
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

impl CountryStat {
    fn def(self) -> StatDef {
        match self {
            CountryStat::LandMorale => LAND_MORALE,
            CountryStat::Discipline => DISCIPLINE,
            CountryStat::LandForceLimit => LAND_FORCE_LIMIT,
        }
    }
}

impl Stat {
    pub(crate) fn summary(&self) -> StatSummary {
        StatSummary {
            total: to_f64(self.evaluate(Assume::Certain).total.value),
            range: self.range().map(|(lo, hi)| (to_f64(lo), to_f64(hi))),
        }
    }
}

impl ModifierResolver<'_, '_> {
    pub fn country_stat(&self, tag: CountryTag, stat: CountryStat) -> Option<Stat> {
        if let CountryStat::LandForceLimit = stat {
            let mut out = self.own_force_limit(tag)?;
            // What subject types give their overlords is in the line of
            // each subject
            let lines = &mut out.groups[REGIMENTS].lines;
            lines.retain(|x| match x.source {
                LineSource::Row(row, _) => {
                    let row = self.catalog().row_by_id(row);
                    !(row.kind() == ModifierSourceKind::SubjectType
                        && row.role() == ModifierRole::Overlord)
                }
                _ => true,
            });
            lines.extend(self.force_limit_of_subjects(tag));
            return Some(out);
        }
        let modifiers = self.country_modifiers(tag)?;
        Some(Stat::new(stat.def(), self.catalog(), modifiers))
    }

    /// The force limit of a country without what its subjects give
    fn own_force_limit(&self, tag: CountryTag) -> Option<Stat> {
        let modifiers = self.country_modifiers(tag)?;
        let mut out = Stat::new(LAND_FORCE_LIMIT, self.catalog(), modifiers);
        let provinces = self.force_limit_of_provinces(tag);
        out.groups[REGIMENTS].lines.extend(provinces);
        Some(out)
    }

    /// The force limit of the provinces of a country, which their autonomy
    /// takes its share of, as a line for each source
    fn force_limit_of_provinces(&self, tag: CountryTag) -> Vec<Line> {
        let Some(key) = self.catalog().key("land_forcelimit") else {
            return Vec::new();
        };
        let mut sums: BTreeMap<(LineSource, Certainty, Option<Eu4Date>), i64> = BTreeMap::new();
        for (&id, province) in &self.ws.query.save().game.provinces {
            if province.owner != Some(tag) {
                continue;
            }
            let kept = i64::from(ONE - fixed(province.local_autonomy / 100.0).clamp(0, ONE));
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
    /// limit, which `vassal_forcelimit_bonus` increases
    fn force_limit_of_subjects(&self, tag: CountryTag) -> Vec<Line> {
        let catalog = self.catalog();
        let Some(key) = catalog.key("land_forcelimit") else {
            return Vec::new();
        };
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
            for x in self.collect_from_subject(*subject, kind) {
                if x.key == key {
                    line.value += x.value;
                    line.certainty = line.certainty.max(x.certainty);
                }
            }
            let share = catalog
                .source(ModifierSourceKind::SubjectType, kind)
                .filter(|row| row.role() == ModifierRole::ToOverlord)
                .flat_map(|row| row.entries())
                .find(|x| catalog.key_name(x.key) == "forcelimit_to_overlord");
            // Subjects do not have subjects of their own
            let force_limit = share
                .and_then(|_| self.own_force_limit(*subject))
                .map(|x| x.evaluate(Assume::Certain).total.value);
            if let (Some(share), Some(force_limit)) = (share, force_limit) {
                let value = i64::from(force_limit) * i64::from(share.value) / i64::from(ONE)
                    * bonus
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
