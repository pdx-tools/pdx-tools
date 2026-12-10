//! The cost to develop a province by one: `PS_IMPROVE_PROVINCE_BASE`,
//! modified by the development cost modifier, then by everything that the
//! game's tooltip lists together. What countries pay between two saves
//! confirms how the modifiers combine (`pdx-fun modifier-oracles`), but not
//! the limits of their sums and of the cost.

use super::stat::Line;
use super::{
    Assume, Certainty, GroupDef, LineSource, MODIFIER_VALUE_SCALE, ModifierCatalog,
    ModifierResolver, ModifierSourceKind, ProvinceModifiers, Stat, StatBase, StatDef,
    development_scaled, fixed,
};
use crate::models::{StatAdjustment, StatBetter, StatBreakdown, StatOp};
use eu4save::{CountryTag, ProvinceId};

const ONE: i32 = MODIFIER_VALUE_SCALE;

/// `PS_IMPROVE_PROVINCE_CAPITAL_DISCOUNT`: the discount of the capital for
/// each 100 total development of the country
const CAPITAL_DISCOUNT_PER_100: i64 = ONE as i64 / 20;

/// The most that the capital discount takes off
const CAPITAL_DISCOUNT_MAX: i64 = ONE as i64 / 2;

pub(crate) const DEVELOPMENT_COST: StatDef = StatDef {
    label: "Development cost",
    better: StatBetter::Lower,
    digits: 0,
    // PS_IMPROVE_PROVINCE_BASE
    base: StatBase::Constant(50 * ONE),
    groups: &[
        GroupDef {
            label: "Development cost modifier",
            op: StatOp::Mul,
            keys: &[
                "development_cost_modifier",
                "local_development_cost_modifier",
            ],
            negated: &["development_efficiency"],
            min: Some(-ONE),
            max: None,
        },
        GroupDef {
            label: "Modifiers",
            op: StatOp::Mul,
            keys: &[
                "development_cost",
                "local_development_cost",
                "development_cost_in_primary_culture",
                "all_power_cost",
            ],
            negated: &[],
            // Carried over from the original calculation of pdx-tools, which
            // gives no source for it
            min: Some(-9 * ONE / 10),
            max: None,
        },
    ],
    min: None,
    max: Some(999 * ONE),
    floor: true,
};

/// The group of [`DEVELOPMENT_COST`] with most of the modifiers
const MODIFIERS: usize = 1;

/// The cost to expand infrastructure, without modifiers
pub(crate) const EXPAND_INFRASTRUCTURE_ADM_COST: i32 = 50;

/// The cost to expand infrastructure, checked only against what one country
/// with both modifiers paid between two saves. The minimum is a guess.
const EXPAND_INFRASTRUCTURE_COST: StatDef = StatDef {
    label: "Expand infrastructure cost",
    better: StatBetter::Lower,
    digits: 0,
    base: StatBase::Constant(EXPAND_INFRASTRUCTURE_ADM_COST * ONE),
    groups: &[GroupDef {
        label: "Modifiers",
        op: StatOp::Mul,
        keys: &["expand_infrastructure_cost_modifier", "all_power_cost"],
        negated: &[],
        min: None,
        max: None,
    }],
    min: Some(0),
    max: None,
    floor: true,
};

/// The development cost of a province, at its development and expansions
/// or at others.
#[derive(Debug, Clone)]
pub struct DevelopmentCost {
    stat: Stat,
    /// The development cost of each `development_scaled` level and of each
    /// expansion of infrastructure, whose lines are replaced at other
    /// developments and expansions
    per_level: i32,
    per_expansion: i32,
    development: i32,
    expansions: i32,
}

impl DevelopmentCost {
    fn new(resolver: &ModifierResolver, province: &ProvinceModifiers) -> Self {
        let catalog = resolver.catalog();
        let mut stat = Stat::new(DEVELOPMENT_COST, catalog, province);
        let save = resolver.ws.query.save();
        let save_province = save.game.provinces.get(&province.id);
        let owner = resolver.country(province.owner).map(|(_, c)| c);

        let primary = owner.and_then(|c| c.primary_culture.as_deref());
        let culture = save_province.and_then(|p| p.culture.as_deref());
        if primary.is_none() || primary != culture {
            let key = catalog.key("development_cost_in_primary_culture");
            stat.groups[MODIFIERS]
                .lines
                .retain(|x| !matches!(x.source, LineSource::Row(_, k) if Some(k) == key));
        }

        if let Some(owner) = owner.filter(|c| c.capital == province.id) {
            let discount = i64::from(fixed(owner.raw_development)) * CAPITAL_DISCOUNT_PER_100
                / (100 * i64::from(ONE));
            // The fixed point of the game has three decimals
            let discount = (discount / 10 * 10).min(CAPITAL_DISCOUNT_MAX);
            if discount > 0 {
                stat.groups[MODIFIERS].lines.push(Line {
                    source: LineSource::Engine("Capital city"),
                    value: -(discount as i32),
                    certainty: Certainty::Certain,
                    until: None,
                });
            }
        }

        let per_unit = |name: &str| {
            let key = catalog.key("local_development_cost");
            catalog
                .source(ModifierSourceKind::StaticModifier, name)
                .flat_map(|row| row.entries())
                .filter(|entry| Some(entry.key) == key)
                .map(|entry| entry.value)
                .sum::<i32>()
        };

        let development = save_province.map_or(0, |p| {
            (p.base_tax + p.base_production + p.base_manpower).floor() as i32
        });
        Self {
            stat,
            per_level: per_unit("development_scaled"),
            per_expansion: per_unit("expanded_infrastructure"),
            development,
            expansions: save_province.map_or(0, |p| p.expand_infrastructure),
        }
    }

