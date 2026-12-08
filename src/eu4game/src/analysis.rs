//! Compact province and country observations of one save for campaign
//! analysis.

use crate::shared::playthrough_id;
use campaign_analysis::{
    AnalysisError, BoundSelectionRows, Columns, DecodeError, Decoder, Encoder, Game, History,
    IndexRegistry, NullableColumn, Observation, PayloadError, ReferenceError, RowSelect, Series,
    SnapshotDescriptor, SnapshotSource, Table, View,
};
use eu4save::{CountryTag, ProvinceId, models::Province, query::Query};
use std::collections::BTreeSet;
use std::hash::{Hash, Hasher};

/// The development of a province, as the province list of the viewer shows it.
pub fn province_development(province: &Province) -> f32 {
    province.base_tax + province.base_production + province.base_manpower
}

/// A row of the country table of the same snapshot, or no country.
#[derive(Debug, Clone, Copy, PartialEq, Eq, bytemuck::Pod, bytemuck::Zeroable)]
#[repr(transparent)]
pub struct CountryRow(u16);
impl CountryRow {
    pub const NONE: Self = Self(u16::MAX);
    /// `None` when the offset does not fit beside the reserved value.
    pub fn new(offset: usize) -> Option<Self> {
        u16::try_from(offset)
            .ok()
            .filter(|row| *row != u16::MAX)
            .map(Self)
    }
    pub fn get(self) -> Option<usize> {
        (self != Self::NONE).then_some(usize::from(self.0))
    }
}

/// The province columns of a snapshot. Each column has one row for each
/// province, in province ID order. The table keeps the province IDs.
#[derive(Debug, Clone, PartialEq)]
pub struct ProvinceColumns {
    pub development: Vec<f32>,
    pub owner: Vec<CountryRow>,
}
campaign_analysis::columns!(rows ProvinceColumns, "provinces" { development, owner });

/// The country columns of a snapshot, one row for each country that is
/// alive or owns a province. Country development comes from the province
/// columns. A value is absent when the save has no record of the country.
#[derive(Debug, Clone, PartialEq)]
pub struct CountryColumns {
    /// In thousands of men, as Country Details shows it.
    pub max_manpower: NullableColumn<f32>,
}
campaign_analysis::columns!(rows CountryColumns, "countries" { max_manpower });

#[derive(Debug, Clone, PartialEq)]
pub struct Eu4Payload {
    pub provinces: Table<ProvinceId, ProvinceColumns>,
    pub countries: Table<CountryTag, CountryColumns>,
}
impl Columns for Eu4Payload {
    fn encode(&self, out: &mut Encoder) {
        self.provinces
            .encode_with(out, |keys, out| out.serde(&keys));
        self.countries
            .encode_with(out, |keys, out| encode_tags(keys.iter(), out));
    }
    fn decode(input: &mut Decoder<'_>) -> Result<Self, DecodeError> {
        let provinces = Table::decode_sorted_with(input, |input| {
            let raw: Vec<i32> = input.serde()?;
            raw.into_iter()
                .map(|id| checked_province(id).map_err(DecodeError::Header))
                .collect()
        })?;
        let countries = Table::decode_sorted_with(input, decode_tags)?;
        Ok(Self {
            provinces,
            countries,
        })
    }
    fn heap_bytes(&self) -> usize {
        self.provinces.columns().heap_bytes() + self.countries.columns().heap_bytes()
    }
    fn allocated_bytes(&self) -> usize {
        self.provinces.columns().allocated_bytes() + self.countries.columns().allocated_bytes()
    }
}
fn encode_tags<'a>(tags: impl Iterator<Item = &'a CountryTag>, out: &mut Encoder) {
    let bytes: Vec<[u8; 3]> = tags
        .map(|tag| {
            let mut bytes = [0; 3];
            bytes.copy_from_slice(tag.as_bytes());
            bytes
        })
        .collect();
    out.column(&bytes);
}
fn decode_tags(input: &mut Decoder<'_>) -> Result<Vec<CountryTag>, DecodeError> {
    input
        .column::<[u8; 3]>()?
        .into_iter()
        .map(|tag| {
            CountryTag::create(tag).map_err(|_| DecodeError::Header(String::from("Invalid tag")))
        })
        .collect()
}
fn checked_province(id: i32) -> Result<ProvinceId, String> {
    if id < 0 {
        Err(String::from(
            "Province IDs must be nonnegative i32 integers",
        ))
    } else {
        Ok(ProvinceId::new(id))
    }
}
fn deserialize_provinces<'de, D: serde::Deserializer<'de>>(
    input: D,
) -> Result<Vec<ProvinceId>, D::Error> {
    use serde::Deserialize;
    Vec::<i32>::deserialize(input)?
        .into_iter()
        .map(|id| checked_province(id).map_err(serde::de::Error::custom))
        .collect()
}

