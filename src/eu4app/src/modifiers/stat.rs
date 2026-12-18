//! Stats as data: a stat starts from a base that each group of keys adds
//! to or multiplies by `1 + Σ keys`. Keys in one group always add up.

use super::{
    Certainty, Contribution, CountryModifiers, MODIFIER_VALUE_SCALE, ModifierCatalog,
    ModifierKeyId, ModifierResolver, ModifierRole, ModifierRow, ModifierRowId, ModifierSourceKind,
    ProvinceModifiers,
};
use crate::models::{
    StatAdjustment, StatBaseValue, StatBetter, StatBound, StatBounds, StatBreakdown, StatCap,
    StatGroup, StatLine, StatLineKind, StatOp,
};
use eu4save::{CountryTag, Eu4Date};
use std::cmp::Reverse;
use std::collections::BTreeMap;

const ONE: i32 = MODIFIER_VALUE_SCALE;

/// The definition of a stat. Values are in ten-thousandths.
#[derive(Debug, Clone, Copy)]
pub struct StatDef {
    pub label: &'static str,
    pub better: StatBetter,
    /// Decimals to display
    pub digits: u8,
    pub base: StatBase,
    pub groups: &'static [GroupDef],
    pub min: Option<i32>,
    pub max: Option<i32>,
    /// Round the value down to a whole number
    pub floor: bool,
    /// A fraction shown as a percentage, like discipline: its total, base,
    /// and range are hundredfold, but its lines stay fractions
    pub percent: bool,
}

#[derive(Debug, Clone, Copy)]
pub enum StatBase {
    Constant(i32),
    /// The total of a key, like `base_land_morale`
    Key(&'static str),
}

/// Keys that add up to one term of a stat
#[derive(Debug, Clone, Copy)]
pub struct GroupDef {
    pub label: &'static str,
    pub op: StatOp,
    pub keys: &'static [&'static str],
    /// Keys that subtract, like `development_efficiency` before 1.34
    pub negated: &'static [&'static str],
    /// The least and greatest sum
    pub min: Option<i32>,
    pub max: Option<i32>,
}