    /// Add the user's corrections of the country and of the province to the
    /// modifiers. That of the province is the last word on it, even when it
    /// is 0, so nothing about its cost stays uncertain.
    pub(crate) fn adjust(&mut self, country: f64, province: Option<f64>) {
        if province.is_some() {
            for group in &mut self.stat.groups {
                group.lines.retain(|x| x.certainty == Certainty::Certain);
            }
        }
        let country = Some(country).filter(|&x| x != 0.0);
        for (adjustment, value) in [
            (StatAdjustment::Country, country),
            (StatAdjustment::Province, province),
        ] {
            let Some(value) = value else { continue };
            self.stat.groups[MODIFIERS].lines.push(Line {
                source: LineSource::User(adjustment),
                value: (value * f64::from(ONE)).round() as i32,
                certainty: Certainty::Certain,
                until: None,
            });
        }
    }

    /// Replace the edict of the province's state
    pub(crate) fn enact(&mut self, catalog: ModifierCatalog, edict: &str) {
        let kind = ModifierSourceKind::StateEdict;
        for group in &mut self.stat.groups {
            group.lines.retain(|x| {
                !matches!(x.source, LineSource::Row(row, _) if catalog.row_by_id(row).kind() == kind)
            });
            for row in catalog.source(kind, edict) {
                let entries = row.entries();
                let entries = entries.filter(|x| group.def.keys.contains(&catalog.key_name(x.key)));
                group.lines.extend(entries.map(|x| Line {
                    source: LineSource::Row(row.id(), x.key),
                    value: x.value,
                    certainty: Certainty::Certain,
                    until: None,
                }));
            }
        }
    }

    /// The cost in monarch points
    pub fn cost(&self) -> i32 {
        self.stat.evaluate(Assume::Certain).total.value / ONE
    }

    /// The least and greatest cost, when uncertain modifiers change it
    pub(crate) fn range(&self) -> Option<(i32, i32)> {
        self.stat.range().map(|(lo, hi)| (lo / ONE, hi / ONE))
    }

    /// The cost in monarch points at another development and number of
    /// infrastructure expansions
    pub fn cost_at(&self, development: i32, expansions: i32, assume: Assume) -> i32 {
        let shift =
            self.growth(development, expansions) - self.growth(self.development, self.expansions);
        let sums = self
            .stat
            .groups
            .iter()
            .enumerate()
            .map(|(i, group)| group.sum(assume) + if i == MODIFIERS { shift } else { 0 });
        self.stat.def.evaluate(self.stat.base, sums).total.value / ONE
    }

    /// The modifiers of a development and number of expansions
    fn growth(&self, development: i32, expansions: i32) -> i32 {
        let level =
            i64::from(self.per_level) * i64::from(development_scaled(development)) / i64::from(ONE);
        level as i32 + self.per_expansion * expansions
    }

    pub fn stat(&self) -> &Stat {
        &self.stat
    }
}

impl ModifierResolver<'_, '_> {
    /// The cost in monarch points for a country to expand infrastructure
    pub(crate) fn expand_infrastructure_cost(&self, tag: CountryTag) -> Option<i32> {
        let modifiers = self.country_modifiers(tag)?;
        let stat = Stat::new(EXPAND_INFRASTRUCTURE_COST, self.catalog(), modifiers);
        Some(stat.evaluate(Assume::Certain).total.value / ONE)
    }

    /// The development cost of an owned province
    pub fn development_cost(&self, id: ProvinceId) -> Option<DevelopmentCost> {
        let province = self.province_modifiers(id)?;
        Some(DevelopmentCost::new(self, &province))
    }

