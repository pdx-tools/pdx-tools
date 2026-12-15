use crate::{Game, Snapshot, Store};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::collections::HashSet;

/// The snapshots that a query reads.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Selection {
    #[default]
    All,
    Ids {
        ids: Vec<String>,
    },
}

/// The selected snapshots of one campaign, in date order. Queries read
/// only these snapshots.
#[derive(Debug)]
pub struct View<'a, G: Game> {
    snapshots: Vec<&'a Snapshot<G>>,
    shared: &'a G::Shared,
}

impl<'a, G: Game> View<'a, G> {
    /// The store keeps one campaign, so another campaign selects nothing.
    pub fn select(store: &'a Store<G>, campaign_id: &str, selection: &Selection) -> Self {
        let snapshots = if store.campaign() != Some(campaign_id) {
            Vec::new()
        } else {
            match selection {
                Selection::All => store.snapshots().iter().collect(),
                Selection::Ids { ids } => {
                    let ids: HashSet<&str> = ids.iter().map(String::as_str).collect();
                    store
                        .snapshots()
                        .iter()
                        .filter(|snapshot| ids.contains(snapshot.descriptor().id().as_str()))
                        .collect()
                }
            }
        };
        Self {
            snapshots,
            shared: store.shared(),
        }
    }

    pub fn snapshots(&self) -> &[&'a Snapshot<G>] {
        &self.snapshots
    }

    /// The registries of the store, such as its text dictionaries.
    pub fn shared(&self) -> &'a G::Shared {
        self.shared
    }

    pub fn ids(&self) -> Vec<String> {
        self.snapshots
            .iter()
            .map(|snapshot| snapshot.descriptor().id())
            .collect()
    }
}

/// The values of one key, aligned to the snapshot IDs of the reply. A gap
/// has no value.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct Series<K> {
    pub key: K,
    pub values: Vec<Option<f64>>,
}

/// The queries of a game. Use [`queries!`](crate::queries) to declare them.
pub trait Query<G: Game>: DeserializeOwned {
    type Answer: Serialize;
    fn answer(self, view: &View<'_, G>) -> Self::Answer;
}

#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct QueryRequest<Q> {
    pub generation: u32,
    pub campaign_id: String,
    /// All snapshots of the campaign when not given.
    #[serde(default)]
    pub selection: Selection,
    /// Every query reads the same snapshots, so the answers align.
    pub queries: Vec<Q>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct QueryReply<A> {
    /// The generation of the session that answered.
    pub generation: u32,
    /// The snapshots that the queries read, in date order. The values of an
    /// answer are aligned to them, and a gap has no value.
    pub snapshot_ids: Vec<String>,
    pub outcome: QueryOutcome<A>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum QueryOutcome<A> {
    /// One answer for each query, in the order of the queries.
    Ok { answers: Vec<A> },
    /// The request is from another session generation.
    Stale,
}

/// Declare the queries of a game: a query enum, an answer enum with one
/// variant of the same name for each query, and the function that answers
/// each query. The answer of a query always has its kind, so TypeScript can
/// find the answer type of each query from the two enums.
///
/// ```ignore
/// campaign_analysis::queries! {
///     pub enum Eu4Query for Eu4Analysis => Eu4Answer {
///         WorldDevelopment => Vec<Option<f64>> = world_development,
///         CountrySeries { tags: Vec<CountryTag>, metric: CountryMetric } => Vec<Series<CountryTag>> = country_series,
///     }
/// }
/// ```
///
/// Each function takes the view and then the fields of its query.
#[macro_export]
macro_rules! queries {
    (
        $(#[$meta:meta])*
        $vis:vis enum $query:ident for $game:ty => $answer:ident {
            $(
                $(#[$variant_meta:meta])*
                $variant:ident $({ $($(#[$field_meta:meta])* $field:ident : $field_ty:ty),* $(,)? })? => $output:ty = $run:path
            ),* $(,)?
        }
    ) => {
        $(#[$meta])*
        #[derive(Debug, Clone, serde::Deserialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
        #[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
        $vis enum $query {
            $(
                $(#[$variant_meta])*
                $variant $({ $($(#[$field_meta])* $field: $field_ty),* })?
            ),*
        }

        #[derive(Debug, Clone, serde::Serialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
        #[serde(tag = "kind", content = "value", rename_all = "camelCase")]
        $vis enum $answer {
            $($variant($output)),*
        }

        impl $crate::Query<$game> for $query {
            type Answer = $answer;

            fn answer(self, view: &$crate::View<'_, $game>) -> $answer {
                match self {
                    $(
                        $query::$variant $({ $($field),* })? =>
                            $answer::$variant($run(view $($(, $field)*)?)),
                    )*
                }
            }
        }
    };
}