impl Eu4Payload {
    /// The row of a country in the country table.
    pub fn country_offset(&self, tag: &CountryTag) -> Option<usize> {
        self.countries.keys().binary_search(tag).ok()
    }

    /// The development of all owned provinces, as the province list of the
    /// viewer counts it.
    pub fn owned_development(&self) -> f64 {
        let provinces = self.provinces.columns();
        provinces
            .development
            .iter()
            .zip(&provinces.owner)
            .filter(|(_, owner)| owner.get().is_some())
            .map(|(development, _)| f64::from(*development))
            .sum()
    }

    /// The development of the provinces that each country row owns. The
    /// payload must be validated, as every stored snapshot is.
    pub fn province_development_by_country(&self) -> Vec<f64> {
        let provinces = self.provinces.columns();
        let mut totals = vec![0.0; self.countries.len()];
        for (development, owner) in provinces.development.iter().zip(&provinces.owner) {
            if let Some(row) = owner.get() {
                totals[row] += f64::from(*development);
            }
        }
        totals
    }
}

/// The EU4 descriptor fields. EU4 has none yet.
#[allow(
    clippy::empty_structs_with_brackets,
    reason = "TypeScript reads a struct with fields as an object; a unit struct is null"
)]
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct Eu4Detail {}

/// Extract the observations from a full parse. The campaign identity comes
/// from the parsed game state, not from the metadata.
pub fn extract(
    query: &Query,
    content_hash: String,
) -> Result<Observation<Eu4Analysis>, AnalysisError> {
    let save = query.save();
    let mut provinces: Vec<_> = save.game.provinces.iter().collect();
    provinces.sort_unstable_by_key(|(id, _)| **id);

    // The countries that are alive or own a province, in tag order.
    let tags: Vec<CountryTag> = provinces
        .iter()
        .filter_map(|(_, province)| province.owner)
        .chain(
            save.game
                .countries
                .iter()
                .filter(|(_, country)| country.num_of_cities > 0)
                .map(|(tag, _)| *tag),
        )
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let countries = CountryColumns {
        max_manpower: tags
            .iter()
            .map(|tag| query.country(tag).map(|country| country.max_manpower))
            .collect(),
    };

    let mut fingerprint = std::hash::DefaultHasher::new();
    let mut ids = Vec::with_capacity(provinces.len());
    let mut development = Vec::with_capacity(provinces.len());
    let mut owner = Vec::with_capacity(provinces.len());
    for (id, province) in provinces {
        id.hash(&mut fingerprint);
        ids.push(*id);
        development.push(province_development(province));
        owner.push(match province.owner {
            Some(tag) => {
                let offset = tags.binary_search(&tag).expect("a collected owner");
                CountryRow::new(offset).ok_or(AnalysisError::Payload(
                    PayloadError::DictionarySize { table: "countries" },
                ))?
            }
            None => CountryRow::NONE,
        });
    }

    let date = save.meta.date;
    let version = &save.meta.savegame_version;
    let descriptor = SnapshotDescriptor::new::<Eu4Analysis>(
        SnapshotSource {
            campaign_id: playthrough_id(query),
            content_hash,
            date,
            game_version: format!(
                "{}.{}.{}.{}",
                version.first, version.second, version.third, version.fourth
            ),
        },
        format!("{:016x}", fingerprint.finish()),
    );
    Observation::new(
        descriptor,
        Eu4Detail {},
        Eu4Payload {
            provinces: Table::sorted(ids, ProvinceColumns { development, owner })?,
            countries: Table::sorted(tags, countries)?,
        },
    )
}