/// What a line of a stat comes from
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum LineSource {
    /// A row of the modifier catalog, adding to a key
    Row(ModifierRowId, ModifierKeyId),
    /// A rule of the game engine that is not a modifier, like the capital
    /// discount of development cost
    Engine(&'static str),
    /// What the user added
    User(StatAdjustment),
    /// What a subject nation gives its overlord, like a share of its force
    /// limit
    Subject(CountryTag),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Line {
    pub source: LineSource,
    /// In ten-thousandths
    pub value: i32,
    pub certainty: Certainty,
    /// When it ends, if the save tells
    pub until: Option<Eu4Date>,
}

impl From<&Contribution> for Line {
    fn from(x: &Contribution) -> Self {
        Self {
            source: LineSource::Row(x.row, x.key),
            value: x.value,
            certainty: x.certainty,
            until: x.until,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Group {
    pub def: GroupDef,
    pub lines: Vec<Line>,
}

/// Which of the uncertain lines of a stat apply
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Assume {
    /// None of them
    Certain,
    /// Those that decrease a sum
    Lowest,
    /// Those that increase a sum
    Highest,
}

impl Group {
    pub(crate) fn sum(&self, assume: Assume) -> i32 {
        self.lines
            .iter()
            .filter(|x| {
                x.certainty == Certainty::Certain
                    || match assume {
                        Assume::Certain => false,
                        Assume::Lowest => x.value < 0,
                        Assume::Highest => x.value > 0,
                    }
            })
            .map(|x| x.value)
            .sum()
    }

    fn is_uncertain(&self) -> bool {
        self.lines
            .iter()
            .any(|x| x.certainty == Certainty::Uncertain)
    }
}

/// The terms of a stat for one country or province
#[derive(Debug, Clone)]
pub struct Stat {
    pub def: StatDef,
    pub base: i32,
    pub groups: Vec<Group>,
}

/// Where the modifiers of a stat come from
pub trait ModifierSource {
    /// The sum of the certain contributions to a key
    fn total(&self, key: ModifierKeyId) -> i32;
    fn lines(&self, key: ModifierKeyId) -> Vec<Line>;
}

impl ModifierSource for CountryModifiers {
    fn total(&self, key: ModifierKeyId) -> i32 {
        CountryModifiers::total(self, key)
    }

    fn lines(&self, key: ModifierKeyId) -> Vec<Line> {
        self.contributions()
            .of(key)
            .iter()
            .map(Line::from)
            .collect()
    }
}

impl ModifierSource for ProvinceModifiers<'_> {
    fn total(&self, key: ModifierKeyId) -> i32 {
        ProvinceModifiers::total(self, key)
    }

    fn lines(&self, key: ModifierKeyId) -> Vec<Line> {
        self.breakdown(key).map(Line::from).collect()
    }
}

/// A value with its clamp
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Clamped {
    pub value: i32,
    pub uncapped: i32,
}

impl Clamped {
    fn new(uncapped: i32, min: Option<i32>, max: Option<i32>) -> Self {
        let value = uncapped
            .max(min.unwrap_or(i32::MIN))
            .min(max.unwrap_or(i32::MAX));
        Self { value, uncapped }
    }

    fn is_capped(&self) -> bool {
        self.value != self.uncapped
    }

    fn cap(&self, shown: impl Fn(i32) -> f64) -> Option<StatCap> {
        self.is_capped().then(|| StatCap {
            limit: shown(self.value),
            uncapped: shown(self.uncapped),
        })
    }
}

/// The value of a stat and the sum of each group
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatValue {
    pub total: Clamped,
    pub sums: Vec<Clamped>,
}

/// What gives a modifier, unless its name already says so, like those of
/// terrains and static modifiers, or the save does not: event modifiers are
/// from missions, decisions, and privileges too.
fn line_kind(row: ModifierRow) -> Option<StatLineKind> {
    use ModifierSourceKind as Kind;
    use StatLineKind::*;
    Some(match row.kind() {
        // The traditions and the ambition are named "Saxon Ideas"
        Kind::Idea if matches!(row.role(), ModifierRole::Start | ModifierRole::Bonus) => {
            return None;
        }
        Kind::Idea | Kind::CustomIdea => Idea,
        Kind::Policy => Policy,
        Kind::EstatePrivilege => Privilege,
        Kind::GovernmentReform => Reform,
        Kind::GovernmentMechanic => GovernmentPower,
        Kind::GreatProject => Monument,
        Kind::ReligiousSchool => School,
        Kind::ChurchAspect | Kind::FetishistCult | Kind::GuruTeaching => Religion,
        Kind::Isolationism => Isolationism,
        Kind::GoldenBull => GoldenBull,
        Kind::HolyOrder => HolyOrder,
        Kind::Advisor => Advisor,
        Kind::AgeAbility => AgeAbility,
        Kind::Institution => Institution,
        Kind::Building => Building,
        Kind::TradeGood => TradeGood,
        Kind::CenterOfTrade => CenterOfTrade,
        Kind::TradeCompanyInvestment => TradeCompany,
        Kind::StateEdict => Edict,
        Kind::Disaster => Disaster,
        Kind::Decree => Decree,
        Kind::ImperialReform => ImperialReform,
        _ => return None,
    })
}

pub(crate) fn to_f64(x: i32) -> f64 {
    f64::from(x) / f64::from(ONE)
}

impl StatDef {
    /// The value from a base and the sum of each group
    pub(crate) fn evaluate(&self, base: i32, sums: impl IntoIterator<Item = i32>) -> StatValue {
        let mut value = i64::from(base);
        let sums = self
            .groups
            .iter()
            .zip(sums)
            .map(|(group, sum)| {
                let sum = Clamped::new(sum, group.min, group.max);
                match group.op {
                    StatOp::Count => value += i64::from(sum.value),
                    StatOp::Mul => value = value * i64::from(ONE + sum.value) / i64::from(ONE),
                }
                sum
            })
            .collect();
        if self.floor {
            value -= value.rem_euclid(i64::from(ONE));
        }
        StatValue {
            total: Clamped::new(value as i32, self.min, self.max),
            sums,
        }
    }

    /// A total, base, or bound as shown
    pub(crate) fn shown(&self, value: i32) -> f64 {
        to_f64(value) * if self.percent { 100.0 } else { 1.0 }
    }

    /// A value as displayed, at the digits of the stat, which a percentage
    /// has of its hundredfold value
    fn displayed(&self, value: i32) -> i32 {
        let digits = self.digits + if self.percent { 2 } else { 0 };
        let unit = ONE / 10_i32.pow(u32::from(digits));
        (value + unit / 2).div_euclid(unit)
    }
}

impl Stat {
    /// The terms of a stat from the totals and contributions of a scope
    pub fn new(def: StatDef, catalog: ModifierCatalog, source: &impl ModifierSource) -> Self {
        let base = match def.base {
            StatBase::Constant(x) => x,
            StatBase::Key(key) => catalog.key(key).map_or(0, |key| source.total(key)),
        };
        let groups = def
            .groups
            .iter()
            .map(|group| {
                let keys = group.keys.iter().map(|key| (key, 1));
                let negated = group.negated.iter().map(|key| (key, -1));
                let mut lines: Vec<Line> = keys
                    .chain(negated)
                    .filter_map(|(key, sign)| Some((catalog.key(key)?, sign)))
                    .flat_map(|(key, sign)| {
                        source.lines(key).into_iter().map(move |line| Line {
                            value: sign * line.value,
                            ..line
                        })
                    })
                    .collect();

                // The levels of a technology are one line, named after the
                // latest of them
                let mut levels: BTreeMap<_, (u8, Line)> = BTreeMap::new();
                lines.retain(|line| {
                    let LineSource::Row(id, key) = line.source else {
                        return true;
                    };
                    let row = catalog.row_by_id(id);
                    if row.kind() != ModifierSourceKind::Technology
                        || row.role() != ModifierRole::Base
                    {
                        return true;
                    }
                    let (part, sum) = levels
                        .entry((row.name(), key, line.certainty))
                        .or_insert((row.part(), Line { value: 0, ..*line }));
                    if row.part() >= *part {
                        (*part, sum.source) = (row.part(), line.source);
                    }
                    sum.value += line.value;
                    false
                });
                lines.extend(levels.into_values().map(|(_, line)| line));
                Group { def: *group, lines }
            })
            .collect();
        Self { def, base, groups }
    }

    pub fn evaluate(&self, assume: Assume) -> StatValue {
        let sums = self.groups.iter().map(|x| x.sum(assume));
        self.def.evaluate(self.base, sums)
    }

    /// The least and greatest value, when uncertain lines change the value
    /// as displayed
    pub(crate) fn range(&self) -> Option<(i32, i32)> {
        let [total, lo, hi] = [Assume::Certain, Assume::Lowest, Assume::Highest]
            .map(|assume| self.evaluate(assume).total.value);
        let shown = |x| self.def.displayed(x);
        (shown(lo) != shown(total) || shown(hi) != shown(total)).then_some((lo, hi))
    }

    /// The value with each line named, like the game's tooltip
    pub fn breakdown(&self, resolver: &ModifierResolver, subject: &str) -> StatBreakdown {
        let [value, lo, hi] =
            [Assume::Certain, Assume::Lowest, Assume::Highest].map(|assume| self.evaluate(assume));
        let bound = |sum: Clamped| StatBound {
            sum: to_f64(sum.value),
            uncapped: to_f64(sum.uncapped),
            capped: sum.is_capped(),
        };
        let groups = self.groups.iter().enumerate().map(|(i, group)| {
            let sum = value.sums[i];
            let mut lines = group.lines.clone();
            let name = |line: &Line| match line.source {
                LineSource::Row(row, _) => resolver.row_label(row),
                LineSource::Engine(name) => name.to_string(),
                LineSource::User(StatAdjustment::Country) => {
                    String::from("Country-wide adjustment")
                }
                LineSource::User(StatAdjustment::Province) => String::from("Your adjustment"),
                LineSource::Subject(tag) => resolver.ws.localize_country(tag),
            };
            lines.sort_by_cached_key(|x| (x.certainty, Reverse(x.value.abs()), name(x)));
            StatGroup {
                label: group.def.label.to_string(),
                op: group.def.op,
                sum: to_f64(sum.value),
                factor: (group.def.op == StatOp::Mul).then(|| to_f64(ONE + sum.value)),
                cap: sum.cap(to_f64),
                bounds: group.is_uncertain().then(|| StatBounds {
                    lo: bound(lo.sums[i]),
                    hi: bound(hi.sums[i]),
                }),
                lines: lines
                    .iter()
                    .map(|line| StatLine {
                        name: name(line),
                        value: to_f64(line.value),
                        uncertain: line.certainty == Certainty::Uncertain,
                        kind: match line.source {
                            LineSource::Row(row, _) => line_kind(resolver.catalog().row_by_id(row)),
                            _ => None,
                        },
                        subject_type: match line.source {
                            LineSource::Subject(tag) => resolver.subject_type_label(tag),
                            _ => None,
                        },
                        until: line.until,
                        user: match line.source {
                            LineSource::User(adjustment) => Some(adjustment),
                            _ => None,
                        },
                    })
                    .collect(),
            }
        });
        StatBreakdown {
            stat: self.def.label.to_string(),
            subject: subject.to_string(),
            better: self.def.better,
            digits: self.def.digits,
            percent: self.def.percent,
            total: self.def.shown(value.total.value),
            range: (self.range()).map(|(lo, hi)| (self.def.shown(lo), self.def.shown(hi))),
            cap: value.total.cap(|x| self.def.shown(x)),
            base: (self.base != 0).then(|| StatBaseValue {
                label: String::from("Base"),
                value: self.def.shown(self.base),
            }),
            groups: groups.collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modifiers::DISCIPLINE;
    use crate::modifiers::development::DEVELOPMENT_COST;

    fn development_cost(lines: &[(i32, Certainty)]) -> Stat {
        let mut groups: Vec<_> = DEVELOPMENT_COST
            .groups
            .iter()
            .map(|&def| Group { def, lines: vec![] })
            .collect();
        groups[1].lines = lines
            .iter()
            .map(|&(value, certainty)| Line {
                source: LineSource::Engine("Line"),
                value,
                certainty,
                until: None,
            })
            .collect();
        Stat {
            def: DEVELOPMENT_COST,
            base: 50 * ONE,
            groups,
        }
    }

    #[test]
    fn caps_bind_on_the_group_and_the_total() {
        use Certainty::Certain;
        let cheap = development_cost(&[(-2 * ONE, Certain)]).evaluate(Assume::Certain);
        let nine_tenths = Clamped {
            value: -9000,
            uncapped: -2 * ONE,
        };
        assert_eq!(cheap.sums[1], nine_tenths);
        assert_eq!(
            (cheap.total.value, cheap.total.is_capped()),
            (5 * ONE, false)
        );

        let dear = development_cost(&[(30 * ONE, Certain)]).evaluate(Assume::Certain);
        let total = Clamped {
            value: 999 * ONE,
            uncapped: 1550 * ONE,
        };
        assert_eq!(dear.total, total);

        // Two discounts of more than everything are not a cost
        let free = DEVELOPMENT_COST.evaluate(50 * ONE, [-2 * ONE, -2 * ONE]);
        assert_eq!(free.total.value, 0);
    }

    #[test]
    fn uncertain_lines_widen_the_range_but_not_the_total() {
        use Certainty::{Certain, Uncertain};
        // Opposite uncertain lines never apply together at either end
        let stat = development_cost(&[(1000, Certain), (-2000, Uncertain), (3000, Uncertain)]);
        assert_eq!(stat.evaluate(Assume::Certain).total.value, 55 * ONE);
        assert_eq!(stat.range(), Some((45 * ONE, 70 * ONE)));

        // A line that rounding or a cap hides is no range
        assert_eq!(
            development_cost(&[(0, Certain), (100, Uncertain)]).range(),
            None
        );
        assert_eq!(
            development_cost(&[(-9500, Certain), (-2000, Uncertain)]).range(),
            None
        );
    }

    #[test]
    fn a_percentage_is_uncertain_at_the_digits_of_its_percent() {
        let line = Line {
            source: LineSource::Engine("Line"),
            value: 50,
            certainty: Certainty::Uncertain,
            until: None,
        };
        let group = Group {
            def: DISCIPLINE.groups[0],
            lines: vec![line],
        };
        let discipline = Stat {
            def: DISCIPLINE,
            base: ONE,
            groups: vec![group],
        };
        // 100.0% to 100.5%
        assert_eq!(discipline.range(), Some((ONE, ONE + 50)));
    }
}
