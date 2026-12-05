use crate::{models::LocalizedTag, workspace::Eu4Workspace};
use eu4save::CountryTag;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Serialize, Deserialize, PartialEq, Clone, Copy)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub enum TagsState {
    #[serde(rename = "all")]
    All,
    #[serde(rename = "alive")]
    Alive,
    #[serde(rename = "dead")]
    Dead,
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
        let existing_tags: HashSet<_> = self
            .province_owners
            .initial
            .iter()
            .chain(self.province_owners.changes.iter().map(|x| &x.to))
            .chain(
                self.query
                    .save()
                    .game
                    .provinces
                    .values()
                    .filter_map(|x| x.owner.as_ref()),
            )
            .collect();

        let mut tags: HashSet<CountryTag> = filter.include.iter().copied().collect();
        let players: HashSet<_> = self.all_players().into_iter().collect();
        for (tag, country) in &self.query.save().game.countries {
            if tag.is_none() || !existing_tags.contains(tag) {
                continue;
            }

            let insert = if players.contains(tag) {
                matches!(
                    (filter.players, country.num_of_cities),
                    (TagsState::All, _) | (TagsState::Dead, 0) | (TagsState::Alive, _)
                )
            } else {
                match (ai, country) {
                    (AiTagsState::All, _) => true,
                    (AiTagsState::Dead, x) if x.num_of_cities == 0 => true,
                    (AiTagsState::Alive, x) if x.num_of_cities != 0 => true,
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
        let tags = self.matching_tags(filter);
        if tags.len() > limit {
            let ai = if self.player_histories.len() == 1 {
                AiTagsState::Great
            } else {
                AiTagsState::None
            };

            let ntags = self.matching_tags_with(filter, ai);

            let inter: HashSet<CountryTag> = tags.intersection(&ntags).cloned().collect();
            if inter.is_empty() {
                tags.into_iter()
                    .enumerate()
                    .filter(|(i, _x)| *i < limit)
                    .map(|(_i, x)| x)
                    .collect()
            } else {
                inter
            }
        } else if filter.ai == AiTagsState::Alive && self.player_histories.len() == 1 {
            // If there are fewer AI alive than the limit, we should consider
            // past greats to the AI that is alive
            self.matching_tags_with(filter, AiTagsState::Great)
        } else {
            tags
        }
    }
}
