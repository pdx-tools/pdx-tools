//! Typed keys and immutable, aligned table columns.
use crate::{ColumnError, Columns, DecodeError, Decoder, Encoder, RowColumns};
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::marker::PhantomData;
use std::rc::Rc;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeyError {
    TooManyRows,
    Duplicate,
    Unsorted,
    UnsortedPrefix,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TableError {
    Key(KeyError),
    Column(ColumnError),
    InTable {
        table: &'static str,
        source: Box<Self>,
    },
}

/// A column with checked access. Nullable columns return `Some(None)` for
/// an absent measurement and `None` for an offset outside the column.
pub trait Column {
    type Value<'a>
    where
        Self: 'a;
    fn get_value(&self, offset: usize) -> Option<Self::Value<'_>>;
}
impl<T> Column for Vec<T> {
    type Value<'a>
        = &'a T
    where
        T: 'a;
    fn get_value(&self, offset: usize) -> Option<&T> {
        self.get(offset)
    }
}

/// A prefix is part of the key schema. Its order must agree with key order,
/// and equal keys must have equal prefixes.
pub trait PrefixKey: Ord {
    type Prefix: Ord + ?Sized;
    fn prefix(&self) -> &Self::Prefix;
}

mod sealed {
    pub trait Sealed {
        /// The constructor rejects keys that do not strictly increase.
        const SORTED: bool;
    }
}
/// How a table orders its keys. The order is part of the table type, so a
/// table reaches a prefix query only if its constructor checked the order.
pub trait KeyOrder: sealed::Sealed {}
/// Keys strictly increase.
#[derive(Debug, Clone, Copy)]
pub struct Sorted;
/// Keys strictly increase, and their [`PrefixKey`] prefixes never decrease.
#[derive(Debug, Clone, Copy)]
pub struct Prefixed;
/// Keys keep the order of the map they came from.
#[derive(Debug, Clone, Copy)]
pub struct MapOrder;
impl sealed::Sealed for Sorted {
    const SORTED: bool = true;
}
impl sealed::Sealed for Prefixed {
    const SORTED: bool = true;
}
impl sealed::Sealed for MapOrder {
    const SORTED: bool = false;
}
impl KeyOrder for Sorted {}
impl KeyOrder for Prefixed {}
impl KeyOrder for MapOrder {}

/// A table with fixed-size keys. Use domain IDs or composite IDs for keys.
#[derive(Debug, Clone)]
pub struct Table<K, C, O = Sorted> {
    /// Tables with equal keys share them once a registry prepares them.
    keys: Rc<Vec<K>>,
    columns: C,
    order: PhantomData<O>,
}
impl<K: PartialEq, C: PartialEq, O> PartialEq for Table<K, C, O> {
    fn eq(&self, other: &Self) -> bool {
        self.keys == other.keys && self.columns == other.columns
    }
}
impl<K: Copy + Ord, C: RowColumns> Table<K, C, Sorted> {
    /// Construct an analytical table. Keys must be strictly increasing.
    pub fn sorted(keys: Vec<K>, columns: C) -> Result<Self, TableError> {
        Self::new(keys, columns)
    }
    /// The schema supplies the ordering policy; bytes cannot select it.
    pub fn decode_sorted_with(
        input: &mut Decoder<'_>,
        keys: impl FnOnce(&mut Decoder<'_>) -> Result<Vec<K>, DecodeError>,
    ) -> Result<Self, DecodeError> {
        Self::decode_with(input, keys, Self::sorted)
    }
}
impl<K: Copy + Ord, C: RowColumns> Table<K, C, MapOrder> {
    /// Preserve map order.
    pub fn map_order(keys: Vec<K>, columns: C) -> Result<Self, TableError> {
        Self::new(keys, columns)
    }
    pub fn decode_map_order_with(
        input: &mut Decoder<'_>,
        keys: impl FnOnce(&mut Decoder<'_>) -> Result<Vec<K>, DecodeError>,
    ) -> Result<Self, DecodeError> {
        Self::decode_with(input, keys, Self::map_order)
    }
}
impl<K: Copy + Ord + PrefixKey, C: RowColumns> Table<K, C, Prefixed> {
    /// Construct a sorted composite table and check the declared prefix order,
    /// which `prefix_range` needs.
    pub fn sorted_prefix(keys: Vec<K>, columns: C) -> Result<Self, TableError> {
        if keys.windows(2).any(|x| x[0].prefix() > x[1].prefix()) {
            return Err(TableError::Key(KeyError::UnsortedPrefix).in_table(C::table_name()));
        }
        Self::new(keys, columns)
    }
    pub fn decode_sorted_prefix_with(
        input: &mut Decoder<'_>,
        keys: impl FnOnce(&mut Decoder<'_>) -> Result<Vec<K>, DecodeError>,
    ) -> Result<Self, DecodeError> {
        Self::decode_with(input, keys, Self::sorted_prefix)
    }
}
impl<K: Copy + Ord, C: RowColumns, O: KeyOrder> Table<K, C, O> {
    fn new(keys: Vec<K>, columns: C) -> Result<Self, TableError> {
        Self::new_inner(keys, columns).map_err(|error| error.in_table(C::table_name()))
    }
    fn decode_with(
        input: &mut Decoder<'_>,
        keys: impl FnOnce(&mut Decoder<'_>) -> Result<Vec<K>, DecodeError>,
        build: impl FnOnce(Vec<K>, C) -> Result<Self, TableError>,
    ) -> Result<Self, DecodeError> {
        let keys = keys(input).map_err(|error| error.in_table(C::table_name()))?;
        let columns = C::decode(input).map_err(|error| error.in_table(C::table_name()))?;
        build(keys, columns).map_err(DecodeError::Table)
    }
    fn new_inner(keys: Vec<K>, columns: C) -> Result<Self, TableError> {
        u32::try_from(keys.len()).map_err(|_| TableError::Key(KeyError::TooManyRows))?;
        let sorted = keys.is_sorted();
        if O::SORTED && !sorted {
            return Err(TableError::Key(KeyError::Unsorted));
        }
        let duplicate = if sorted {
            keys.windows(2).any(|x| x[0] == x[1])
        } else {
            let mut refs: Vec<_> = keys.iter().collect();
            refs.sort_unstable();
            refs.windows(2).any(|x| x[0] == x[1])
        };
        if duplicate {
            return Err(TableError::Key(KeyError::Duplicate));
        }
        columns.check_rows(keys.len()).map_err(TableError::Column)?;
        Ok(Self {
            keys: Rc::new(keys),
            columns,
            order: PhantomData,
        })
    }
}
impl<K, C: Columns, O> Table<K, C, O> {
    /// Encode keys through a domain codec, then encode the aligned columns.
    pub fn encode_with(&self, out: &mut Encoder, keys: impl FnOnce(&[K], &mut Encoder)) {
        keys(self.keys(), out);
        self.columns.encode(out);
    }
}
impl<K, C, O> Table<K, C, O> {
    pub fn keys(&self) -> &[K] {
        &self.keys
    }
    pub fn columns(&self) -> &C {
        &self.columns
    }
    pub fn len(&self) -> usize {
        self.keys().len()
    }
    pub fn is_empty(&self) -> bool {
        self.keys().is_empty()
    }
}
impl<K: PrefixKey, C> Table<K, C, Prefixed> {
    /// The rows of one prefix. An absent prefix gives an empty interval.
    pub fn prefix_range(&self, prefix: &K::Prefix) -> RowRange<'_, K, C> {
        let start = self.keys().partition_point(|k| k.prefix() < prefix);
        let end = self.keys().partition_point(|k| k.prefix() <= prefix);
        RowRange {
            keys: &self.keys()[start..end],
            columns: &self.columns,
            start,
        }
    }
}
/// A borrowed interval of table rows.
#[derive(Debug)]
pub struct RowRange<'a, K, C> {
    keys: &'a [K],
    columns: &'a C,
    start: usize,
}
impl<'a, K, C> RowRange<'a, K, C> {
    pub fn len(&self) -> usize {
        self.keys.len()
    }
    pub fn is_empty(&self) -> bool {
        self.keys.is_empty()
    }
    pub fn keys(&self) -> &'a [K] {
        self.keys
    }
    pub fn values<'b, A: Column + 'b>(
        &'b self,
        column: impl FnOnce(&C) -> &A,
    ) -> impl ExactSizeIterator<Item = A::Value<'b>>
    where
        'a: 'b,
    {
        let column = column(self.columns);
        (self.start..self.start + self.len())
            .map(move |i| column.get_value(i).expect("validated aligned column"))
    }
}
/// A typed registry. Fingerprint collisions use exact ordered-key comparison.
/// Declare one registry for each table schema. Keys must implement `Copy`.
#[derive(Debug)]
pub struct IndexRegistry<K> {
    buckets: HashMap<u64, Vec<Rc<Vec<K>>>>,
    layouts: HashMap<String, Rc<Vec<K>>>,
}
impl<K> Default for IndexRegistry<K> {
    fn default() -> Self {
        Self {
            buckets: HashMap::new(),
            layouts: HashMap::new(),
        }
    }
}
#[derive(Debug)]
pub struct PreparedIndex<K> {
    hash: u64,
    keys: Rc<Vec<K>>,
    new: bool,
    layout: Option<String>,
    bytes: usize,
}
impl<K> PreparedIndex<K> {
    pub fn added_bytes(&self) -> usize {
        self.bytes
    }
}
#[derive(Debug, Default, Clone, Copy)]
pub struct RegistryMemory {
    pub data_bytes: usize,
    /// Diagnostic key capacity. The admission limit excludes this count.
    pub allocated_bytes: usize,
    /// An estimate of lookup storage. The admission limit excludes this count.
    pub lookup_bytes: usize,
    pub indexes: usize,
}
impl std::ops::Add for RegistryMemory {
    type Output = Self;
    fn add(self, rhs: Self) -> Self {
        Self {
            data_bytes: self.data_bytes + rhs.data_bytes,
            allocated_bytes: self.allocated_bytes + rhs.allocated_bytes,
            lookup_bytes: self.lookup_bytes + rhs.lookup_bytes,
            indexes: self.indexes + rhs.indexes,
        }
    }
}
impl<K: Copy + Eq + Hash> IndexRegistry<K> {
    /// Prepare sharing without changing the registry.
    pub fn prepare<C, O>(
        &self,
        table: &mut Table<K, C, O>,
        layout: Option<&str>,
    ) -> Result<PreparedIndex<K>, crate::AnalysisError> {
        if let Some(keys) = layout.and_then(|name| self.layouts.get(name)) {
            if *keys != table.keys {
                return Err(crate::AnalysisError::IncompatibleLayout);
            }
            table.keys = Rc::clone(keys);
            return Ok(PreparedIndex {
                hash: 0,
                keys: Rc::clone(&table.keys),
                new: false,
                layout: None,
                bytes: 0,
            });
        }
        let mut hash = std::hash::DefaultHasher::new();
        table.keys().hash(&mut hash);
        self.prepare_hash(table, layout, hash.finish())
    }
    fn prepare_hash<C, O>(
        &self,
        table: &mut Table<K, C, O>,
        layout: Option<&str>,
        hash: u64,
    ) -> Result<PreparedIndex<K>, crate::AnalysisError> {
        if layout
            .and_then(|key| self.layouts.get(key))
            .is_some_and(|keys| *keys != table.keys)
        {
            return Err(crate::AnalysisError::IncompatibleLayout);
        }
        let existing = self
            .buckets
            .get(&hash)
            .and_then(|bucket| bucket.iter().find(|keys| **keys == table.keys));
        if let Some(keys) = existing {
            table.keys = Rc::clone(keys);
        }
        let bytes = if existing.is_none() {
            std::mem::size_of_val(table.keys())
        } else {
            0
        };
        Ok(PreparedIndex {
            hash,
            keys: Rc::clone(&table.keys),
            new: existing.is_none(),
            layout: layout.map(str::to_owned),
            bytes,
        })
    }
}
impl<K> IndexRegistry<K> {
    /// Commit a plan from the same exclusive append operation.
    pub fn commit(&mut self, plan: PreparedIndex<K>) {
        if plan.new {
            self.buckets
                .entry(plan.hash)
                .or_default()
                .push(Rc::clone(&plan.keys));
        }
        if let Some(layout) = plan.layout {
            self.layouts.insert(layout, plan.keys);
        }
    }
    pub fn memory(&self) -> RegistryMemory {
        let mut result = RegistryMemory::default();
        for keys in self.buckets.values().flatten() {
            result.indexes += 1;
            result.data_bytes += std::mem::size_of_val(keys.as_slice());
            result.allocated_bytes += keys.capacity() * size_of::<K>();
        }
        result
    }
}

impl std::fmt::Display for KeyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::TooManyRows => "Table row count exceeds u32",
            Self::Duplicate => "Table has duplicate keys",
            Self::Unsorted => "Analytical table keys are not sorted",
            Self::UnsortedPrefix => "Table prefixes are not sorted",
        })
    }
}
impl std::error::Error for KeyError {}
impl std::fmt::Display for TableError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Key(error) => error.fmt(f),
            Self::Column(error) => error.fmt(f),
            Self::InTable { table, source } => write!(f, "Table {table}: {source}"),
        }
    }
}
impl TableError {
    pub fn in_table(self, table: &'static str) -> Self {
        Self::InTable {
            table,
            source: Box::new(self),
        }
    }
}
impl std::error::Error for TableError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Key(error) => Some(error),
            Self::Column(error) => Some(error),
            Self::InTable { source, .. } => Some(source.as_ref()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn construction_and_encoding_do_not_require_hash() {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
        struct Ordered(u32);
        let table = Table::sorted(vec![Ordered(1)], vec![7u8]).unwrap();
        let mut out = Encoder::new();
        table.encode_with(&mut out, |keys, out| out.column(&[keys[0].0]));
        let bytes = out.finish();
        let decoded =
            Table::<Ordered, Vec<u8>>::decode_sorted_with(&mut Decoder::new(&bytes), |input| {
                Ok(input.column::<u32>()?.into_iter().map(Ordered).collect())
            })
            .unwrap();
        assert_eq!(table, decoded);

        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
        struct Key(u32);
        let mut registry = IndexRegistry::<Key>::default();
        let mut table = Table::sorted(vec![Key(1)], vec![7u8]).unwrap();
        let plan = registry.prepare(&mut table, None).unwrap();
        registry.commit(plan);
        assert_eq!(registry.memory().data_bytes, size_of::<Key>());
        struct Unconstrained;
        assert_eq!(
            IndexRegistry::<Unconstrained>::default().memory().indexes,
            0
        );
    }

    #[test]
    fn composite_key_data_is_counted_once_and_capacity_is_separate() {
        type Key = (u32, u32);
        let mut keys = Vec::with_capacity(4);
        keys.push((1u32, 2u32));
        let key_capacity = keys.capacity();
        let mut first = Table::sorted(keys, vec![1u8]).unwrap();
        let mut registry = IndexRegistry::<Key>::default();
        let plan = registry.prepare(&mut first, None).unwrap();
        assert_eq!(plan.added_bytes(), size_of::<Key>());
        assert_eq!(registry.memory().data_bytes, 0);
        drop(plan);
        assert_eq!(registry.memory().indexes, 0);
        let plan = registry.prepare(&mut first, None).unwrap();
        registry.commit(plan);
        assert_eq!(registry.memory().data_bytes, size_of::<Key>());
        assert_eq!(
            registry.memory().allocated_bytes,
            key_capacity * size_of::<Key>()
        );
        let mut equal = Table::sorted(vec![(1u32, 2u32)], vec![2u8]).unwrap();
        let plan = registry.prepare(&mut equal, None).unwrap();
        assert_eq!(plan.added_bytes(), 0);
        registry.commit(plan);
        assert!(Rc::ptr_eq(&first.keys, &equal.keys));
        assert_eq!(
            registry.memory().allocated_bytes,
            key_capacity * size_of::<Key>()
        );
    }

    #[test]
    fn analytical_keys_are_strict_and_map_keys_are_distinct() {
        for keys in [vec![2u32, 1], vec![1, 1]] {
            Table::sorted(keys, vec![1u8, 2]).unwrap_err();
        }
        Table::map_order(vec![1u32, 1], vec![1u8, 2]).unwrap_err();
        Table::sorted(vec![1u32], vec![1u8, 2]).unwrap_err();
    }

    #[test]
    fn prefix_order_is_checked_separately_from_key_order() {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
        struct Key {
            order: u8,
            prefix: u8,
        }
        impl PrefixKey for Key {
            type Prefix = u8;
            fn prefix(&self) -> &u8 {
                &self.prefix
            }
        }
        assert_eq!(
            Table::sorted_prefix(
                vec![
                    Key {
                        order: 0,
                        prefix: 2
                    },
                    Key {
                        order: 1,
                        prefix: 1
                    }
                ],
                vec![1u8, 2]
            )
            .unwrap_err(),
            TableError::Key(KeyError::UnsortedPrefix).in_table(std::any::type_name::<Vec<u8>>())
        );
    }

    #[test]
    fn equal_keys_share_across_geographic_layout_names() {
        let mut registry = IndexRegistry::<u32>::default();
        let mut a = Table::map_order(vec![2u32, 1], vec![20u8, 10]).unwrap();
        let plan = registry.prepare(&mut a, Some("first-map")).unwrap();
        registry.commit(plan);
        let mut b = Table::map_order(vec![2u32, 1], vec![30u8, 40]).unwrap();
        let plan = registry.prepare(&mut b, Some("second-map")).unwrap();
        assert_eq!(plan.added_bytes(), 0);
        registry.commit(plan);
        assert!(Rc::ptr_eq(&a.keys, &b.keys));
        assert_eq!(registry.memory().indexes, 1);
        let mut changed = Table::map_order(vec![1u32, 2], vec![40u8, 30]).unwrap();
        assert_eq!(
            registry
                .prepare(&mut changed, Some("first-map"))
                .unwrap_err(),
            crate::AnalysisError::IncompatibleLayout
        );
    }

    #[test]
    fn tables_of_different_orders_share_equal_keys() {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
        struct Key(u8, u8);
        impl PrefixKey for Key {
            type Prefix = u8;
            fn prefix(&self) -> &u8 {
                &self.0
            }
        }
        let keys = vec![Key(1, 1), Key(1, 2), Key(2, 1)];
        let mut registry = IndexRegistry::<Key>::default();
        let mut sorted = Table::sorted(keys.clone(), vec![10u8, 20, 30]).unwrap();
        let plan = registry.prepare(&mut sorted, Some("layout")).unwrap();
        registry.commit(plan);
        // A known layout name, then a fresh one that finds the keys by hash.
        for layout in ["layout", "other"] {
            let mut prefixed = Table::sorted_prefix(keys.clone(), vec![11u8, 21, 31]).unwrap();
            let plan = registry.prepare(&mut prefixed, Some(layout)).unwrap();
            registry.commit(plan);
            assert!(Rc::ptr_eq(&sorted.keys, &prefixed.keys));
            let rows = prefixed.prefix_range(&2);
            assert_eq!(rows.values(|v| v).copied().collect::<Vec<_>>(), [31]);
        }
    }

    #[test]
    fn collisions_require_equal_ordered_keys() {
        let mut registry = IndexRegistry::<u32>::default();
        let mut a = Table::sorted(vec![1u32, 2], vec![10u8, 20]).unwrap();
        let mut b = Table::sorted(vec![1u32, 3], vec![10u8, 30]).unwrap();
        let mut equal = Table::sorted(vec![1u32, 2], vec![11u8, 21]).unwrap();
        let plan = registry.prepare_hash(&mut a, None, 7).unwrap();
        registry.commit(plan);
        let plan = registry.prepare_hash(&mut b, None, 7).unwrap();
        registry.commit(plan);
        let plan = registry.prepare_hash(&mut equal, None, 7).unwrap();
        registry.commit(plan);
        assert!(!Rc::ptr_eq(&a.keys, &b.keys));
        assert!(Rc::ptr_eq(&a.keys, &equal.keys));
        assert_eq!(registry.memory().indexes, 2);
    }
}
