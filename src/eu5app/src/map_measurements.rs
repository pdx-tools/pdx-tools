use eu5save::models::{Country, Gamestate, LocationIndexedVec};

pub(crate) fn location_building_levels(game: &Gamestate<'_>) -> LocationIndexedVec<f64> {
    let mut levels = game.locations.create_index(0.0);
    for building in game.building_manager.database.iter() {
        if let Some(idx) = game.locations.get(building.location)
            && game.locations.index(idx).location().owner == building.owner
        {
            levels[idx] += building.level;
        }
    }
    levels
}

/// False for a save of 1.2, which has the ranks alone.
pub(crate) fn great_power_points_recorded(game: &Gamestate<'_>) -> bool {
    let mut countries = game.countries.iter().filter_map(|entry| entry.data());
    countries.any(|country| country.great_power_points > 0.0)
}

/// 1 is the first. The save numbers a country without points after all others, and
/// so it has no rank here, unless no points are recorded at all.
pub(crate) fn great_power_rank(country: &Country<'_>, points_recorded: bool) -> Option<i32> {
    let is_ranked = country.great_power_points > 0.0 || !points_recorded;
    Some(country.great_power_rank).filter(|&rank| is_ranked && rank > 0)
}
