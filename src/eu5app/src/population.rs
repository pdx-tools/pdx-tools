//! Population change rates derived from the save.

use eu5save::models::{Gamestate, Location, PopulationChangeCause, PopulationType};

/// People per unit of a pop's `size`. The save stores pop sizes in
/// thousands; [`Gamestate::location_population`] applies the same scale.
pub const POP_SIZE_SCALE: f64 = 1000.0;

/// The people in one pop: the rule of [`Gamestate::location_population`], so
/// that the people of each type add up to a location's population.
pub fn pop_people(size: f64) -> u32 {
    (size * POP_SIZE_SCALE).floor() as u32
}

/// The pop types in the game's order. `tables/types.ts` has their names in the
/// same order.
pub const POP_TYPES: [PopulationType; 8] = [
    PopulationType::Peasants,
    PopulationType::Laborers,
    PopulationType::Burghers,
    PopulationType::Nobles,
    PopulationType::Clergy,
    PopulationType::Soldiers,
    PopulationType::Slaves,
    PopulationType::Tribesmen,
];

/// The place of a pop type in [`POP_TYPES`]. A type the game added later has none.
pub fn pop_type_index(kind: PopulationType) -> Option<usize> {
    POP_TYPES.iter().position(|&known| known == kind)
}

/// Number of population ticks in a year. The game shows the recorded
/// changes as "Last month change".
const TICKS_PER_YEAR: f64 = 12.0;

/// Converts a per-tick rate to the yearly rate the game shows. The game
/// defines the monthly pool as `population * yearly_growth / 12`, so the
/// inverse is a linear scale, not a compound one.
fn annualize_monthly_rate(monthly: f64) -> f64 {
    monthly * TICKS_PER_YEAR
}

/// The people born in a location in a year at the rate of the last
/// population tick, in the same unit as [`Gamestate::location_population`].
///
/// It is never below 0. The game takes births and natural deaths together, and
/// where the deaths are more, it records the loss as starvation and no births.
pub fn location_yearly_births(location: &Location<'_>) -> f64 {
    // `location_population` scales pop sizes, the changes keep the raw pop
    // size unit.
    annualize_monthly_rate(location.population.changes.reproduction.total() * POP_SIZE_SCALE)
}

/// The people that a location gains in a year by births less deaths, at the rate
/// of the last population tick. Below 0 where more people die than are born.
///
/// The save has the two as causes of their own: `Reproduction` where the births
/// are more, and `Starvation` where the deaths are.
pub fn location_natural_change(location: &Location<'_>) -> f64 {
    let changes = location.population.pop_stats.as_ref();
    let natural: f64 = changes
        .into_iter()
        .flat_map(|stats| stats.changes)
        .filter(|change| {
            matches!(
                change.cause,
                PopulationChangeCause::Reproduction | PopulationChangeCause::Starvation
            )
        })
        .map(|change| change.change)
        .sum();
    annualize_monthly_rate(natural * POP_SIZE_SCALE)
}

/// [`location_natural_change`] as a fraction of the location's population, as
/// the game shows "Yearly Population Growth". The save records only what the
/// last tick did, not the growth formula, so this is the realized rate at the
/// save date. A location without population has a rate of zero.
pub fn location_natural_rate(gamestate: &Gamestate<'_>, location: &Location<'_>) -> f64 {
    let population = gamestate.location_population(location);
    if population <= 0.0 {
        return 0.0;
    }

    location_natural_change(location) / population
}