    /// The breakdown of the development cost of an owned province, with the
    /// user's corrections of its country and of itself
    pub fn development_cost_breakdown(
        &self,
        id: ProvinceId,
        country_adjustment: f64,
        adjustment: Option<f64>,
    ) -> Option<StatBreakdown> {
        let mut cost = self.development_cost(id)?;
        cost.adjust(country_adjustment, adjustment);
        let province = self.ws.query.save().game.provinces.get(&id)?;
        Some(cost.stat.breakdown(self, &province.name))
    }
}

#[cfg(test)]
impl DevelopmentCost {
    /// The sums of the development cost modifier and of the other modifiers,
    /// 3% more for each level of development, and 15% off for each expansion
    pub(crate) fn from_sums(sums: [i32; 2]) -> Self {
        let groups = DEVELOPMENT_COST.groups.iter().zip(sums);
        let groups = groups.map(|(&def, value)| super::stat::Group {
            def,
            lines: vec![Line {
                source: LineSource::Engine("Modifier"),
                value,
                certainty: Certainty::Certain,
                until: None,
            }],
        });
        Self {
            stat: Stat {
                def: DEVELOPMENT_COST,
                base: 50 * ONE,
                groups: groups.collect(),
            },
            per_level: 300,
            per_expansion: -1500,
            development: 0,
            expansions: 0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the game charged. The first is from the tooltip of the game, whose
    /// lines add up in one group; the others are what countries paid between
    /// two saves of a playthrough.
    #[test]
    fn development_cost_is_what_the_game_charged() {
        // Reform, Maliki scholars, renaissance, farmlands, world trade center,
        // prosperity, development, infrastructure, golden era, corruption, and
        // innovativeness
        let tooltip = [
            -500, -1000, -500, -500, -1000, -1000, 1800, -1500, -1000, 120, -10,
        ];
        for (base, modifiers, paid) in [
            (0, tooltip.into_iter().sum(), 24),
            // The groups multiply, and the cost is rounded down only at the end
            (-3000, 3240, 46),
            (-500, -1340, 41),
            (-500, 2460, 59),
        ] {
            let cost = DEVELOPMENT_COST.evaluate(50 * ONE, [base, modifiers]);
            assert_eq!(cost.total.value / ONE, paid, "{base}, {modifiers}");
        }
    }

    /// Only the 32 is what a country paid, and the minimum is a guess
    #[test]
    fn expand_infrastructure_cost() {
        for (sum, expected) in [(30, 50), (-3500, 32), (-12000, 0)] {
            let cost = EXPAND_INFRASTRUCTURE_COST.evaluate(50 * ONE, [sum]);
            assert_eq!(cost.total.value / ONE, expected, "{sum}");
        }
    }

    /// The modifiers of developments 3 to 40: 3% for each level from 10, 6%
    /// from 20, and so on
    #[test]
    fn modifiers_of_development() {
        #[rustfmt::skip]
        let percents = [
            0, 0, 0, 0, 0, 0, 0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 36, 42,
            48, 54, 60, 66, 72, 78, 84, 90, 99, 108, 117, 126, 135, 144, 153, 162, 171, 180, 192,
        ];
        let cost = DevelopmentCost::from_sums([0, 0]);
        let actual = (3..=40).map(|dev| cost.growth(dev, 0));
        assert_eq!(actual.collect::<Vec<_>>(), percents.map(|x| x * ONE / 100));
    }

    /// The costs at developments 3 to 30, when infrastructure is expanded at
    /// each 15
    #[test]
    fn costs_of_development() {
        #[rustfmt::skip]
        let costs = [
            ([0, 0], [50, 50, 50, 50, 50, 50, 50, 51, 53, 54, 56, 57, 46, 48, 49, 51, 52, 55, 58, 61, 64, 67, 70, 73, 76, 79, 82, 74]),
            ([0, -1000], [45, 45, 45, 45, 45, 45, 45, 46, 48, 49, 51, 52, 41, 43, 44, 46, 47, 50, 53, 56, 59, 62, 65, 68, 71, 74, 77, 69]),
            ([-1000, 0], [45, 45, 45, 45, 45, 45, 45, 46, 47, 49, 50, 51, 41, 43, 44, 45, 47, 49, 52, 55, 58, 60, 63, 66, 68, 71, 74, 67]),
            ([-1000, -1000], [40, 40, 40, 40, 40, 40, 40, 41, 43, 44, 45, 47, 37, 38, 40, 41, 42, 45, 48, 50, 53, 56, 58, 61, 64, 67, 69, 62]),
        ];
        for (sums, costs) in costs {
            let mut cost = DevelopmentCost::from_sums(sums);
            cost.per_expansion = -2500;
            let actual = (3..=30).map(|dev| cost.cost_at(dev, dev / 15, Assume::Certain));
            assert_eq!(actual.collect::<Vec<_>>(), costs, "{sums:?}");
        }
    }
}