campaign_analysis::registries! {
    /// The keys that the EU4 snapshots of a store share.
    pub struct Eu4Shared => Eu4Prepared {
        provinces: IndexRegistry<ProvinceId>,
        countries: IndexRegistry<CountryTag>,
    }
}

#[derive(Debug)]
pub struct Eu4Analysis;

impl Game for Eu4Analysis {
    const GAME: &'static str = "eu4";
    const ARTIFACTS: &'static [&'static str] = &["observations"];
    type Detail = Eu4Detail;
    type Payload = Eu4Payload;
    type Shared = Eu4Shared;
    type Query = Eu4Query;

    fn validate(payload: &Eu4Payload) -> Result<(), PayloadError> {
        let provinces = payload.provinces.columns();
        let countries = payload.countries.columns();
        if provinces.development.iter().any(|x| !x.is_finite())
            || countries
                .max_manpower
                .iter()
                .flatten()
                .any(|x| !x.is_finite())
        {
            return Err(PayloadError::NonFinite);
        }
        if payload.countries.len() > usize::from(u16::MAX) {
            return Err(PayloadError::DictionarySize { table: "countries" });
        }
        if let Some(owner) = provinces.owner.iter().find(|owner| {
            owner
                .get()
                .is_some_and(|row| row >= payload.countries.len())
        }) {
            return Err(PayloadError::Reference(ReferenceError::Row {
                column: "owner",
                row: u32::from(owner.0),
                rows: payload.countries.len(),
            })
            .in_table("provinces"));
        }
        Ok(())
    }
    fn prepare(
        payload: &mut Eu4Payload,
        layout: &str,
        shared: &Eu4Shared,
    ) -> Result<Eu4Prepared, AnalysisError> {
        Ok(Eu4Prepared {
            provinces: shared
                .provinces
                .prepare(&mut payload.provinces, Some(layout))?,
            countries: shared.countries.prepare(&mut payload.countries, None)?,
        })
    }
}

/// A country value on each date.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum CountryMetric {
    /// The development of the provinces that the country owns, as the
    /// Province list totals it. Country Details shows the game's figure,
    /// which also counts the native development of a tribal country.
    ProvinceDevelopment,
    /// In thousands of men, as Country Details shows it.
    MaxManpower,
}

