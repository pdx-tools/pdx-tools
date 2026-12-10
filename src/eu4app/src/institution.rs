use crate::{
    models::{CountryInstitution, EdictChange, InstitutionCost},
    modifiers::{Assume, DevelopmentCost, EXPAND_INFRASTRUCTURE_ADM_COST, ModifierResolver},
    workspace::Eu4Workspace,
};
use eu4game::ProvinceExt;
use eu4save::{CountryTag, Eu4Date, ProvinceId, models::Province, query::SaveCountry};
use std::collections::HashMap;

// The minimum development required to be able to exploit a province
const MIN_EXPLOITABLE_DEV: i32 = 4;

const MIN_INSITUTION_POINTS: i32 = 601;

// province institution is out of 100 but points are out of 601
const INSTITUTION_SCALING: f64 = MIN_INSITUTION_POINTS as f64 / 100.0;

const ENCOURAGE_DEVELOPMENT: &str = "edict_encourage_development";

// EDICTS_DURATION_MONTHS: how long an edict lasts at least
const EDICT_DAYS: i32 = 365;

// Compute the province development that would cause an institution to spawn
// there, given the starting development and current progress.
fn end_dev(start_dev: i32, institution_progress: f64) -> i32 {
    let dev = start_dev as f64;

    // Add all numbers: x+1, x+2, ..., x+y until it surpasses 601.
    // Equation: (x+y)*(x+y+1)/2 - x*(x+1)/2 > 601
    // Replace x by start_dev and solve for y.
    // y = (sqrt(4 x^2 + 4 x + 4809) - 2 x - 1) / 2
    // https://www.wolframalpha.com/input?i=%28x%2By%29*%28x%2By%2B1%29%2F2+-+x%28x%2B1%29%2F2+%3E+601
    let progress_offset = 8.0 * INSTITUTION_SCALING * institution_progress;
    let radicand = 4.0 * dev * dev + 4.0 * dev - progress_offset + 4809.0;
    let y = (f64::sqrt(radicand) - 2.0 * dev - 1.0) * 0.5;
    (dev + f64::ceil(y)) as i32
}

// Compute the dev you should exploit at to minimize overflow in institution
// points, given the starting dev of the province and current progress.
fn exploit_at(start_dev: i32, institution_progress: f64) -> i32 {
    let progress_points = (INSTITUTION_SCALING * institution_progress).round() as i32;
    let final_dev = end_dev(start_dev, institution_progress);
    let institution_points = final_dev * (final_dev + 1) / 2 - start_dev * (start_dev + 1) / 2;
    let extra_points = institution_points + progress_points - MIN_INSITUTION_POINTS;
    start_dev
        .max(final_dev - extra_points)
        .max(MIN_EXPLOITABLE_DEV)
}

#[derive(Debug, PartialEq, Clone, Copy, Eq, PartialOrd, Ord)]
struct ProvinceDevStrategy {
    mana_cost: i32,
    additional_expand_infrastructure: i32,
    exploit_at: Option<i32>,
    final_dev: i32,
}

fn institution_cost_engine(prov: InstitutionEngine) -> ProvinceDevStrategy {
    let exploited_at = match prov.exploitable {
        Exploit::At(x) => Some(x),
        _ => None,
    };

    let additional_expand_infrastructure =
        prov.current_expand_infrastructure - prov.original_expand_infrastructure;

    let strategy = ProvinceDevStrategy {
        mana_cost: prov.mana_cost,
        final_dev: prov.dev,
        additional_expand_infrastructure,
        exploit_at: exploited_at,
    };

    if prov.institution_progress >= 100.0 {
        return strategy;
    }

    let base = institution_cost_engine(prov.dev_click());
    let mut optimal = base;

    let expand_step = prov.dev % 15 == 0;
    let available_expands = (prov.dev / 15) - prov.current_expand_infrastructure;
    if expand_step && available_expands == 1 {
        optimal = optimal.min(institution_cost_engine(prov.expand_infrastructure()))
    }

    if matches!(prov.exploitable, Exploit::Available) {
        let right_after_expand = expand_step && available_expands == 0;
        let optimal_exploit = exploit_at(prov.dev, prov.institution_progress);
        if right_after_expand || prov.dev == optimal_exploit {
            optimal = optimal.min(institution_cost_engine(prov.exploit()))
        }
    }

    optimal
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Exploit {
    Available,
    Unavailable,
    At(i32),
}

#[derive(Clone, Copy)]
struct InstitutionEngine<'a> {
    // Mana cost spent developing the institution.
    mana_cost: i32,

    // Current development of the province.
    dev: i32,
    institution_progress: f64,
    current_expand_infrastructure: i32,
    exploitable: Exploit,

    original_expand_infrastructure: i32,
    cost: &'a DevelopmentCost,
    // Mana cost of clicking the expand infrastructure button.
    expand_infrastructure_cost: i32,
}

