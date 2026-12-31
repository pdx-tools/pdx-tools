use crate::analysis::{ChartCountries, is_generated_tag};
use crate::{models::LocalizedTag, workspace::Eu4Workspace};
use eu4save::CountryTag;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Serialize, Deserialize, PartialEq, Clone, Copy)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub enum TagsState {
    #[serde(rename = "all")]
    All,
    #[serde(rename = "none")]
    None,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Clone, Copy)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub enum AiTagsState {
    #[serde(rename = "all")]
    All,
    #[serde(rename = "alive")]
    Alive,
    #[serde(rename = "great")]
    Great,
    #[serde(rename = "dead")]
    Dead,
    #[serde(rename = "none")]
    None,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct TagFilter {
    pub players: TagsState,
    pub ai: AiTagsState,
    pub include: Vec<CountryTag>,
    pub exclude: Vec<CountryTag>,
    pub include_subjects: bool,
}

impl Eu4Workspace<'_> {
    pub fn matching_countries(&self, filter: &TagFilter) -> Vec<LocalizedTag> {
        let mut result: Vec<_> = self
            .matching_tags(filter)
            .into_iter()
            .map(|tag| self.localize_tag(tag))
            .collect();

        result.sort_unstable_by_key(|x| x.tag);

        result
    }

    pub fn matching_tags(&self, filter: &TagFilter) -> HashSet<CountryTag> {
        self.matching_tags_with(filter, filter.ai)
    }

    fn matching_tags_with(&self, filter: &TagFilter, ai: AiTagsState) -> HashSet<CountryTag> {
        let provinces = self.query.save().game.provinces.values();
        let owners: HashSet<_> = provinces.filter_map(|x| x.owner.as_ref()).collect();
        let existing_tags: HashSet<_> = self
            .province_owners
            .initial
            .iter()
            .chain(self.province_owners.changes.iter().map(|x| &x.to))
            .chain(owners.iter().copied())
            .collect();

        let mut tags: HashSet<CountryTag> = filter.include.iter().copied().collect();
        let players: HashSet<_> = self.all_players().into_iter().collect();
        for (tag, country) in &self.query.save().game.countries {
            if tag.is_none() || !existing_tags.contains(tag) {
                continue;
            }

            let insert = if players.contains(tag) {
                filter.players == TagsState::All
            } else {
                match (ai, country) {
                    (AiTagsState::All, _) => true,
                    // A country of colonies, or a tribe on the first day, has no cities
                    (AiTagsState::Dead, _) => !owners.contains(tag),
                    (AiTagsState::Alive, _) => owners.contains(tag),
                    (AiTagsState::Great, x) if x.is_great_power && x.raw_development > 100.0 => {
                        true
                    }
                    _ => false,
                }
            };

            if insert {
                tags.insert(*tag);
            }
        }

        if filter.include_subjects {
            let included_subjects = tags
                .iter()
                .filter_map(|tag| self.query.country(tag))
                .flat_map(|x| x.subjects.iter())
                .filter_map(|subject| self.query.save_country(subject))
                .flat_map(|subject| {
                    std::iter::once(subject.tag).chain(subject.country.subjects.iter().cloned())
                })
                .collect::<Vec<_>>();

            tags.extend(included_subjects);
        }

        // If the user wants to view great tags but there fewer than 8 alive
        // great powers then use the best historical great powers
        if tags.len() < 8 && ai == AiTagsState::Great {
            let mut great_scores: Vec<_> = self
                .query
                .save()
                .game
                .countries
                .iter()
                .map(|(tag, c)| (c.great_power_score, tag))
                .filter(|(score, tag)| *score > 1. && !tags.contains(tag))
                .collect();
            great_scores
                .sort_unstable_by(|(ascore, _), (bscore, _)| ascore.total_cmp(bscore).reverse());
            let dead_greats = great_scores
                .iter()
                .map(|(_, tag)| tag)
                .take(8 - tags.len())
                .copied();
            tags.extend(dead_greats)
        }

        for tag in &filter.exclude {
            tags.remove(tag);
        }

        tags
    }

    pub(crate) fn filter_stored_tags(
        &self,
        filter: &TagFilter,
        limit: usize,
    ) -> HashSet<CountryTag> {
        self.filter_stored_tags_where(filter, limit, |_| true)
    }

    /// The tags of the filter that `keep` accepts, at most `limit` of them.
    fn filter_stored_tags_where(
        &self,
        filter: &TagFilter,
        limit: usize,
        keep: impl Fn(&CountryTag) -> bool + Copy,
    ) -> HashSet<CountryTag> {
        let matching = |ai| -> HashSet<CountryTag> {
            self.matching_tags_with(filter, ai)
                .into_iter()
                .filter(keep)
                .collect()
        };
        let tags = matching(filter.ai);
        if tags.len() > limit {
            let ai = if self.player_histories.len() == 1 {
                AiTagsState::Great
            } else {
                AiTagsState::None
            };

            let ntags = matching(ai);

            let inter: HashSet<CountryTag> = tags.intersection(&ntags).cloned().collect();
            if inter.is_empty() {
                // Sorted, so each call keeps the same tags.
                let mut tags: Vec<_> = tags.into_iter().collect();
                tags.sort_unstable();
                tags.into_iter().take(limit).collect()
            } else {
                inter
            }
        } else if filter.ai == AiTagsState::Alive && self.player_histories.len() == 1 {
            // If there are fewer AI alive than the limit, we should consider
            // past greats to the AI that is alive
            matching(AiTagsState::Great)
        } else {
            tags
        }
    }

    /// The countries of a campaign chart: the tags of the filter, up to the
    /// limit, and the generated tags that the chart leaves out.
    pub fn chart_countries(&self, filter: &TagFilter, limit: usize) -> ChartCountries {
        // The generated tags that the other charts show for this filter.
        let mut left_out: Vec<_> = self
            .filter_stored_tags(filter, limit)
            .into_iter()
            .filter(is_generated_tag)
            .collect();
        // The limit counts only the tags that the chart keeps.
        let mut tags: Vec<_> = self
            .filter_stored_tags_where(filter, limit, |tag| !is_generated_tag(tag))
            .into_iter()
            .collect();
        tags.sort_unstable();
        left_out.sort_unstable();
        ChartCountries { tags, left_out }
    }
}
