use crate::{
    models::{
        LocalizedCountryExpense, LocalizedCountryIncome, LocalizedLedger, OptionalLedgerPoint,
    },
    tag_filter::{TagFilterPayload, TagFilterPayloadRaw},
    workspace::Eu4Workspace,
};
use eu4game::SaveGameQuery;
use eu4save::{CountryTag, query::LedgerPoint};
use std::collections::{HashMap, HashSet};

impl Eu4Workspace<'_> {
    fn localize_ledger_points(&self, iter: impl Iterator<Item = LedgerPoint>) -> LocalizedLedger {
        let mut points: Vec<_> = iter
            .map(|x| OptionalLedgerPoint {
                tag: x.tag,
                year: x.year,
                value: Some(x.value),
            })
            .collect();

        points.sort_unstable_by(|a, b| a.year.cmp(&b.year).then_with(|| a.tag.cmp(&b.tag)));

        // Necessary to mark the next year after a last known value as null else
        // g2plot will interpolate between two years which we want to avoid
        let mut result = Vec::with_capacity(points.capacity());
        for window in points.windows(2) {
            let x = window.first().unwrap();
            let y = window.get(1).unwrap();

            result.push(x.clone());
            if x.tag == y.tag {
                for i in x.year + 1..y.year {
                    result.push(OptionalLedgerPoint {
                        tag: x.tag,
                        year: i,
                        value: None,
                    })
                }
            }
        }

        if let Some(last) = points.last() {
            result.push(last.clone())
        }

        let tag_set: HashSet<_> = result.iter().map(|x| x.tag).collect();
        let tag_names: HashMap<_, _> = tag_set
            .iter()
            .map(|tag| (tag, self.localize_tag(*tag)))
            .collect();

        result.sort_unstable_by(|a, b| {
            a.year.cmp(&b.year).then_with(|| {
                tag_names
                    .get(&a.tag)
                    .map(|x| &x.name)
                    .cmp(&tag_names.get(&b.tag).map(|x| &x.name))
            })
        });

        let localization = tag_names.into_values().collect();

        LocalizedLedger {
            points: result,
            localization,
        }
    }

    pub fn get_annual_income_ledger(&self, payload: TagFilterPayloadRaw) -> LocalizedLedger {
        let tags = self.filter_stored_tags(payload, 30);
        let ledger = tags
            .into_iter()
            .filter_map(|x| self.nation_events.iter().find(|events| events.stored == x))
            .flat_map(|x| self.query.income_statistics_ledger(x));

        self.localize_ledger_points(ledger)
    }

    pub fn get_annual_nation_size_ledger(&self, payload: TagFilterPayloadRaw) -> LocalizedLedger {
        let tags = self.filter_stored_tags(payload, 30);
        let ledger = tags
            .into_iter()
            .filter_map(|x| self.nation_events.iter().find(|events| events.stored == x))
            .flat_map(|x| self.query.nation_size_statistics_ledger(x));

        self.localize_ledger_points(ledger)
    }

    pub fn get_annual_score_ledger(&self, payload: TagFilterPayloadRaw) -> LocalizedLedger {
        let tags = self.filter_stored_tags(payload, 30);
        let ledger = tags
            .into_iter()
            .filter_map(|x| self.nation_events.iter().find(|events| events.stored == x))
            .flat_map(|x| self.query.score_statistics_ledger(x));

        self.localize_ledger_points(ledger)
    }

    pub fn get_annual_inflation_ledger(&self, payload: TagFilterPayloadRaw) -> LocalizedLedger {
        let tags = self.filter_stored_tags(payload, 30);
        let ledger = tags
            .into_iter()
            .filter_map(|x| self.nation_events.iter().find(|events| events.stored == x))
            .flat_map(|x| self.query.inflation_statistics_ledger(x));

        self.localize_ledger_points(ledger)
    }

    pub fn get_countries_income(
        &self,
        payload: TagFilterPayloadRaw,
    ) -> HashMap<CountryTag, LocalizedCountryIncome> {
        let payload = TagFilterPayload::from(payload);
        let filter = self.matching_tags(&payload);
        let save_game_query = SaveGameQuery::new(&self.query, &self.game);

        self.query
            .countries()
            .filter(|x| filter.contains(&x.tag))
            .map(|x| {
                (
                    x.tag,
                    LocalizedCountryIncome {
                        income: self.query.country_income_breakdown(x.country),
                        name: save_game_query.localize_country(&x.tag),
                    },
                )
            })
            .collect()
    }

    pub fn get_countries_expenses(
        &self,
        payload: TagFilterPayloadRaw,
    ) -> HashMap<CountryTag, LocalizedCountryExpense> {
        let payload = TagFilterPayload::from(payload);
        let filter = self.matching_tags(&payload);
        let save_game_query = SaveGameQuery::new(&self.query, &self.game);
        self.query
            .countries()
            .filter(|x| filter.contains(&x.tag))
            .map(|x| {
                (
                    x.tag,
                    LocalizedCountryExpense {
                        expenses: self.query.country_expense_breakdown(x.country),
                        name: save_game_query.localize_country(&x.tag),
                    },
                )
            })
            .collect()
    }

    pub fn get_countries_total_expenses(
        &self,
        payload: TagFilterPayloadRaw,
    ) -> HashMap<CountryTag, LocalizedCountryExpense> {
        let payload = TagFilterPayload::from(payload);
        let filter = self.matching_tags(&payload);
        let save_game_query = SaveGameQuery::new(&self.query, &self.game);
        self.query
            .countries()
            .filter(|x| filter.contains(&x.tag))
            .map(|x| {
                (
                    x.tag,
                    LocalizedCountryExpense {
                        expenses: self.query.country_total_expense_breakdown(x.country),
                        name: save_game_query.localize_country(&x.tag),
                    },
                )
            })
            .collect()
    }
}
