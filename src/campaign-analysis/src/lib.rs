//! Keeps the compact observations of the saves of one campaign and answers
//! typed queries across their dates.
//!
//! Each game declares its snapshot with [`Game`] and its queries with
//! [`queries!`]. A parser gives the binary form of a snapshot
//! ([`Observation::encode`]). JavaScript moves those bytes to the analysis
//! worker and does not read them. The worker keeps them in a [`Session`].
//!
//! Tables keep typed keys and immutable row columns. Keys must implement
//! `Copy`. Use domain IDs or composite IDs for table keys.
//! If a table needs text keys, put the texts in a snapshot dictionary
//! ([`Texts`]) and use its rows ([`TextRow`]) in keys. A store dictionary
//! ([`TextRegistry`]) keeps each text once and gives it a [`TextId`] that
//! is the same in every snapshot.
//!
//! The store counts column data, shared key data and dictionary text once
//! for admission.
//! This count excludes spare capacity, lookup maps, and temporary data.
//! Set the admission limit below the available memory to leave room for
//! these allocations. The limit does not guarantee that an import fits
//! in memory. Allocation counts are diagnostic values only.

mod columns;
mod descriptor;
mod query;
mod registry;
mod session;
mod snapshot;
mod store;
mod table;
mod text;
#[cfg(feature = "wasm")]
pub mod wasm;

pub use columns::{
    ColumnError, Columns, DecodeError, Decoder, Encoder, NullableColumn, PayloadError,
    ReferenceError, RowColumns, check_length,
};
pub use descriptor::{
    DerivedDescriptor, Descriptor, SnapshotDescriptor, SnapshotSource, date_from_sort, date_sort,
    snapshot_id,
};
pub use query::{Query, QueryOutcome, QueryReply, QueryRequest, Selection, Series, View};
pub use registry::Registry;
pub use session::Session;
pub use snapshot::Observation;
pub use store::{AnalysisError, AnalysisErrorName, Appended, Snapshot, Store, StoreMemory};
pub use table::{
    Column, IndexId, IndexRegistry, KeyError, KeyOrder, MapOrder, PrefixKey, Prefixed,
    PreparedIndex, RangeOrder, RegistryMemory, Row, RowError, RowRange, Sorted, Table, TableError,
};
pub use text::{PreparedTexts, TextId, TextRegistry, TextRow, Texts};

use serde::{Serialize, de::DeserializeOwned};
use std::fmt;

/// The snapshot rules of one game.
pub trait Game: Sized + 'static {
    const GAME: &'static str;
    /// The version of the game's part of the binary form: the descriptor
    /// fields of [`Game::Detail`] and the columns of [`Game::Payload`].
    /// Raise it when either changes. A snapshot of another version is
    /// refused as `AnalysisSnapshotVersion`.
    const PAYLOAD_VERSION: u8 = 1;
    /// The descriptor fields of this game: a struct with named fields, as
    /// JavaScript reads them next to the common fields. A game without
    /// fields uses an empty struct.
    type Detail: Serialize
        + DeserializeOwned
        + bitcode::Encode
        + bitcode::DecodeOwned
        + Clone
        + fmt::Debug;
    /// The concrete tables and dictionaries of a snapshot.
    type Payload: Columns + fmt::Debug;
    type Query: Query<Self>;
    /// The keys and texts that the snapshots of a store share.
    type Shared: Registry + Default + fmt::Debug;

    /// Check rules that require the complete payload. Construction and decode
    /// call this hook. Append accepts only a constructed observation.
    fn validate(payload: &Self::Payload) -> Result<(), PayloadError>;
    /// Prepare references against the shared registries without changing
    /// them. The store commits the plan only if the snapshot fits.
    fn prepare(
        payload: &mut Self::Payload,
        detail: &Self::Detail,
        shared: &Self::Shared,
    ) -> Result<<Self::Shared as Registry>::Prepared, AnalysisError>;
}

