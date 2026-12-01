use super::rank::ranks_of;
use super::*;
use crate::entity_profile::{MarketPeople, MarketRanks};
use crate::population::pop_people;
use eu5save::models::MarketId;

/// A market's value and people, and its ranks among all markets.
pub(crate) struct MarketPeopleAgg {
    pub market_id: MarketId,
    pub center_idx: LocationIdx,
    /// Price times goods taken, as the market profile shows it.
    pub market_value: f64,
    pub people: MarketPeople,
    pub ranks: MarketRanks,
}

/// A market before its ranks are known.
struct Counted {
    market_id: MarketId,
    center_idx: LocationIdx,
    market_value: f64,
    people: MarketPeople,
}

impl Counted {
    fn value_per_million(&self) -> f64 {
        value_per_million(self.market_value, self.people.total)
    }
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

/// Each market's ranks among the markets: by people, value, value per 1M, and
/// each pop type's share of its people.
fn market_ranks(rows: &[Counted]) -> Vec<MarketRanks> {
    let of = |value: fn(&Counted) -> f64| ranks_of(&rows.iter().map(value).collect::<Vec<_>>());
    let people = of(|r| f64::from(r.people.total));
    let value = of(|r| r.market_value);
    let per_million = of(Counted::value_per_million);
    let all_shares: Vec<[f64; 8]> = rows.iter().map(|r| r.people.shares()).collect();
    let shares: Vec<Vec<_>> = (0..8)
        .map(|t| ranks_of(&all_shares.iter().map(|s| s[t]).collect::<Vec<_>>()))
        .collect();
    (0..rows.len())
        .map(|i| MarketRanks {
            people: people[i],
            market_value: value[i],
            value_per_million: per_million[i],
            type_shares: std::array::from_fn(|t| shares[t][i]),
        })
        .collect()
}

impl Eu5Workspace<'_> {
    /// One row for each market whose center is a location of the save, counted
    /// once: the people and values are those of the save date.
    pub(crate) fn market_people(&self) -> &[MarketPeopleAgg] {
        self.market_people.get_or_init(|| {
            let rows = self.count_market_people();
            let ranks = market_ranks(&rows);
            rows.into_iter()
                .zip(ranks)
                .map(|(row, ranks)| MarketPeopleAgg {
                    market_id: row.market_id,
                    center_idx: row.center_idx,
                    market_value: row.market_value,
                    people: row.people,
                    ranks,
                })
                .collect()
        })
    }

    fn count_market_people(&self) -> Vec<Counted> {
        let mut rows = Vec::new();
        let mut row_of: FxHashMap<MarketId, usize> = FxHashMap::default();
        for (market_id, market) in self.gamestate.market_manager.database.iter_with_id() {
            let Some(center_idx) = self.gamestate.locations.get(market.center) else {
                continue;
            };
            row_of.insert(market_id, rows.len());
            rows.push(Counted {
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
    use crate::entity_profile::Rank;

    fn market(id: u32, value: f64, by_type: [u32; 8]) -> Counted {
        let by_type = crate::population::PopTypePeople(by_type);
        Counted {
            market_id: MarketId::new(id),
            center_idx: LocationIdx::new(id),
            market_value: value,
            people: MarketPeople {
                total: by_type.total(),
                unowned: 0,
                by_type,
            },
        }
    }

    #[test]
    fn markets_rank_by_each_figure_and_share() {
        let rows = [
            market(1, 10.0, [50, 50, 0, 0, 0, 0, 0, 0]),
            market(2, 30.0, [100, 0, 0, 0, 0, 0, 0, 0]),
            market(3, 20.0, [25, 75, 0, 0, 0, 0, 0, 0]),
        ];
        let ranks = market_ranks(&rows);
        let rank = |r: Rank| (r.rank, r.tied);
        assert_eq!(rank(ranks[1].people), (1, 3));
        assert_eq!(rank(ranks[1].market_value), (1, 1));
        assert_eq!(rank(ranks[0].value_per_million), (3, 1));
        assert_eq!(rank(ranks[2].type_shares[1]), (1, 1));
        assert_eq!(rank(ranks[1].type_shares[1]), (3, 1));
        // No market has burghers, so all share the first rank.
        assert_eq!(rank(ranks[0].type_shares[2]), (1, 3));
    }

    #[test]
    fn value_per_million_has_none_without_people() {
        assert_eq!(value_per_million(25.0, 0), 0.0);
        assert_eq!(value_per_million(1_071.0, 1_000_000), 1_071.0);
        assert_eq!(value_per_million(1.0, 2_000_000), 0.5);
    }
}