impl InstitutionEngine<'_> {
    fn dev_click(&self) -> Self {
        let expansions = self.current_expand_infrastructure;
        let dev_cost = self.cost.cost_at(self.dev, expansions, Assume::Certain);
        let new_dev = self.dev + 1;
        let new_institution_progress =
            self.institution_progress + (new_dev as f64) / INSTITUTION_SCALING;

        Self {
            mana_cost: self.mana_cost + dev_cost,
            dev: new_dev,
            institution_progress: new_institution_progress,
            ..*self
        }
    }

    fn exploit(&self) -> Self {
        Self {
            dev: self.dev - 1,
            exploitable: Exploit::At(self.dev),
            ..*self
        }
    }

    fn expand_infrastructure(&self) -> Self {
        Self {
            mana_cost: self.mana_cost + self.expand_infrastructure_cost,
            current_expand_infrastructure: self.current_expand_infrastructure + 1,
            ..*self
        }
    }
}

fn institution_cost(
    stats: ProvinceStats,
    cost: &DevelopmentCost,
    expand_infrastructure_cost: i32,
) -> ProvinceDevStrategy {
    let exploitable = if stats.exploitable {
        Exploit::Available
    } else {
        Exploit::Unavailable
    };

    let engine = InstitutionEngine {
        mana_cost: 0,
        dev: stats.dev,
        original_expand_infrastructure: stats.current_expand_infrastructure,
        current_expand_infrastructure: stats.current_expand_infrastructure,
        exploitable,
        institution_progress: f64::from(stats.institution_progress),
        cost,
        expand_infrastructure_cost,
    };

    let mut optimal = institution_cost_engine(engine);

    let total_expands = (stats.dev / 15).max(stats.current_expand_infrastructure);
    let mut expand_infras_engine = engine;
    for _ in (stats.current_expand_infrastructure + 1)..=total_expands {
        expand_infras_engine = expand_infras_engine.expand_infrastructure();
        optimal = optimal.min(institution_cost_engine(expand_infras_engine));
    }

    optimal
}

// How to get another edict in a province, when it can have one
fn edict_change(
    resolver: &ModifierResolver,
    id: ProvinceId,
    owner: CountryTag,
    date: Eu4Date,
) -> Option<EdictChange> {
    match &resolver.world.state(id, owner)?.edict {
        None => Some(EdictChange::Enact),
        Some(x) if x.date.days_until(&date) >= EDICT_DAYS => Some(EdictChange::Swap),
        Some(_) => None,
    }
}

#[derive(Debug, Default, Clone, Copy)]
struct ProvinceStats {
    dev: i32,
    institution_progress: f32,
    current_expand_infrastructure: i32,
    exploitable: bool,
}

#[derive(Debug)]
struct ProvinceInstitution<'a> {
    results: ProvinceDevStrategy,
    province: &'a Province,
    current_institution_progress: f32,
    province_id: ProvinceId,
    dev: i32,
    cost: DevelopmentCost,
    edict: Option<EdictChange>,
}

