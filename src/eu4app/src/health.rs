use crate::{
    models::{
        CountryArmedForces, CountryHealth, CountryStat, HealthData, HealthDatum,
        HealthDatumOptional, HealthStat, HealthTechnology, LeaderDatum, StatSummary,
    },
    tag_filter::TagFilter,
    workspace::Eu4Workspace,
};
use eu4game::SaveGameQuery;
use eu4save::{CountryTag, models::CountryTechnology};

impl Eu4Workspace<'_> {
    pub fn health(&self, filter: &TagFilter) -> HealthData {
        struct CountryHealthDatum {
            tag: CountryTag,
            name: String,

            // economy
            core_income: f32,
            treasury_balance: f32,
            development: f32,
            buildings: usize,
            inflation: f32,

            // army
            armed_forces: CountryArmedForces,
            army_tradition: f32,
            navy_tradition: f32,
            professionalism: f32,

            // other
            stability: f32,
            technology: CountryTechnology,
            ideas: i32,
            corruption: f32,
            land_morale: StatSummary,
            discipline: StatSummary,
            land_force_limit: StatSummary,
        }

        impl CountryHealthDatum {
            fn ships(&self) -> usize {
                self.armed_forces.heavy_ship_units
                    + self.armed_forces.light_ship_units
                    + self.armed_forces.galley_units
                    + self.armed_forces.transport_units
            }
        }

        let sgq = SaveGameQuery::new(&self.query, &self.game);
        let resolver = self.modifiers();
        let tags = self.filter_stored_tags(filter, 30);
        let countries: Vec<_> = self
            .query
            .save()
            .game
            .countries
            .iter()
            .filter(|(tag, country)| country.num_of_cities > 0 && tags.contains(tag))
            .map(|(tag, country)| {
                let core_income = crate::analysis::core_income(&self.query, country);

                let loan_total = country.loans.iter().map(|x| x.amount).sum::<i32>() as f32;
                let treasury_balance = country.treasury - loan_total;

                let buildings = self
                    .query
                    .save()
                    .game
                    .provinces
                    .values()
                    .filter(|x| x.owner.as_ref() == Some(tag))
                    .map(|x| x.buildings.len())
                    .sum::<usize>();

                let armed_forces = self.armed_forces(country);
                let stat = |stat| {
                    let stat = resolver.country_stat(*tag, stat);
                    stat.map(|x| x.summary()).unwrap_or_default()
                };

                let ideas = country
                    .active_idea_groups
                    .iter()
                    .map(|(_name, count)| i32::from(*count))
                    .sum::<i32>();

                CountryHealthDatum {
                    tag: *tag,
                    name: sgq.localize_country(tag),
                    core_income,
                    treasury_balance,
                    development: country.development,
                    buildings,
                    inflation: country.inflation,
                    armed_forces,
                    stability: country.stability,
                    technology: country.technology.clone(),
                    ideas,
                    corruption: country.corruption,
                    army_tradition: country.army_tradition,
                    navy_tradition: country.navy_tradition,
                    professionalism: country.army_professionalism,
                    land_morale: stat(CountryStat::LandMorale),
                    discipline: stat(CountryStat::Discipline),
                    land_force_limit: stat(CountryStat::LandForceLimit),
                }
            })
            .collect();

        let max_income = countries.iter().map(|x| x.core_income).fold(0., f32::max);
        let max_treasury_balance = countries
            .iter()
            .map(|x| x.treasury_balance)
            .fold(0., f32::max);
        let min_treasury_balance = countries
            .iter()
            .map(|x| x.treasury_balance)
            .fold(0., f32::min);

        let max_development = countries.iter().map(|x| x.development).fold(100., f32::max);
        let max_buildings = countries.iter().map(|x| x.buildings).fold(0, usize::max);
        let max_inflation = countries.iter().map(|x| x.inflation).fold(20., f32::max);

        const AN_AVERAGE_GENERAL_PIPS: u16 = 10;
        let best_general = countries
            .iter()
            .filter_map(|x| x.armed_forces.best_general.as_ref())
            .map(|x| x.fire + x.shock + x.maneuver + x.siege)
            .fold(AN_AVERAGE_GENERAL_PIPS, u16::max) as f32;

        let max_manpower_balance = countries
            .iter()
            .map(|x| x.armed_forces.net_manpower)
            .fold(0., f32::max);

        let min_manpower_balance = countries
            .iter()
            .map(|x| x.armed_forces.net_manpower)
            .fold(0., f32::min);

        let max_force_strength = countries
            .iter()
            .map(|x| x.armed_forces.army_size)
            .fold(0., f32::max);

        let max_land_force_limit = countries
            .iter()
            .map(|x| x.land_force_limit.total)
            .fold(1., f64::max);

        let max_max_manpower = countries
            .iter()
            .map(|x| x.armed_forces.max_manpower)
            .fold(0., f32::max);

        const AN_AVERAGE_ADMIRAL_PIPS: u16 = 7;
        let best_admiral = countries
            .iter()
            .filter_map(|x| x.armed_forces.best_admiral.as_ref())
            .map(|x| x.fire + x.shock + x.maneuver)
            .fold(AN_AVERAGE_ADMIRAL_PIPS, u16::max) as f32;
        let max_ships = countries.iter().map(|x| x.ships()).fold(0, usize::max);

        let max_tech = countries
            .iter()
            .map(|x| {
                u16::from(x.technology.adm_tech)
                    + u16::from(x.technology.dip_tech)
                    + u16::from(x.technology.mil_tech)
            })
            .fold(0, u16::max);

        let max_ideas = countries.iter().map(|x| x.ideas).fold(0, i32::max);
        let max_corruption = countries.iter().map(|x| x.inflation).fold(15., f32::max);
        let max_land_morale = countries
            .iter()
            .map(|x| x.land_morale.total)
            .fold(0., f64::max);
        let max_discipline = countries
            .iter()
            .map(|x| x.discipline.total)
            .fold(0., f64::max);
        let max_naval_morale = countries
            .iter()
            .filter_map(|x| x.armed_forces.naval_morale)
            .fold(0., f32::max);

        // 0 is dark red / 15 is dark blue
        let blue_max = 15.0;
        let blue_min = 7.0;
        let health: Vec<_> = countries
            .into_iter()
            .map(|country| {
                let treasury_balance_color = if country.treasury_balance > 0. {
                    country.treasury_balance * (blue_max - blue_min) / (max_treasury_balance)
                        + blue_min
                } else {
                    blue_min - (country.treasury_balance * blue_min / min_treasury_balance)
                };

                let net_manpower_color = if country.armed_forces.net_manpower > 0. {
                    country.armed_forces.net_manpower * (blue_max - blue_min)
                        / (max_manpower_balance)
                        + blue_min
                } else {
                    blue_min - (country.armed_forces.net_manpower * blue_min / min_manpower_balance)
                };

                let tech_total = f32::from(country.technology.adm_tech)
                    + f32::from(country.technology.dip_tech)
                    + f32::from(country.technology.mil_tech);
                let standard_regiments = country.armed_forces.army_size;
                let ships = country.ships() as f32;
                CountryHealth {
                    tag: country.tag,
                    name: country.name,
                    core_income: HealthDatum {
                        value: country.core_income,
                        color: (country.core_income * blue_max / max_income) as u8,
                    },
                    treasury_balance: HealthDatum {
                        value: country.treasury_balance,
                        color: treasury_balance_color as u8,
                    },
                    development: HealthDatum {
                        value: country.development,
                        color: (country.development * blue_max / max_development) as u8,
                    },
                    buildings: HealthDatum {
                        value: country.buildings as f32,
                        color: (country.buildings as f32 * blue_max / max_buildings as f32) as u8,
                    },
                    inflation: HealthDatum {
                        value: country.inflation,
                        color: (blue_max - (country.inflation * blue_max / max_inflation)) as u8,
                    },
                    best_general: country
                        .armed_forces
                        .best_general
                        .as_ref()
                        .map(|x| {
                            let total = (x.fire + x.shock + x.maneuver + x.siege) as f32;
                            LeaderDatum {
                                value: total,
                                fire: x.fire,
                                shock: x.shock,
                                maneuver: x.maneuver,
                                siege: x.siege,
                                color: ((12. - (best_general - total).min(12.)) * (blue_max / 12.))
                                    as u8,
                            }
                        })
                        .unwrap_or_else(|| LeaderDatum {
                            value: 0.,
                            fire: 0,
                            shock: 0,
                            maneuver: 0,
                            siege: 0,
                            color: 0,
                        }),

                    land_morale: HealthStat {
                        value: country.land_morale.total,
                        range: country.land_morale.range,
                        color: (country.land_morale.total * f64::from(blue_max) / max_land_morale)
                            as u8,
                    },
                    // No more discipline than the base is neutral
                    discipline: HealthStat {
                        value: country.discipline.total,
                        range: country.discipline.range,
                        color: (f64::from(blue_min)
                            + (country.discipline.total - 100.0)
                                / (max_discipline - 100.0).max(1.0)
                                * f64::from(blue_max - blue_min))
                            as u8,
                    },

                    army_tradition: HealthDatum {
                        value: country.army_tradition,
                        color: (country.army_tradition * blue_max / 100.) as u8,
                    },

                    net_manpower: HealthDatum {
                        value: country.armed_forces.net_manpower,
                        color: net_manpower_color as u8,
                    },

                    max_manpower: HealthDatum {
                        value: country.armed_forces.max_manpower,
                        color: (country.armed_forces.max_manpower * blue_max / max_max_manpower)
                            as u8,
                    },

                    force_strength: HealthDatum {
                        value: standard_regiments,
                        color: (standard_regiments * blue_max / max_force_strength) as u8,
                    },

                    land_force_limit: HealthStat {
                        value: country.land_force_limit.total,
                        range: country.land_force_limit.range,
                        color: (country.land_force_limit.total * f64::from(blue_max)
                            / max_land_force_limit) as u8,
                    },

                    professionalism: HealthDatum {
                        value: country.professionalism,
                        color: (country.professionalism * blue_max) as u8,
                    },

                    best_admiral: country
                        .armed_forces
                        .best_admiral
                        .as_ref()
                        .map(|x| {
                            let total = (x.fire + x.shock + x.maneuver) as f32;
                            LeaderDatum {
                                value: total,
                                fire: x.fire,
                                shock: x.shock,
                                maneuver: x.maneuver,
                                siege: x.siege,
                                color: ((12. - (best_admiral - total).min(12.)) * (blue_max / 12.))
                                    as u8,
                            }
                        })
                        .unwrap_or_else(|| LeaderDatum {
                            value: 0.,
                            fire: 0,
                            shock: 0,
                            maneuver: 0,
                            siege: 0,
                            color: 0,
                        }),

                    naval_morale: HealthDatumOptional {
                        value: country.armed_forces.naval_morale,
                        color: country
                            .armed_forces
                            .naval_morale
                            .map(|x| x * blue_max / max_naval_morale)
                            .unwrap_or(blue_min) as u8,
                    },

                    navy_tradition: HealthDatum {
                        value: country.navy_tradition,
                        color: (country.navy_tradition * blue_max / 100.) as u8,
                    },

                    ships: HealthDatum {
                        value: ships,
                        color: (ships * blue_max / max_ships as f32) as u8,
                    },

                    stability: HealthDatum {
                        value: country.stability,
                        color: ((country.stability - -3.) * blue_max / (3. - -3.)) as u8,
                    },

                    ideas: HealthDatum {
                        value: country.ideas as f32,
                        color: ((12. - ((max_ideas - country.ideas).min(12) as f32))
                            * (blue_max / 12.)) as u8,
                    },

                    technology: HealthTechnology {
                        value: tech_total,
                        adm: country.technology.adm_tech,
                        dip: country.technology.dip_tech,
                        mil: country.technology.mil_tech,
                        color: ((12. - ((max_tech as f32) - tech_total).min(12.))
                            * (blue_max / 12.)) as u8,
                    },

                    corruption: HealthDatum {
                        value: country.corruption,
                        color: (blue_max - (country.corruption * blue_max / max_corruption)) as u8,
                    },
                    armed_forces: country.armed_forces,
                }
            })
            .collect();

        HealthData { data: health }
    }
}
