use super::*;
use crate::entity_profile::MarketPeople;
use crate::population::pop_people;
use eu5save::models::MarketId;

/// A market's value and people.
pub(crate) struct MarketPeopleAgg {
    pub market_id: MarketId,
    pub center_idx: LocationIdx,
    /// Price times goods taken, as the market profile shows it.
    pub market_value: f64,
    pub people: MarketPeople,
}

impl MarketPeopleAgg {
    pub fn value_per_million(&self) -> f64 {
        value_per_million(self.market_value, self.people.total)
    }
}

/// Market value per 1,000,000 people. A market with no people has none.
pub fn value_per_million(value: f64, people: u32) -> f64 {
    if people == 0 {
        0.0
    } else {
        value / f64::from(people) * 1e6
    }
}

impl Eu5Workspace<'_> {
    /// One row for each market whose center is a location of the save.
    pub(crate) fn market_people(&self) -> Vec<MarketPeopleAgg> {
        let mut rows = Vec::new();
        let mut row_of: FxHashMap<MarketId, usize> = FxHashMap::default();
        for (market_id, market) in self.gamestate.market_manager.database.iter_with_id() {
            let Some(center_idx) = self.gamestate.locations.get(market.center) else {
                continue;
            };
            row_of.insert(market_id, rows.len());
            rows.push(MarketPeopleAgg {
                market_id,
                center_idx,
                market_value: market.market_value(),
                people: MarketPeople::default(),
            });
        }

        for entry in self.gamestate.locations.iter() {
            let loc = entry.location();
            let Some(row) = loc.market.and_then(|id| row_of.get(&id)) else {
                continue;
            };
            let people = &mut rows[*row].people;
            let owned = loc.owner.real_id().is_some();
            for &pop_id in loc.population.pops {
                let Some(pop) = self.gamestate.population.database.lookup(pop_id) else {
                    continue;
                };
                let count = pop_people(pop.size);
                people.total += count;
                people.by_type.add(pop.kind, count);
                if !owned {
                    people.unowned += count;
                }
            }
        }
        rows
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn value_per_million_has_none_without_people() {
        assert_eq!(value_per_million(25.0, 0), 0.0);
        assert_eq!(value_per_million(1_071.0, 1_000_000), 1_071.0);
        assert_eq!(value_per_million(1.0, 2_000_000), 0.5);
    }
}