impl Eu4Workspace<'_> {
    /// The cost to push an institution in each province of a country. The
    /// user's adjustments, for the whole country and by province, add to the
    /// modifiers of development cost. The user's cost to expand
    /// infrastructure replaces that of the country. With `edict`, the states
    /// that can have the Encourage Development edict are assumed to enact it.
    pub fn country_institutions(
        &self,
        save_country: SaveCountry<'_>,
        country_adjustment: f64,
        expand_infrastructure_cost: Option<i32>,
        edict: bool,
        adjustments: &HashMap<ProvinceId, f64>,
    ) -> CountryInstitution {
        let SaveCountry { tag, country, .. } = save_country;

        let institutions = &self.query.save().game.institutions;
        let institutions_spawned = institutions
            .iter()
            .position(|&x| x == 0)
            .unwrap_or(institutions.len() - 1);
        let institutions_embraced = country
            .institutions
            .iter()
            .position(|&x| x == 0)
            .unwrap_or(country.institutions.len() - 1);

        let max_institution_index = institutions_spawned.saturating_sub(1);

        let mut costs = Vec::new();
        let provinces = self
            .query
            .save()
            .game
            .provinces
            .iter()
            .filter(|(_, prov)| prov.owner.is_some_and(|owner| owner == tag));

        let resolver = self.modifiers();
        let meta = &self.query.save().meta;
        let edict_available = meta.dlc_enabled.iter().any(|x| x == "Mandate of Heaven");
        let calculated_expand_cost = resolver
            .and_then(|x| x.expand_infrastructure_cost(tag))
            .unwrap_or(EXPAND_INFRASTRUCTURE_ADM_COST);
        let expand_infrastructure_cost =
            expand_infrastructure_cost.unwrap_or(calculated_expand_cost);
        if let Some(resolver) = &resolver {
            for (id, save) in provinces {
                let current_institution_progress = save
                    .institutions
                    .get(max_institution_index)
                    .copied()
                    .unwrap_or_default();

                if current_institution_progress >= 100.0 {
                    continue;
                }

                let Some(mut cost) = resolver.development_cost(*id) else {
                    continue;
                };
                cost.adjust(country_adjustment, adjustments.get(id).copied());

                let dev =
                    (save.base_tax + save.base_production + save.base_manpower).floor() as i32;
                let stats = ProvinceStats {
                    dev,
                    institution_progress: current_institution_progress,
                    current_expand_infrastructure: save.expand_infrastructure,
                    exploitable: !save.recently_exploited(meta.date),
                };
                let plan = |cost| institution_cost(stats, cost, expand_infrastructure_cost);
                let mut results = plan(&cost);

                let mut change = None;
                if edict
                    && edict_available
                    && let Some(possible) = edict_change(resolver, *id, tag, meta.date)
                {
                    let mut cost = cost.clone();
                    cost.enact(resolver.catalog(), ENCOURAGE_DEVELOPMENT);
                    let enacted = plan(&cost);
                    if enacted.mana_cost < results.mana_cost {
                        results = enacted;
                        change = Some(possible);
                    }
                }

                costs.push(ProvinceInstitution {
                    results,
                    current_institution_progress,
                    province: save,
                    province_id: *id,
                    dev,
                    cost,
                    edict: change,
                })
            }
        }

        costs.sort_by_key(|a| a.results);

        let dev_push = costs
            .into_iter()
            .map(|x| InstitutionCost {
                province_id: x.province_id,
                name: x.province.name.clone(),
                mana_cost: x.results.mana_cost,
                current_expand_infrastructure: x.province.expand_infrastructure,
                additional_expand_infrastructure: x.results.additional_expand_infrastructure,
                exploit_at: x.results.exploit_at,
                current_dev: x.dev,
                final_dev: x.results.final_dev,
                current_institution_progress: x.current_institution_progress,
                edict: x.edict,
                total: x.cost.cost(),
                range: x.cost.range(),
            })
            .collect();

        CountryInstitution {
            institutions_available: institutions_spawned as i32,
            institutions_embraced: institutions_embraced as i32,
            modifiers_available: resolver.is_some(),
            edict_available,
            expand_infrastructure_cost: calculated_expand_cost,
            dev_push,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Tests generated from: https://docs.google.com/spreadsheets/d/1I45UTLi1twV-std0vq57J_LCJETWLSNEAqJmjhGE-8c/edit#gid=2146778308
    #[test]
    fn test_exploit_at() {
        assert_eq!(exploit_at(3, 0.0), 12);
        assert_eq!(exploit_at(4, 0.0), 16);
        assert_eq!(exploit_at(5, 0.0), 21);
        assert_eq!(exploit_at(6, 0.0), 27);
        assert_eq!(exploit_at(7, 0.0), 34);
        assert_eq!(exploit_at(8, 0.0), 8);
        assert_eq!(exploit_at(9, 0.0), 16);
        assert_eq!(exploit_at(10, 0.0), 26);
        assert_eq!(exploit_at(11, 0.0), 11);
        assert_eq!(exploit_at(12, 0.0), 13);
        assert_eq!(exploit_at(13, 0.0), 26);
        assert_eq!(exploit_at(14, 0.0), 14);
        assert_eq!(exploit_at(15, 0.0), 18);
        assert_eq!(exploit_at(16, 0.0), 34);
        assert_eq!(exploit_at(17, 0.0), 17);
        assert_eq!(exploit_at(18, 0.0), 31);
        assert_eq!(exploit_at(19, 0.0), 19);
        assert_eq!(exploit_at(20, 0.0), 31);
        assert_eq!(exploit_at(21, 0.0), 21);
        assert_eq!(exploit_at(22, 0.0), 34);
        assert_eq!(exploit_at(23, 0.0), 23);
        assert_eq!(exploit_at(24, 0.0), 40);
        assert_eq!(exploit_at(25, 0.0), 25);
        assert_eq!(exploit_at(26, 0.0), 26);
        assert_eq!(exploit_at(27, 0.0), 33);
        assert_eq!(exploit_at(28, 0.0), 28);
        assert_eq!(exploit_at(29, 0.0), 29);
        assert_eq!(exploit_at(30, 0.0), 31);
    }

    #[test]
    fn test_exploit_at_partial_4() {
        assert_eq!(exploit_at(4, 0.000000), 16);
        assert_eq!(exploit_at(4, 4.991681), 20);
        assert_eq!(exploit_at(4, 9.983361), 23);
        assert_eq!(exploit_at(4, 14.975042), 25);
        assert_eq!(exploit_at(4, 19.966722), 26);
        assert_eq!(exploit_at(4, 24.958403), 26);
        assert_eq!(exploit_at(4, 29.950083), 25);
        assert_eq!(exploit_at(4, 34.941764), 23);
        assert_eq!(exploit_at(4, 39.933444), 20);
        assert_eq!(exploit_at(4, 44.925125), 16);
        assert_eq!(exploit_at(4, 49.916805), 11);
        assert_eq!(exploit_at(4, 54.908486), 5);
        assert_eq!(exploit_at(4, 59.900166), 20);
        assert_eq!(exploit_at(4, 64.891847), 11);
        assert_eq!(exploit_at(4, 69.883527), 4);
        assert_eq!(exploit_at(4, 74.875208), 8);
        assert_eq!(exploit_at(4, 79.866889), 11);
        assert_eq!(exploit_at(4, 84.858569), 10);
        assert_eq!(exploit_at(4, 89.850250), 5);
        assert_eq!(exploit_at(4, 94.841930), 5);
        assert_eq!(exploit_at(4, 99.833611), 4);

        assert_eq!(end_dev(4, 100.0 * 596.0 / MIN_INSITUTION_POINTS as f64), 5);
        assert_eq!(
            exploit_at(4, 100.0 * 596.0 / MIN_INSITUTION_POINTS as f64),
            5
        );
    }

    /// Each path develops at 26 with an expansion, for 50 × 1.3: 65, though
    /// 64.999… in floating point
    #[test]
    fn test_institution_cost() {
        fn institution(dev: i32) -> ProvinceDevStrategy {
            let stats = ProvinceStats {
                dev,
                institution_progress: 0.0,
                current_expand_infrastructure: 0,
                exploitable: true,
            };
            institution_cost(stats, &DevelopmentCost::from_sums([0, -2700]), 50)
        }

        assert_eq!(
            institution(3),
            ProvinceDevStrategy {
                mana_cost: 1691,
                additional_expand_infrastructure: 1,
                final_dev: 34,
                exploit_at: Some(15),
            }
        );

        assert_eq!(
            institution(4),
            ProvinceDevStrategy {
                mana_cost: 1657,
                additional_expand_infrastructure: 1,
                final_dev: 34,
                exploit_at: Some(16),
            }
        );

        assert_eq!(
            institution(16),
            ProvinceDevStrategy {
                mana_cost: 1545,
                additional_expand_infrastructure: 2,
                final_dev: 37,
                exploit_at: Some(34),
            }
        );
    }

    /// Verify we do not recommend exploiting development at 3
    #[test]
    fn test_institution_cost_dev_3() {
        let stats = ProvinceStats {
            dev: 3,
            institution_progress: 91.35,
            current_expand_infrastructure: 0,
            exploitable: true,
        };

        let cost = institution_cost(stats, &DevelopmentCost::from_sums([-1000, 0]), 50);
        assert_eq!(
            cost,
            ProvinceDevStrategy {
                mana_cost: 360,
                additional_expand_infrastructure: 0,
                final_dev: 10,
                exploit_at: Some(4),
            }
        );
    }
}
