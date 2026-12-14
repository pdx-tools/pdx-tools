//! The land morale and discipline of a country's regiments, before what
//! their leaders, mercenary companies, and kinds of regiment add. The
//! regiments of saves recover to the resolved morale (`pdx-fun
//! modifier-oracles`).

use super::{GroupDef, stat::to_f64};
use super::{MODIFIER_VALUE_SCALE, ModifierResolver, Stat, StatBase, StatDef};
use crate::models::{CountryStat, StatBetter, StatBreakdown, StatOp, StatSummary};
use eu4save::CountryTag;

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

impl CountryStat {
    fn def(self) -> StatDef {
        match self {
            CountryStat::LandMorale => LAND_MORALE,
            CountryStat::Discipline => DISCIPLINE,
        }
    }
}

impl Stat {
    pub(crate) fn summary(&self) -> StatSummary {
        StatSummary {
            total: to_f64(self.evaluate(super::Assume::Certain).total.value),
            range: self.range().map(|(lo, hi)| (to_f64(lo), to_f64(hi))),
        }
    }
}

impl ModifierResolver<'_, '_> {
    pub fn country_stat(&self, tag: CountryTag, stat: CountryStat) -> Option<Stat> {
        let modifiers = self.country_modifiers(tag)?;
        Some(Stat::new(stat.def(), self.catalog(), modifiers))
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