#[cfg(test)]
mod tests {
    use super::*;
    use jomini::common::Date;

    /// A game-neutral payload: one value for each geographic ID.
    #[derive(Debug)]
    struct TestGame;

    #[derive(Debug, Clone, PartialEq)]
    struct Values {
        table: Table<u32, Vec<f64>, MapOrder>,
    }
    impl Columns for Values {
        fn encode(&self, out: &mut Encoder) {
            self.table.encode_with(out, |keys, out| out.column(keys));
        }
        fn decode(input: &mut Decoder<'_>) -> Result<Self, DecodeError> {
            Ok(Self {
                table: Table::decode_map_order_with(input, |input| input.column())?,
            })
        }
        fn heap_bytes(&self) -> usize {
            self.table.columns().heap_bytes()
        }
        fn allocated_bytes(&self) -> usize {
            self.table.columns().allocated_bytes()
        }
    }

    /// Snapshots with equal IDs can share a layout name.
    #[derive(
        Debug,
        Clone,
        PartialEq,
        serde::Serialize,
        serde::Deserialize,
        bitcode::Encode,
        bitcode::Decode,
    )]
    struct Layout {
        layout: String,
    }

    fn sum(view: &View<'_, TestGame>, ids: Vec<u32>) -> Vec<Option<f64>> {
        view.snapshots()
            .iter()
            .map(|snapshot| {
                let table = &snapshot.payload().table;
                if ids.is_empty() {
                    return None;
                }
                ids.iter()
                    .map(|id| {
                        table
                            .row(id)
                            .map(|row| *table.value(row, |values| values).unwrap())
                    })
                    .sum()
            })
            .collect()
    }

    fn count(view: &View<'_, TestGame>) -> usize {
        view.snapshots().len()
    }

    queries! {
        enum TestQuery for TestGame => TestAnswer {
            Sum { ids: Vec<u32> } => Vec<Option<f64>> = sum,
            Count => usize = count,
        }
    }

    thread_local! {static VALIDATIONS: std::cell::Cell<usize> = const {std::cell::Cell::new(0)};}

    impl Game for TestGame {
        const GAME: &'static str = "test";
        type Detail = Layout;
        type Payload = Values;
        type Query = TestQuery;
        type Shared = IndexRegistry<u32>;

        fn validate(_: &Values) -> Result<(), PayloadError> {
            VALIDATIONS.with(|count| count.set(count.get() + 1));
            Ok(())
        }
        fn prepare(
            payload: &mut Values,
            detail: &Layout,
            shared: &Self::Shared,
        ) -> Result<PreparedIndex<u32>, AnalysisError> {
            shared.prepare(&mut payload.table, Some(&detail.layout))
        }
    }

    // One snapshot keeps 8 bytes of IDs and 16 bytes of values.
    const IDS: usize = 8;
    const VALUES: usize = 16;

    fn descriptor(hash: &str, date_sort: i32) -> SnapshotDescriptor {
        SnapshotDescriptor::new::<TestGame>(SnapshotSource {
            campaign_id: String::from("campaign"),
            content_hash: String::from(hash),
            date: date_from_sort(date_sort).unwrap(),
            game_version: String::from("1.0"),
        })
    }

    /// A snapshot whose layout name is its IDs.
    fn observation(descriptor: SnapshotDescriptor, ids: &[u32]) -> Observation<TestGame> {
        observation_in(descriptor, &format!("{ids:?}"), ids)
    }

    fn observation_in(
        descriptor: SnapshotDescriptor,
        layout: &str,
        ids: &[u32],
    ) -> Observation<TestGame> {
        Observation::new(
            descriptor,
            Layout {
                layout: String::from(layout),
            },
            Values {
                table: Table::map_order(
                    ids.to_vec(),
                    ids.iter().map(|id| f64::from(*id) * 10.0).collect(),
                )
                .unwrap(),
            },
        )
        .unwrap()
    }

    fn append(
        store: &mut Store<TestGame>,
        descriptor: SnapshotDescriptor,
        ids: &[u32],
        limit: usize,
    ) -> Result<Appended<Layout>, AnalysisError> {
        store.append(observation(descriptor, ids), limit)
    }

    fn hashes(store: &Store<TestGame>) -> Vec<&str> {
        store
            .snapshots()
            .iter()
            .map(|snapshot| snapshot.descriptor().content_hash.as_str())
            .collect()
    }

    #[test]
    fn makes_the_descriptor_from_the_game_and_the_save() {
        let descriptor = descriptor("hash", 14441111);
        assert_eq!(descriptor.id(), "test:hash");
        assert_eq!(
            Descriptor::new(descriptor.clone(), ()).derived.date,
            "1444-11-11"
        );
        assert_eq!(descriptor.date_sort, 14441111);
        let before_zero = Date::from_ymd(-17, 12, 31);
        let source = SnapshotSource {
            campaign_id: String::from("campaign"),
            content_hash: String::from("hash"),
            date: before_zero,
            game_version: String::from("1.0"),
        };
        let early = SnapshotDescriptor::new::<TestGame>(source);
        assert_eq!(
            (
                Descriptor::new(early.clone(), ()).derived.date.as_str(),
                early.date_sort
            ),
            ("-017-12-31", -168769)
        );
        assert_eq!(early.save_date(), Some(before_zero));
        for date in [
            Date::from_ymd(i16::MIN, 1, 1),
            Date::from_ymd(i16::MAX, 12, 31),
        ] {
            assert_eq!(date_from_sort(date_sort(date)), Some(date));
        }
        assert!(date_sort(before_zero) < date_sort(Date::from_ymd(-16, 1, 1)));
        // The game calendar has no leap days, and years fit in an i16.
        for key in [16000229, 14441131, 14441301, 400_000_101] {
            assert_eq!(date_from_sort(key), None);
        }
    }

    #[test]
    fn refuses_a_descriptor_whose_date_sort_is_not_a_date() {
        let mut descriptor = descriptor("a", 15000101);
        descriptor.date_sort = 15000132;
        let mut store = Store::new();
        assert_eq!(
            append(&mut store, descriptor, &[42], usize::MAX).unwrap_err(),
            AnalysisError::InvalidDescriptor
        );
    }

    #[test]
    fn the_binary_form_gives_the_same_snapshot() {
        let original = observation(descriptor("a", 14441111), &[42, 43]);
        let bytes = original.encode();
        let decoded = Observation::<TestGame>::decode(&bytes).unwrap();
        assert_eq!(decoded.descriptor, original.descriptor);
        assert_eq!(decoded.detail, original.detail);
        assert_eq!(decoded.payload().table.keys(), [42, 43]);
        assert_eq!(decoded.payload(), original.payload());

        let mut store = Store::new();
        store.append(decoded, usize::MAX).unwrap();
        assert_eq!(store.snapshots()[0].encode(), bytes);
    }

    #[test]
    fn refuses_other_games_and_damaged_bytes() {
        let bytes = observation(descriptor("a", 14441111), &[42]).encode();
        let mut other = descriptor("a", 14441111);
        other.game = String::from("other");
        let other = observation(other, &[42]).encode();
        assert_eq!(
            Observation::<TestGame>::decode(&other).unwrap_err(),
            AnalysisError::WrongGame { game: "test" }
        );
        assert_eq!(
            Observation::<TestGame>::decode(b"nope").unwrap_err(),
            AnalysisError::Decode(DecodeError::NotASnapshot)
        );
        for len in 0..bytes.len() {
            Observation::<TestGame>::decode(&bytes[..len]).unwrap_err();
        }
    }

    #[test]
    fn appends_in_either_order_and_keeps_one_copy_of_equal_layouts() {
        let mut store = Store::<TestGame>::new();
        append(
            &mut store,
            descriptor("later", 13600401),
            &[42, 43],
            usize::MAX,
        )
        .unwrap();
        assert_eq!(store.memory().buffer_bytes, IDS + VALUES);
        append(
            &mut store,
            descriptor("first", 13600101),
            &[42, 43],
            usize::MAX,
        )
        .unwrap();
        assert_eq!(hashes(&store), ["first", "later"]);
        assert_eq!(
            store.memory(),
            StoreMemory {
                buffer_bytes: IDS + VALUES * 2,
                allocated_bytes: IDS + VALUES * 2,
                allocated_column_bytes: VALUES * 2,
                allocated_key_bytes: IDS,
                snapshots: 2,
                layouts: 1,
                index_bytes: 0,
                wasm_bytes: 0,
            }
        );
    }

    #[test]
    fn does_not_count_a_duplicate() {
        let mut store = Store::<TestGame>::new();
        let first = || descriptor("first", 13600101);
        append(&mut store, first(), &[42, 43], usize::MAX).unwrap();
        let before = store.memory();
        let result = append(&mut store, first(), &[42, 43], 0).unwrap();
        assert!(result.duplicate);
        assert_eq!(result.descriptor.detail.layout, "[42, 43]");
        assert_eq!(store.memory(), before);
    }

    #[test]
    fn refuses_each_invalid_append_and_leaves_the_store_unchanged() {
        let mut store = Store::<TestGame>::new();
        append(
            &mut store,
            descriptor("first", 13600101),
            &[42, 43],
            usize::MAX,
        )
        .unwrap();
        let before = store.memory();
        // The limit has room for one more snapshot with a shared layout.
        let limit = before.buffer_bytes + VALUES;
        let next = || descriptor("x", 13600401);
        let refusals = [
            (
                observation(descriptor("alternate", 13600101), &[42, 43]),
                "already occupies",
            ),
            (
                observation(
                    SnapshotDescriptor {
                        game: String::from("other"),
                        ..next()
                    },
                    &[42, 43],
                ),
                "accepts test snapshots",
            ),
            (
                observation(
                    SnapshotDescriptor {
                        campaign_id: String::new(),
                        ..next()
                    },
                    &[42, 43],
                ),
                "Invalid snapshot descriptor",
            ),
            (
                observation(
                    SnapshotDescriptor {
                        campaign_id: String::from("second"),
                        ..next()
                    },
                    &[42, 43],
                ),
                "another campaign",
            ),
            // The layout name of the store with other IDs.
            (
                observation_in(next(), "[42, 43]", &[42, 44]),
                "Incompatible",
            ),
            // A new layout adds its IDs, so it does not fit.
            (
                observation(descriptor("x", 13600401), &[42, 44]),
                "Campaign analysis is full",
            ),
        ];
        for (row, message) in refusals {
            let error = store.append(row, limit).unwrap_err();
            assert!(error.to_string().contains(message), "{error}");
            assert_eq!(store.memory(), before);
        }
        Table::map_order(vec![42u32, 43], vec![1.0f64]).unwrap_err();
        // A shared layout adds only the values, so this fits.
        append(&mut store, next(), &[42, 43], limit).unwrap();
        assert_eq!(store.memory().buffer_bytes, IDS + VALUES * 2);
    }

    fn session() -> Session<TestGame> {
        let mut session = Session::new();
        for (hash, date, ids) in [
            ("b", 14100101, &[42][..]),
            ("c", 14200101, &[42, 43][..]),
            ("a", 14000101, &[42, 43][..]),
        ] {
            let bytes = observation(descriptor(hash, date), ids).encode();
            session.append(0, &bytes, usize::MAX, None).unwrap();
        }
        session
    }

    fn request(queries: Vec<TestQuery>, selection: Selection) -> QueryRequest<TestQuery> {
        QueryRequest {
            generation: 0,
            campaign_id: String::from("campaign"),
            selection,
            queries,
        }
    }

    fn answers(session: &Session<TestGame>, request: QueryRequest<TestQuery>) -> Vec<TestAnswer> {
        match session.query(request).outcome {
            QueryOutcome::Ok { answers } => answers,
            QueryOutcome::Stale => panic!("stale"),
        }
    }

    #[test]
    fn answers_each_query_with_its_own_answer_kind_and_gaps() {
        let session = session();
        let sum = |ids: Vec<u32>| match answers(
            &session,
            request(vec![TestQuery::Sum { ids }], Selection::All),
        )
        .as_slice()
        {
            [TestAnswer::Sum(values)] => values.clone(),
            other => panic!("{other:?}"),
        };
        // In date order: a, b, c.
        assert_eq!(sum(vec![42, 43]), [Some(850.0), None, Some(850.0)]);
        assert_eq!(sum(vec![]), [None, None, None]);
        // Sorted IDs need no index.
        assert_eq!(session.memory().index_bytes, 0);
    }

    #[test]
    fn finds_the_rows_of_unsorted_ids() {
        let mut store = Store::<TestGame>::new();
        append(
            &mut store,
            descriptor("a", 14000101),
            &[43, 7, 42],
            usize::MAX,
        )
        .unwrap();
        let table = &store.snapshots()[0].payload().table;
        assert_eq!(*table.value(table.row(&42).unwrap(), |x| x).unwrap(), 420.0);
        assert!(table.row(&1).is_none());
        assert!(store.memory().index_bytes > 0);
    }

    #[test]
    fn selects_one_campaign_in_date_order() {
        let session = session();
        let some = Selection::Ids {
            ids: vec![
                snapshot_id("test", "c"),
                snapshot_id("test", "a"),
                snapshot_id("test", "missing"),
            ],
        };
        // Each query of a batch reads the same snapshots, and its answer
        // has its place.
        let batch = vec![TestQuery::Count, TestQuery::Sum { ids: vec![42] }];
        let reply = session.query(request(batch.clone(), some));
        assert_eq!(reply.snapshot_ids, ["test:a", "test:c"]);
        let QueryOutcome::Ok { answers } = reply.outcome else {
            panic!("stale");
        };
        let [TestAnswer::Count(2), TestAnswer::Sum(sum)] = answers.as_slice() else {
            panic!("{answers:?}");
        };
        assert_eq!(sum, &[Some(420.0), Some(420.0)]);
        let other = QueryRequest {
            campaign_id: String::from("other"),
            ..request(batch, Selection::All)
        };
        assert!(session.query(other).snapshot_ids.is_empty());
    }

    #[test]
    fn a_new_generation_refuses_old_appends_and_old_queries() {
        let mut session = session();
        let late = observation(descriptor("late", 15000101), &[1]).encode();
        session.clear(1);
        assert_eq!(
            session.append(0, &late, usize::MAX, None).unwrap_err(),
            AnalysisError::Stale
        );
        assert!(matches!(
            session
                .query(request(vec![TestQuery::Count], Selection::All))
                .outcome,
            QueryOutcome::Stale
        ));
        session.open(4);
        assert_eq!(
            AnalysisError::Stale.name().as_str(),
            "AnalysisStaleGeneration"
        );
        assert!(
            !session
                .append(4, &late, usize::MAX, None)
                .unwrap()
                .duplicate
        );
    }

    #[test]
    fn a_removed_snapshot_frees_its_date_and_its_columns() {
        let mut session = session();
        let before = session.memory();
        let stale = snapshot_id("test", "b");
        let other = observation(descriptor("other", 14100101), &[42]).encode();
        let conflict = session.append(0, &other, usize::MAX, None).unwrap_err();
        assert!(matches!(conflict, AnalysisError::DateConflict { .. }));
        assert_eq!(conflict.name().as_str(), "AnalysisDateConflict");
        assert_eq!(
            session.remove(1, std::slice::from_ref(&stale)).unwrap_err(),
            AnalysisError::Stale
        );
        session.remove(0, std::slice::from_ref(&stale)).unwrap();
        session.snapshot(&stale).unwrap_err();
        assert!(session.memory().buffer_bytes < before.buffer_bytes);
        session.append(0, &other, usize::MAX, None).unwrap();
        assert_eq!(session.memory(), before);
    }

    #[test]
    fn a_replacing_append_swaps_the_snapshot_of_its_date_or_keeps_it() {
        let mut session = session();
        let held = snapshot_id("test", "b");
        let other = observation(descriptor("other", 14100101), &[42]).encode();
        // Only the named snapshot of the date gives way.
        let wrong = session
            .append(0, &other, usize::MAX, Some("test:x"))
            .unwrap_err();
        assert!(matches!(wrong, AnalysisError::DateConflict { .. }));
        // A failure keeps the snapshot it would replace.
        let before = session.memory();
        session.append(0, &other, 0, Some(&held)).unwrap_err();
        assert_eq!(session.memory(), before);
        session.snapshot(&held).unwrap();

        // The limit counts the release: the swap of alike snapshots fits a full store.
        session
            .append(0, &other, before.buffer_bytes, Some(&held))
            .unwrap();
        session.snapshot(&held).unwrap_err();
        session.snapshot(&snapshot_id("test", "other")).unwrap();
        assert_eq!(session.memory(), before);
    }

    #[test]
    fn clear_releases_everything() {
        let mut session = session();
        session.clear(1);
        assert_eq!(
            session.memory(),
            StoreMemory {
                buffer_bytes: 0,
                allocated_bytes: 0,
                allocated_column_bytes: 0,
                allocated_key_bytes: 0,
                snapshots: 0,
                layouts: 0,
                index_bytes: 0,
                wasm_bytes: 0,
            }
        );
        assert_eq!(session.store().campaign(), None);
        // Another save at the same date is accepted after a clear.
        let bytes = observation(descriptor("z", 14000101), &[7]).encode();
        session.append(1, &bytes, usize::MAX, None).unwrap();
    }
    #[test]
    fn append_does_not_repeat_construction_validation_or_build_lookups() {
        let original = observation(descriptor("a", 15000101), &[43, 42]);
        let bytes = original.encode();
        let decoded = Observation::<TestGame>::decode(&bytes).unwrap();
        let count = VALIDATIONS.with(std::cell::Cell::get);
        let mut store = Store::new();
        store.append(decoded, usize::MAX).unwrap();
        assert_eq!(VALIDATIONS.with(std::cell::Cell::get), count);
        assert_eq!(store.memory().index_bytes, 0);
        let mut next = Observation::<TestGame>::decode(&bytes).unwrap();
        next.descriptor = descriptor("b", 15000102);
        let count = VALIDATIONS.with(std::cell::Cell::get);
        let before = store.memory();
        store.append(next, 0).unwrap_err();
        assert_eq!(store.memory(), before);
        assert_eq!(VALIDATIONS.with(std::cell::Cell::get), count);
    }

    #[test]
    fn a_snapshot_of_an_unknown_version_is_refused_by_name() {
        let good = observation(descriptor("v", 15000101), &[42]).encode();
        Observation::<TestGame>::decode(&good).unwrap();
        // The format and payload version bytes follow the four magic bytes.
        for (at, format, version) in [(4, 9, 1), (5, 1, 9)] {
            let mut bytes = good.clone();
            bytes[at] = 9;
            let error = Observation::<TestGame>::decode(&bytes).unwrap_err();
            assert_eq!(
                error,
                AnalysisError::Decode(DecodeError::Version { format, version })
            );
            assert_eq!(error.name().as_str(), "AnalysisSnapshotVersion");
        }
    }
}
