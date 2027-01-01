use super::*;
use eu5save::models::RealCountryId;
use std::cmp::Reverse;

impl<'bump> Eu5Workspace<'bump> {
    /// What a picture of the map has under it
    pub(crate) fn get_overlay_data(&self) -> crate::OverlayBodyConfigSource<'bump> {
        match &self.shown {
            PreparedMap::Mode(mode) => self.get_overlay_data_for_map_mode(*mode),
            PreparedMap::Land { history, .. } => self.land_overlay_data(history),
            PreparedMap::Price(price) => self.price_overlay_data(price),
        }
    }

    pub(crate) fn get_overlay_data_for_map_mode(
        &self,
        map_mode: MapMode,
    ) -> OverlayBodyConfigSource<'bump> {
        match map_mode {
            MapMode::Political => self.generate_political_overlay_data(),
            MapMode::RgoLevel => self.generate_rgo_level_overlay_data(),
            MapMode::BuildingLevels => self.generate_building_levels_overlay_data(),
            MapMode::Markets => self.generate_markets_overlay_data(),
            _ => self.generate_empty_overlay_data(),
        }
    }

    fn find_root_overlord(
        &self,
        country_idx: CountryIdx,
        cache: &mut CountryIndexedVecOwned<Option<CountryIdx>>,
    ) -> CountryIdx {
        if let Some(root) = cache[country_idx] {
            return root;
        }

        let mut path = Vec::new();
        let mut current = country_idx;

        loop {
            if let Some(root) = cache[current] {
                for idx in path {
                    cache[idx] = Some(root);
                }
                return root;
            }

            path.push(current);

            match self.overlord_of[current] {
                Some(parent) => {
                    current = parent;
                }
                None => {
                    for idx in path {
                        cache[idx] = Some(current);
                    }
                    cache[current] = Some(current);
                    return current;
                }
            }
        }
    }

    /// The countries with the most land on the timeline date. The save has no
    /// overlords of the past, so a past date has no realms.
    fn generate_political_overlay_data(&self) -> OverlayBodyConfigSource<'bump> {
        const MAX_ROWS: usize = 10;

        let landed = self.landed_countries();
        if landed.is_empty() {
            return self.generate_empty_overlay_data();
        }
        let table = |title: &str, mut counts: Vec<(RealCountryId, u32)>| {
            counts.sort_by_key(|&(id, count)| (Reverse(count), id));
            let named = counts.into_iter().filter_map(|(id, count)| {
                // The overlord of a realm can be without land of its own.
                let owner = landed.get(&id).map_or(id.country_id(), |&(owner, _)| owner);
                Some((self.realm_name(owner)?, count))
            });
            let rows = (1..)
                .zip(named)
                .take(MAX_ROWS)
                .map(|(rank, (name, count))| {
                    vec![
                        TableCellSource::Text(format!("{rank}")),
                        TableCellSource::Realm(name),
                        TableCellSource::Integer(count.into()),
                    ]
                });
            OverlayTableSource {
                title: Some(title.to_string()),
                headers: ["#", "Country", "Locations"].map(str::to_string).to_vec(),
                rows: rows.collect(),
            }
        };
        let right_table = if self.is_timeline_live() {
            let countries = &self.gamestate.countries;
            let mut cache = countries.create_index(None);
            let mut realms: FxHashMap<RealCountryId, u32> = FxHashMap::default();
            for (&id, &(_, count)) in &landed {
                let Some(idx) = countries.get(id) else {
                    continue;
                };
                let root = countries
                    .index(self.find_root_overlord(idx, &mut cache))
                    .id();
                *realms.entry(root.real_id().unwrap_or(id)).or_default() += count;
            }
            table(
                "Top Realms (Subjects included)",
                realms.into_iter().collect(),
            )
        } else {
            OverlayTableSource {
                title: None,
                headers: Vec::new(),
                rows: Vec::new(),
            }
        };
        let owners = landed.iter().map(|(&id, &(_, count))| (id, count));
        OverlayBodyConfigSource {
            left_table: table("Top Location Owners", owners.collect()),
            right_table,
            max_rows: Some(MAX_ROWS as u32),
        }
    }

    fn generate_empty_overlay_data(&self) -> OverlayBodyConfigSource<'bump> {
        OverlayBodyConfigSource {
            left_table: OverlayTableSource {
                title: None,
                headers: vec!["".to_string(), "".to_string()],
                rows: vec![
                    vec![
                        TableCellSource::Text("".to_string()),
                        TableCellSource::Text("".to_string()),
                    ],
                    vec![
                        TableCellSource::Text("".to_string()),
                        TableCellSource::Text("".to_string()),
                    ],
                ],
            },
            right_table: OverlayTableSource {
                title: None,
                headers: vec!["".to_string(), "".to_string()],
                rows: vec![
                    vec![
                        TableCellSource::Text("".to_string()),
                        TableCellSource::Text("".to_string()),
                    ],
                    vec![
                        TableCellSource::Text("".to_string()),
                        TableCellSource::Text("".to_string()),
                    ],
                ],
            },
            max_rows: None,
        }
    }

    fn generate_rgo_level_overlay_data(&self) -> OverlayBodyConfigSource<'bump> {
        #[derive(Debug)]
        struct ResourceSummary {
            total_levels: f64,
            location_count: u32,
        }

        #[derive(Debug, Clone, PartialEq)]
        struct LocationRgoData<'a> {
            idx: LocationIdx,
            id: u32,
            owner_id: CountryId,
            resource_name: GoodName<'a>,
            rgo_level: f64,
        }

        impl<'a> Eq for LocationRgoData<'a> {}

        impl<'a> PartialOrd for LocationRgoData<'a> {
            fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
                Some(self.cmp(other))
            }
        }

        impl<'a> Ord for LocationRgoData<'a> {
            fn cmp(&self, other: &Self) -> std::cmp::Ordering {
                self.rgo_level
                    .total_cmp(&other.rgo_level)
                    .then_with(|| self.id.cmp(&other.id)) // Tie-breaker for deterministic ordering
            }
        }

        // Separate collections: one for resource summaries, one for top locations
        let mut resource_summaries: HashMap<GoodName<'bump>, ResourceSummary> = HashMap::new();
        let mut top_locations: std::collections::BinaryHeap<
            std::cmp::Reverse<LocationRgoData<'bump>>,
        > = std::collections::BinaryHeap::new();

        // Iterate through all locations using the locations database
        for location_entry in self.gamestate.locations.iter() {
            let location = location_entry.location();
            let owner = location.owner;

            let Some(raw_material) = location.raw_material else {
                continue; // Skip if no raw material
            };

            // Skip if no RGO level
            if location.rgo_level <= 0.0 {
                continue;
            }

            let location_id = location_entry.id();

            // Update resource summary
            let summary = resource_summaries
                .entry(raw_material)
                .or_insert(ResourceSummary {
                    total_levels: 0.0,
                    location_count: 0,
                });
            summary.total_levels += location.rgo_level;
            summary.location_count += 1;

            // Maintain top 10 locations using min-heap
            let location_data = LocationRgoData {
                idx: location_entry.idx(),
                id: location_id.value(),
                owner_id: owner,
                resource_name: raw_material,
                rgo_level: location.rgo_level,
            };

            if top_locations.len() < 10 {
                top_locations.push(std::cmp::Reverse(location_data));
            } else if let Some(std::cmp::Reverse(smallest)) = top_locations.peek()
                && location_data.rgo_level > smallest.rgo_level
            {
                top_locations.pop();
                top_locations.push(std::cmp::Reverse(location_data));
            }
        }

        // Generate left table: top resources by average level
        let mut resource_summary = resource_summaries
            .iter()
            .map(|(resource, summary)| {
                let avg = summary.total_levels / (summary.location_count as f64);
                (resource, avg, summary.location_count, summary.total_levels)
            })
            .collect::<Vec<_>>();

        resource_summary.sort_by(|a, b| {
            b.1.total_cmp(&a.1)
                .then_with(|| a.0.to_str().cmp(b.0.to_str()))
        });
        resource_summary.truncate(10);

        let left_table_rows: Vec<Vec<TableCellSource>> = resource_summary
            .into_iter()
            .enumerate()
            .map(|(i, (resource, avg, count, total))| {
                vec![
                    TableCellSource::Text(format!("{}", i + 1)),
                    TableCellSource::Good(*resource),
                    TableCellSource::Float {
                        value: avg,
                        decimals: 1,
                    },
                    TableCellSource::Integer(count as i64),
                    TableCellSource::Float {
                        value: total,
                        decimals: 0,
                    },
                ]
            })
            .collect();

        // Generate right table: top locations by RGO level
        // Extract locations from heap and sort in descending order
        let top_locations_vec: Vec<_> = top_locations
            .into_sorted_vec()
            .into_iter()
            .map(|std::cmp::Reverse(location)| location)
            .collect();

        let right_table_rows: Vec<Vec<TableCellSource>> = top_locations_vec
            .into_iter()
            .map(|location_data| {
                let owner = self.gamestate.countries.get(location_data.owner_id);

                vec![
                    TableCellSource::Location(location_data.idx),
                    owner.map(TableCellSource::Country).unwrap_or_else(|| {
                        TableCellSource::Text(format!("C{}", location_data.owner_id.value()))
                    }),
                    TableCellSource::Good(location_data.resource_name),
                    TableCellSource::Integer(location_data.id as i64),
                    TableCellSource::Float {
                        value: location_data.rgo_level,
                        decimals: 0,
                    },
                ]
            })
            .collect();

        OverlayBodyConfigSource {
            left_table: OverlayTableSource {
                title: Some("Highest Average RGO Levels".to_string()),
                headers: vec![
                    "#".to_string(),
                    "Resource".to_string(),
                    "Avg".to_string(),
                    "Loc".to_string(),
                    "Total".to_string(),
                ],
                rows: left_table_rows,
            },
            right_table: OverlayTableSource {
                title: Some("Highest RGO Levels by Location".to_string()),
                headers: vec![
                    "Location".to_string(),
                    "Tag".to_string(),
                    "Resource".to_string(),
                    "ID".to_string(),
                    "Level".to_string(),
                ],
                rows: right_table_rows,
            },
            max_rows: Some(10),
        }
    }

    fn generate_building_levels_overlay_data(&self) -> OverlayBodyConfigSource<'bump> {
        const MAX_ROWS: usize = 10;

        #[derive(Debug, Clone, PartialEq)]
        struct LocationBuildingData {
            idx: LocationIdx,
            id: u32,
            owner_id: CountryId,
            building_levels_sum: f64,
        }

        impl Eq for LocationBuildingData {}

        impl PartialOrd for LocationBuildingData {
            fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
                Some(self.cmp(other))
            }
        }

        impl Ord for LocationBuildingData {
            fn cmp(&self, other: &Self) -> std::cmp::Ordering {
                self.building_levels_sum
                    .total_cmp(&other.building_levels_sum)
                    .then_with(|| self.id.cmp(&other.id))
            }
        }

        let building_levels = self.get_location_building_levels();

        // Track country-level stats: total building levels and location count
        let mut country_total_levels = self.gamestate.countries.create_index(0.0_f64);
        let mut country_location_count = self.gamestate.countries.create_index(0_u32);

        // Track top locations using min-heap
        let mut top_locations: std::collections::BinaryHeap<
            std::cmp::Reverse<LocationBuildingData>,
        > = std::collections::BinaryHeap::new();

        // Iterate through all locations
        for location_entry in self.gamestate.locations.iter() {
            let location = location_entry.location();

            let owner_id = location.owner;
            let Some(owner_idx) = self.gamestate.countries.get(owner_id) else {
                continue;
            };

            let building_levels_sum = building_levels[location_entry.idx()];

            // Update country stats (include all locations, even those with 0 matching buildings)
            country_total_levels[owner_idx] += building_levels_sum;
            country_location_count[owner_idx] += 1;

            // Track top 10 locations
            let location_data = LocationBuildingData {
                idx: location_entry.idx(),
                id: location_entry.id().value(),
                owner_id,
                building_levels_sum,
            };

            if top_locations.len() < MAX_ROWS {
                top_locations.push(std::cmp::Reverse(location_data));
            } else if let Some(std::cmp::Reverse(smallest)) = top_locations.peek()
                && location_data.building_levels_sum > smallest.building_levels_sum
            {
                top_locations.pop();
                top_locations.push(std::cmp::Reverse(location_data));
            }
        }

        // Generate left table: top countries by average building levels
        struct CountrySummary {
            id: CountryId,
            country_idx: CountryIdx,
            avg_levels: f64,
        }

        let mut country_summaries: Vec<CountrySummary> = Vec::new();

        for entry in self.gamestate.countries.iter() {
            let idx = entry.idx();
            let location_count = country_location_count[idx];

            if location_count == 0 {
                continue;
            }

            let total_levels = country_total_levels[idx];
            let avg_levels = total_levels / (location_count as f64);

            country_summaries.push(CountrySummary {
                id: entry.id(),
                country_idx: idx,
                avg_levels,
            });
        }

        // Sort by average descending, with ID as tiebreaker
        country_summaries.sort_by(|a, b| {
            b.avg_levels
                .total_cmp(&a.avg_levels)
                .then_with(|| a.id.value().cmp(&b.id.value()))
        });

        let left_table_rows: Vec<Vec<TableCellSource>> = country_summaries
            .into_iter()
            .take(MAX_ROWS)
            .enumerate()
            .map(|(idx, summary)| {
                vec![
                    TableCellSource::Text(format!("{}", idx + 1)),
                    TableCellSource::Country(summary.country_idx),
                    TableCellSource::Float {
                        value: summary.avg_levels,
                        decimals: 1,
                    },
                ]
            })
            .collect();

        // Generate right table: top locations by building levels sum
        let top_locations_vec: Vec<_> = top_locations
            .into_sorted_vec()
            .into_iter()
            .map(|std::cmp::Reverse(location)| location)
            .collect();

        let right_table_rows: Vec<Vec<TableCellSource>> = top_locations_vec
            .into_iter()
            .enumerate()
            .map(|(idx, location_data)| {
                let owner = self.gamestate.countries.get(location_data.owner_id);

                vec![
                    TableCellSource::Text(format!("{}", idx + 1)),
                    TableCellSource::Location(location_data.idx),
                    owner.map(TableCellSource::Country).unwrap_or_else(|| {
                        TableCellSource::Text(format!("C{}", location_data.owner_id.value()))
                    }),
                    TableCellSource::Float {
                        value: location_data.building_levels_sum,
                        decimals: 0,
                    },
                ]
            })
            .collect();

        OverlayBodyConfigSource {
            left_table: OverlayTableSource {
                title: Some("Highest Average Building Levels".to_string()),
                headers: vec!["#".to_string(), "Country".to_string(), "Avg".to_string()],
                rows: left_table_rows,
            },
            right_table: OverlayTableSource {
                title: Some("Highest Building Levels by Location".to_string()),
                headers: vec![
                    "#".to_string(),
                    "Location".to_string(),
                    "Country".to_string(),
                    "Total".to_string(),
                ],
                rows: right_table_rows,
            },
            max_rows: Some(MAX_ROWS as u32),
        }
    }

    fn generate_markets_overlay_data(&self) -> OverlayBodyConfigSource<'bump> {
        const MAX_ROWS: usize = 10;

        #[derive(Debug, Clone, PartialEq)]
        struct MarketData {
            center_location_id: u32,
            center_location_idx: LocationIdx,
            market_value: f64,
        }

        impl Eq for MarketData {}

        impl PartialOrd for MarketData {
            fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
                Some(self.cmp(other))
            }
        }

        impl Ord for MarketData {
            fn cmp(&self, other: &Self) -> std::cmp::Ordering {
                self.market_value
                    .total_cmp(&other.market_value)
                    .then_with(|| self.center_location_id.cmp(&other.center_location_id))
            }
        }

        // Track top 10 markets using min-heap
        let mut top_markets: std::collections::BinaryHeap<std::cmp::Reverse<MarketData>> =
            std::collections::BinaryHeap::new();

        // Iterate through all markets
        for market in self.gamestate.market_manager.database.values() {
            let Some(center_idx) = self.gamestate.locations.get(market.center) else {
                continue;
            };

            let market_value = market.market_value();

            let market_data = MarketData {
                center_location_id: market.center.value(),
                center_location_idx: center_idx,
                market_value,
            };

            if top_markets.len() < MAX_ROWS {
                top_markets.push(std::cmp::Reverse(market_data));
            } else if let Some(std::cmp::Reverse(smallest)) = top_markets.peek()
                && market_data.market_value > smallest.market_value
            {
                top_markets.pop();
                top_markets.push(std::cmp::Reverse(market_data));
            }
        }

        // Generate table: top 10 markets by value
        let top_markets_vec: Vec<_> = top_markets
            .into_sorted_vec()
            .into_iter()
            .map(|std::cmp::Reverse(market)| market)
            .collect();

        let left_table_rows: Vec<Vec<TableCellSource>> = top_markets_vec
            .into_iter()
            .enumerate()
            .map(|(idx, market_data)| {
                vec![
                    TableCellSource::Text(format!("{}", idx + 1)),
                    TableCellSource::Location(market_data.center_location_idx),
                    TableCellSource::Float {
                        value: market_data.market_value,
                        decimals: 0,
                    },
                ]
            })
            .collect();

        OverlayBodyConfigSource {
            left_table: OverlayTableSource {
                title: Some("Top 10 Markets by Value".to_string()),
                headers: vec![
                    "#".to_string(),
                    "Market Center".to_string(),
                    "Value".to_string(),
                ],
                rows: left_table_rows,
            },
            right_table: OverlayTableSource {
                title: None,
                headers: vec![],
                rows: vec![],
            },
            max_rows: Some(MAX_ROWS as u32),
        }
    }
}
