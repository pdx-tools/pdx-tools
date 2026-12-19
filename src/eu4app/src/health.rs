use crate::{
    models::{
        CountryHealth, CountryStat, HealthData, HealthLeader, HealthRegiments, HealthShips,
        HealthTechnology,
    },
    tag_filter::{AiTagsState, TagFilter},
    workspace::Eu4Workspace,
};
use eu4game::SaveGameQuery;
use eu4save::models::Leader;

impl Eu4Workspace<'_> {
    /// The raw values of the overview for every living country that
    /// the filter matches.
    pub fn health(&self, filter: &TagFilter) -> HealthData {
        let sgq = SaveGameQuery::new(&self.query, &self.game);
        let resolver = self.modifiers();
        // Every country of a lobby, its great powers too. Every living country
        // is too broad: it falls back to the players, or to the great powers
        // of a single-player save, at the limit of the other charts.
        let limit = match filter.ai {
            AiTagsState::Alive | AiTagsState::All => 30,
            AiTagsState::Great | AiTagsState::Dead | AiTagsState::None => 100,
        };
        let tags = self.filter_stored_tags(filter, limit);
        let save = self.query.save();
        let leader = |x: &Leader| HealthLeader {
            name: x.name.clone(),
            fire: x.fire,
            shock: x.shock,
            maneuver: x.maneuver,
            siege: x.siege,
        };

        let data = save
            .game
            .countries
            .iter()
            .filter(|(tag, country)| country.num_of_cities > 0 && tags.contains(tag))
            .map(|(tag, country)| {
                let income = self.query.country_income_breakdown(country);
                let expenses = self.query.country_expense_breakdown(country);
                // The recurring lines of the budget (see budget.ts), but a treasure
                // fleet, whose arrival would hide a deficit that month
                let recurring_income = income.taxation
                    + income.production
                    + income.trade
                    + income.gold
                    + income.siphoning_income
                    + income.tariffs
                    + income.vassals
                    + income.condottieri
                    + income.harbor_fees
                    + income.knowledge_sharing
                    + income.subsidies
                    + income.war_reparations;
                let recurring_expenses = expenses.army_maintenance
                    + expenses.fleet_maintenance
                    + expenses.advisor_maintenance
                    + expenses.colonists
                    + expenses.missionaries
                    + expenses.fort_maintenance
                    + expenses.state_maintenance
                    + expenses.root_out_corruption
                    + expenses.interest
                    + expenses.condottieri
                    + expenses.knowledge_sharing
                    + expenses.subsidies
                    + expenses.tariffs
                    + expenses.vassal_fee
                    + expenses.war_reparations;

                let forces = self.armed_forces(country);
                let stat = |stat| resolver.country_stat(*tag, stat).map(|x| x.summary());
                let wars = save
                    .game
                    .active_wars
                    .iter()
                    // A war over can linger with one side empty: no enemy, no war
                    .filter(|war| {
                        let (ours, theirs) = if war.attackers.contains(tag) {
                            (&war.attackers, &war.defenders)
                        } else {
                            (&war.defenders, &war.attackers)
                        };
                        ours.contains(tag) && !theirs.is_empty()
                    })
                    .map(|war| war.name.clone())
                    .collect();

                CountryHealth {
                    tag: *tag,
                    name: sgq.localize_country(tag),
                    great_power_score: country.great_power_score,
                    income: crate::analysis::core_income(&self.query, country),
                    treasury: country.treasury,
                    loans: country.loans.iter().map(|x| x.amount).sum::<i32>() as f32,
                    monthly_income: recurring_income,
                    monthly_balance: recurring_income - recurring_expenses,
                    development: country.development,
                    inflation: country.inflation,
                    corruption: country.corruption,
                    army: forces.army_size,
                    manpower: country.manpower,
                    net_manpower: forces.net_manpower,
                    max_manpower: forces.max_manpower,
                    land_morale: stat(CountryStat::LandMorale),
                    discipline: stat(CountryStat::Discipline),
                    infantry_combat_ability: stat(CountryStat::InfantryCombatAbility),
                    cavalry_combat_ability: stat(CountryStat::CavalryCombatAbility),
                    artillery_combat_ability: stat(CountryStat::ArtilleryCombatAbility),
                    land_force_limit: stat(CountryStat::LandForceLimit),
                    professionalism: country.army_professionalism,
                    army_tradition: country.army_tradition,
                    best_general: forces.best_general.as_ref().map(leader),
                    regiments: HealthRegiments {
                        infantry: forces.infantry_units.count,
                        cavalry: forces.cavalry_units.count,
                        artillery: forces.artillery_units.count,
                        mercenary: forces.mercenary_units.count,
                    },
                    ships: HealthShips {
                        heavy: forces.heavy_ship_units,
                        light: forces.light_ship_units,
                        galley: forces.galley_units,
                        transport: forces.transport_units,
                    },
                    naval_morale: forces.naval_morale,
                    navy_tradition: country.navy_tradition,
                    // The save may carry an admiral's siege, but it counts for nothing at sea
                    best_admiral: forces.best_admiral.as_ref().map(|x| HealthLeader {
                        siege: 0,
                        ..leader(x)
                    }),
                    technology: HealthTechnology {
                        adm: country.technology.adm_tech,
                        dip: country.technology.dip_tech,
                        mil: country.technology.mil_tech,
                    },
                    ideas_unlocked: country
                        .active_idea_groups
                        .iter()
                        .map(|(_, count)| u32::from(*count))
                        .sum(),
                    stability: country.stability,
                    war_exhaustion: country.war_exhaustion,
                    overextension: country.overextension,
                    wars,
                }
            })
            .collect();

        HealthData { data }
    }
}