campaign_analysis::queries! {
    /// The EU4 history queries.
    pub enum Eu4Query for Eu4Analysis => Eu4Answer {
        /// The development of all owned provinces on each date.
        WorldDevelopment => History = world_development,
        /// The development of a fixed set of provinces on each date. If a
        /// snapshot does not have one of the provinces, its total is a gap.
        ProvinceDevelopment { #[serde(deserialize_with = "deserialize_provinces")] province_ids: Vec<ProvinceId> } => History = fixed_province_development,
        /// One series for each country. A country that does not exist on a
        /// date has a gap there.
        CountrySeries { tags: Vec<CountryTag>, metric: CountryMetric } => Vec<Series<CountryTag>> = country_series,
    }
}

pub fn world_development(view: &View<'_, Eu4Analysis>) -> History {
    view.series(|snapshot| Some(snapshot.payload().owned_development()))
}

pub fn fixed_province_development(
    view: &View<'_, Eu4Analysis>,
    province_ids: Vec<ProvinceId>,
) -> History {
    let mut selection = RowSelect::new(&province_ids);
    view.series(|snapshot| {
        let table = &snapshot.payload().provinces;
        match selection.resolve_bound(table) {
            BoundSelectionRows::Rows(rows) => {
                Some(rows.values(|c| &c.development).map(|x| f64::from(*x)).sum())
            }
            BoundSelectionRows::EmptySelection | BoundSelectionRows::MissingKey => None,
        }
    })
}

pub fn country_series(
    view: &View<'_, Eu4Analysis>,
    tags: Vec<CountryTag>,
    metric: CountryMetric,
) -> Vec<Series<CountryTag>> {
    let mut series: Vec<_> = tags
        .into_iter()
        .map(|key| Series {
            key,
            values: Vec::with_capacity(view.snapshots().len()),
        })
        .collect();
    for snapshot in view.snapshots() {
        let payload = snapshot.payload();
        let columns = payload.countries.columns();
        let development = (metric == CountryMetric::ProvinceDevelopment)
            .then(|| payload.province_development_by_country());
        for country in &mut series {
            let value = payload
                .country_offset(&country.key)
                .and_then(|row| match metric {
                    CountryMetric::ProvinceDevelopment => development.as_ref().map(|x| x[row]),
                    CountryMetric::MaxManpower => {
                        columns.max_manpower.get(row).flatten().map(f64::from)
                    }
                });
            country.values.push(value);
        }
    }
    series
}

#[cfg(test)]
mod tests {
    use super::*;
    use campaign_analysis::{Query, Selection, Session, Store};

    /// A province: its ID, development and owner.
    type Spec = (i32, f32, Option<&'static str>);

    fn tag(tag: &str) -> CountryTag {
        tag.parse().unwrap()
    }

    /// Countries get their max manpower from the order of their tags. An
    /// alive country may own no province.
    fn payload(provinces: &[Spec], alive: &[&str]) -> Eu4Payload {
        let tags: Vec<_> = provinces
            .iter()
            .filter_map(|p| p.2)
            .chain(alive.iter().copied())
            .map(tag)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
        let count = tags.len();
        Eu4Payload {
            provinces: Table::sorted(
                provinces.iter().map(|p| ProvinceId::new(p.0)).collect(),
                ProvinceColumns {
                    development: provinces.iter().map(|p| p.1).collect(),
                    owner: provinces
                        .iter()
                        .map(|p| match p.2 {
                            Some(owner) => {
                                CountryRow::new(tags.binary_search(&tag(owner)).unwrap()).unwrap()
                            }
                            None => CountryRow::NONE,
                        })
                        .collect(),
                },
            )
            .unwrap(),
            countries: Table::sorted(
                tags,
                CountryColumns {
                    max_manpower: (1..=count).map(|i| Some(10.0 * i as f32)).collect(),
                },
            )
            .unwrap(),
        }
    }

    fn descriptor(hash: &str, date: (i16, u8, u8), layout: String) -> SnapshotDescriptor {
        SnapshotDescriptor::new::<Eu4Analysis>(
            SnapshotSource {
                campaign_id: String::from("campaign"),
                content_hash: String::from(hash),
                date: eu4save::Eu4Date::from_ymd(date.0, date.1, date.2),
                game_version: String::from("1.37.5.0"),
            },
            layout,
        )
    }

    fn observation(
        hash: &str,
        date: (i16, u8, u8),
        provinces: &[Spec],
    ) -> Observation<Eu4Analysis> {
        observation_with(hash, date, provinces, &[])
    }

    fn observation_with(
        hash: &str,
        date: (i16, u8, u8),
        provinces: &[Spec],
        alive: &[&str],
    ) -> Observation<Eu4Analysis> {
        let ids: Vec<_> = provinces.iter().map(|p| p.0).collect();
        Observation::new(
            descriptor(hash, date, format!("{ids:?}")),
            Eu4Detail {},
            payload(provinces, alive),
        )
        .unwrap()
    }

    fn saves() -> [Observation<Eu4Analysis>; 3] {
        [
            observation(
                "b",
                (1500, 1, 1),
                &[
                    (1, 12.0, Some("ENG")),
                    (2, 20.0, None),
                    (3, 31.0, Some("FRA")),
                ],
            ),
            observation(
                "a",
                (1444, 11, 11),
                &[
                    (1, 10.0, Some("ENG")),
                    (2, 20.0, Some("ENG")),
                    (3, 30.0, Some("ENG")),
                ],
            ),
            observation_with(
                "c",
                (1600, 1, 1),
                &[(1, 15.0, Some("FRA")), (2, 25.0, Some("FRA"))],
                &["SWE"],
            ),
        ]
    }

    fn store() -> Store<Eu4Analysis> {
        let mut store = Store::new();
        for observation in saves() {
            store.append(observation, usize::MAX).unwrap();
        }
        store
    }

    fn answer(store: &Store<Eu4Analysis>, query: Eu4Query) -> Eu4Answer {
        query.answer(&View::select(store, "campaign", &Selection::All))
    }

    fn values(store: &Store<Eu4Analysis>, query: Eu4Query) -> Vec<Option<f64>> {
        match answer(store, query) {
            Eu4Answer::WorldDevelopment(history) | Eu4Answer::ProvinceDevelopment(history) => {
                history.rows.into_iter().map(|row| row.value).collect()
            }
            other => panic!("{other:?}"),
        }
    }

    fn series<K>(series: Vec<Series<K>>) -> Vec<(K, Vec<Option<f64>>)> {
        series.into_iter().map(|s| (s.key, s.values)).collect()
    }

    #[test]
    fn sums_the_owned_provinces_in_date_order() {
        assert_eq!(
            values(&store(), Eu4Query::WorldDevelopment),
            [Some(60.0), Some(43.0), Some(40.0)]
        );
    }

    #[test]
    fn sums_a_fixed_set_of_provinces_and_a_missing_province_is_a_gap() {
        let store = store();
        let fixed = |province_ids: &[i32]| {
            values(
                &store,
                Eu4Query::ProvinceDevelopment {
                    province_ids: province_ids.iter().copied().map(ProvinceId::from).collect(),
                },
            )
        };
        assert_eq!(fixed(&[1, 3]), [Some(40.0), Some(43.0), None]);
        assert_eq!(fixed(&[2]), [Some(20.0), Some(20.0), Some(25.0)]);
        assert_eq!(fixed(&[]), [None, None, None]);
    }

    #[test]
    fn a_country_series_reads_stored_values_and_derives_development() {
        let store = store();
        let run = |metric| {
            let query = Eu4Query::CountrySeries {
                tags: vec![tag("FRA"), tag("ENG"), tag("SWE")],
                metric,
            };
            match answer(&store, query) {
                Eu4Answer::CountrySeries(answer) => series(answer),
                other => panic!("{other:?}"),
            }
        };
        assert_eq!(
            run(CountryMetric::ProvinceDevelopment),
            [
                (tag("FRA"), vec![None, Some(31.0), Some(40.0)]),
                (tag("ENG"), vec![Some(60.0), Some(12.0), None]),
                (tag("SWE"), vec![None, None, Some(0.0)]),
            ]
        );
        assert_eq!(
            run(CountryMetric::MaxManpower),
            [
                (tag("FRA"), vec![None, Some(20.0), Some(10.0)]),
                (tag("ENG"), vec![Some(10.0), Some(10.0), None]),
                (tag("SWE"), vec![None, None, Some(20.0)]),
            ]
        );
        let query: Eu4Query = serde_json::from_value(serde_json::json!({
            "kind": "countrySeries", "tags": ["ENG"], "metric": "maxManpower",
        }))
        .unwrap();
        assert!(matches!(
            query,
            Eu4Query::CountrySeries {
                metric: CountryMetric::MaxManpower,
                ..
            }
        ));
        serde_json::from_value::<Eu4Query>(serde_json::json!({
            "kind": "countrySeries", "tags": ["ENGLAND"], "metric": "maxManpower",
        }))
        .unwrap_err();
    }

    #[test]
    fn shares_keys_and_a_failed_append_changes_nothing() {
        let mut store = store();
        let memory = store.memory();
        // Equal province and country keys share.
        assert_eq!(memory.layouts, 2 + 3);

        let next = || {
            observation(
                "d",
                (1700, 1, 1),
                &[(1, 1.0, Some("TUR")), (2, 1.0, Some("TUR"))],
            )
        };
        let error = store.append(next(), memory.buffer_bytes).unwrap_err();
        assert_eq!(error, AnalysisError::MemoryFull);
        assert_eq!(store.memory(), memory);
        store.append(next(), usize::MAX).unwrap();

        // A stored snapshot gives back the bytes of the parser.
        let originals: Vec<_> = saves().into_iter().chain([next()]).collect();
        for stored in store.snapshots() {
            let original = originals
                .iter()
                .find(|x| x.descriptor.id == stored.descriptor().id)
                .unwrap();
            assert_eq!(stored.encode(), original.encode());
        }
    }

    #[test]
    fn a_country_without_a_record_has_gaps() {
        let mut payload = payload(&[(1, 5.0, Some("ENG"))], &[]);
        payload.countries = Table::sorted(
            vec![tag("ENG")],
            CountryColumns {
                max_manpower: [None].into_iter().collect(),
            },
        )
        .unwrap();
        let layout = String::from("[1]");
        let saved = |payload| {
            Observation::new(
                descriptor("a", (1444, 11, 11), layout.clone()),
                Eu4Detail {},
                payload,
            )
        };
        let mut store = Store::new();
        store
            .append(saved(payload.clone()).unwrap(), usize::MAX)
            .unwrap();
        let run = |metric| match answer(
            &store,
            Eu4Query::CountrySeries {
                tags: vec![tag("ENG")],
                metric,
            },
        ) {
            Eu4Answer::CountrySeries(answer) => series(answer),
            other => panic!("{other:?}"),
        };
        assert_eq!(run(CountryMetric::MaxManpower), [(tag("ENG"), vec![None])]);
        assert_eq!(
            run(CountryMetric::ProvinceDevelopment),
            [(tag("ENG"), vec![Some(5.0)])]
        );
    }

    fn splice(payload: &Eu4Payload) -> Vec<u8> {
        let original = &saves()[0];
        let mut baseline = Encoder::new();
        original.payload().encode(&mut baseline);
        let mut bytes = original.encode();
        bytes.truncate(bytes.len() - baseline.finish().len());
        let mut out = Encoder::new();
        payload.encode(&mut out);
        bytes.extend(out.finish());
        bytes
    }

    #[test]
    fn decode_refuses_invalid_references_and_measurements() {
        let valid = saves()[0].payload().clone();
        Observation::<Eu4Analysis>::decode(&splice(&valid)).unwrap();

        let mut owner = valid.clone();
        let mut columns = owner.provinces.columns().clone();
        columns.owner[0] = CountryRow(2);
        owner.provinces = Table::sorted(owner.provinces.keys().to_vec(), columns).unwrap();

        let mut manpower = valid.clone();
        manpower.countries = Table::sorted(
            manpower.countries.keys().to_vec(),
            CountryColumns {
                max_manpower: [Some(f32::NAN), None].into_iter().collect(),
            },
        )
        .unwrap();

        let mut session = Session::<Eu4Analysis>::new();
        for (payload, message) in [(owner, "owner names row 2 of 2"), (manpower, "not finite")] {
            let error = Observation::<Eu4Analysis>::decode(&splice(&payload)).unwrap_err();
            assert!(error.to_string().contains(message), "{error}");
            let before = session.memory();
            session
                .append(0, &splice(&payload), usize::MAX)
                .unwrap_err();
            assert_eq!(session.memory(), before);
        }
    }

    #[test]
    fn full_province_identity_survives_queries_and_encoding() {
        let mut store = Store::<Eu4Analysis>::new();
        let large = 65536 + 42;
        let observation = observation(
            "wide",
            (1500, 1, 1),
            &[(42, 1.0, Some("ENG")), (large, 7.0, None)],
        );
        let bytes = observation.encode();
        let decoded = Observation::<Eu4Analysis>::decode(&bytes).unwrap();
        assert_eq!(
            decoded.payload().provinces.keys(),
            [ProvinceId::new(42), ProvinceId::new(large)]
        );
        store.append(decoded, usize::MAX).unwrap();
        for (id, expected) in [(42, 1.0), (large, 7.0)] {
            let query: Eu4Query = serde_json::from_value(
                serde_json::json!({"kind":"provinceDevelopment","provinceIds":[id]}),
            )
            .unwrap();
            assert_eq!(values(&store, query), [Some(expected)]);
        }
        for invalid in [
            serde_json::json!(-42),
            serde_json::json!(i32::MIN),
            serde_json::json!(2147483648u64),
            serde_json::json!(1.5),
        ] {
            serde_json::from_value::<Eu4Query>(
                serde_json::json!({"kind":"provinceDevelopment","provinceIds":[invalid]}),
            )
            .unwrap_err();
        }
        // Replace only the province IDs of a complete payload.
        let keys = |raw: i32| {
            let mut out = Encoder::new();
            out.serde(&vec![raw]);
            out.finish()
        };
        let mut out = Encoder::new();
        payload(&[(1, 1.0, None)], &[]).encode(&mut out);
        let rest = out.finish().split_off(keys(1).len());
        for raw in [-42, i32::MIN] {
            let bytes = [keys(raw), rest.clone()].concat();
            let error = Eu4Payload::decode(&mut Decoder::new(&bytes)).unwrap_err();
            assert!(error.to_string().contains("nonnegative"), "{error}");
        }
    }
}
