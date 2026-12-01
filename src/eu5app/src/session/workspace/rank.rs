use crate::entity_profile::Rank;

/// A rank in the making: the entities above a value, and those that have it.
#[derive(Default)]
pub(super) struct RankCount {
    pub above: u32,
    pub tied: u32,
}

impl RankCount {
    pub fn see(&mut self, other: f64, own: f64) {
        if other > own {
            self.above += 1;
        } else if other == own {
            self.tied += 1;
        }
    }

    /// One plus the entities above, so a tie shares the better rank.
    pub fn rank(&self) -> u32 {
        self.above + 1
    }
}

/// The rank of each value among them all. Each value is one of its own tie.
pub(super) fn ranks_of(values: &[f64]) -> Vec<Rank> {
    values
        .iter()
        .map(|&own| {
            let mut count = RankCount::default();
            for &other in values {
                count.see(other, own);
            }
            Rank {
                rank: count.rank(),
                tied: count.tied,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tie_shares_the_better_rank() {
        let ranks: Vec<_> = ranks_of(&[3.0, 5.0, 5.0, 1.0])
            .into_iter()
            .map(|r| (r.rank, r.tied))
            .collect();
        assert_eq!(ranks, [(3, 1), (1, 2), (1, 2), (4, 1)]);
    }
}
