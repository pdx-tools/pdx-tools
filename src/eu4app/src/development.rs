use crate::{
    models::{
        AreaDevelopment, AreaDevelopmentValue, ContinentDevelopment, CountryDevEffiency,
        CountryDevMana, CountryManaExpenditure, CountryState, GfxObj, IdeaGroup, LocalizedObj,
        LocalizedTag, MapAreaDetails, OwnedDevelopmentStates, ProvinceCountryImprovement,
        ProvinceDetails, ProvinceDevDensity, ProvinceDevDensityPoint, ProvinceDevelopment,
        ProvinceGroup, ProvinceHistoryEvent, ProvinceHistoryEventKind, ProvinceIdDevelopment,
        ProvinceItem, ProvincePlace, RegionDevelopment, RegionDevelopmentValue, RootTree,
        SuperRegionDevelopment, SuperRegionDevelopmentValue, TradeCompanyInvestments,
    },
    tag_filter::TagFilter,
    workspace::{Eu4Workspace, country_hex_color},
};
use eu4game::SaveGameQuery;
use eu4save::{
    CountryTag, PdsDate, ProvinceId,
    models::{Country, CountryEvent, ProvinceEvent, ProvinceEventValue},
};
use std::collections::{HashMap, HashSet};

impl Eu4Workspace<'_> {
    pub(crate) fn dev_efficiencies<'a>(
        &self,
        countries: impl Iterator<Item = (CountryTag, &'a Country)>,
    ) -> Vec<CountryDevEffiency> {
        struct CountryManaDetails<'a> {
            tag: CountryTag,
            country: &'a Country,
            dev_breakdown: Vec<(CountryTag, usize)>,
            provinces_improved: usize,
        }

        let mut country_details = countries
            .map(|(tag, country)| {
                let dev_breakdown = country
                    .history
                    .events
                    .iter()
                    .filter_map(|(_, event)| match event {
                        CountryEvent::ChangedTagFrom(tag) => Some(*tag),
                        _ => None,
                    })
                    .chain(std::iter::once(tag))
                    .map(|tag| (tag, 0))
                    .collect::<Vec<_>>();
                CountryManaDetails {
                    tag,
                    country,
                    dev_breakdown,
                    provinces_improved: 0,
                }
            })
            .map(|x| (x.tag, x))
            .collect::<HashMap<_, _>>();

        // province dev tag to a list of filtered tags that were that tag. For
        // example, AI polish may be annexed by the player who tag switched into
        // poland (and then tag switched again), so we'll credit both the AI and
        // the player with any polish improvements. Yeah it's a flaw to this
        // method but we make due with the data that EU4 gives us.
        let mut devs: HashMap<CountryTag, Vec<CountryTag>> = HashMap::new();
        for country in country_details.values() {
            for (tag, _) in &country.dev_breakdown {
                devs.entry(*tag).or_default().push(country.tag)
            }
        }

        // countries latest tag has improved a given province
        let mut seen: Vec<CountryTag> = Vec::new();

        for prov in self.query.save().game.provinces.values() {
            seen.clear();

            for (tag, amt) in &prov.country_improve_count {
                if *amt < 0 {
                    continue;
                }

                // The tag that is recorded in the country improvement count could now be stored in multiple
                let Some(devs) = devs.get(tag) else {
                    continue;
                };

                for dev_tag in devs {
                    let Some(details) = country_details.get_mut(dev_tag) else {
                        continue;
                    };

                    let Some((_, improvements)) = details
                        .dev_breakdown
                        .iter_mut()
                        .find(|(tag, _)| tag == dev_tag)
                    else {
                        continue;
                    };

                    *improvements += *amt as usize;
                    if !seen.contains(dev_tag) {
                        seen.push(*dev_tag);
                    }
                }
            }

            for tag in &seen {
                let details = country_details.get_mut(tag).expect("country to exist");
                details.provinces_improved += 1;
            }
        }

        let mut result = country_details
            .drain()
            .map(|(_, mut country)| {
                let mana = self.query.country_mana_breakdown(country.country);
                CountryDevEffiency {
                    country: self.localize_tag(country.tag),
                    dev_mana: mana.adm.develop_prov + mana.dip.develop_prov + mana.mil.develop_prov,
                    mana,
                    dev_clicks: country.dev_breakdown.iter().map(|(_, amt)| amt).sum(),
                    dev_breakdown: country
                        .dev_breakdown
                        .drain(..)
                        .map(|(tag, amt)| CountryDevMana {
                            country: self.localize_tag(tag),
                            sum: amt,
                        })
                        .collect(),
                    provinces_improved: country.provinces_improved,
                }
            })
            .collect::<Vec<_>>();

        result.sort_unstable_by(|a, b| {
            a.dev_clicks
                .cmp(&b.dev_clicks)
                .reverse()
                .then_with(|| a.country.name.cmp(&b.country.name))
        });

        result
    }

    pub fn dev_efficiency(&self, filter: &TagFilter) -> Vec<CountryDevEffiency> {
        let tags = self.matching_tags(filter);
        let countries = self
            .query
            .save()
            .game
            .countries
            .iter()
            .filter(|(tag, _)| tags.contains(tag))
            .map(|(tag, country)| (*tag, country));

        self.dev_efficiencies(countries)
    }

    pub fn development_density(&self, filter: &TagFilter) -> ProvinceDevDensity {
        let matching_tags = self.matching_tags(filter);

        let mut values = Vec::new();
        let mut min_dev = f32::MAX;
        let mut max_dev = 0.0_f32;

        for province in self.query.save().game.provinces.values() {
            let Some(owner_tag) = province.owner else {
                continue;
            };

            if !matching_tags.contains(&owner_tag) {
                continue;
            }

            let development = province.base_tax + province.base_production + province.base_manpower;

            values.push(development);
            min_dev = min_dev.min(development);
            max_dev = max_dev.max(development);
        }

        let total_provinces = values.len();
        if total_provinces == 0 {
            return ProvinceDevDensity {
                bandwidth: 0.0,
                min: 0.0,
                max: 0.0,
                total_provinces: 0,
                points: Vec::new(),
            };
        }

        let n = total_provinces as f32;
        let mean = values.iter().sum::<f32>() / n;
        let variance = values
            .iter()
            .map(|x| {
                let diff = x - mean;
                diff * diff
            })
            .sum::<f32>()
            / n;
        let std_dev = variance.sqrt();

        // Silverman's rule of thumb for Gaussian KDE
        let mut bandwidth = if std_dev == 0.0 {
            1.0
        } else {
            1.06 * std_dev * n.powf(-0.2)
        };
        bandwidth = bandwidth.max(0.5);

        let padding = bandwidth * 3.0;
        let start = (min_dev - padding).max(0.0);
        let end = max_dev + padding;
        const STEPS: usize = 80;
        let step = if STEPS > 1 {
            (end - start) / (STEPS as f32 - 1.0)
        } else {
            0.0
        };

        let norm_const = 1.0 / ((2.0 * std::f32::consts::PI).sqrt() * bandwidth * n);

        let mut points = Vec::with_capacity(STEPS);
        for i in 0..STEPS {
            let x = start + step * i as f32;
            let density_sum = values
                .iter()
                .map(|v| {
                    let z = (x - v) / bandwidth;
                    (-0.5 * z * z).exp()
                })
                .sum::<f32>();
            let y = norm_const * density_sum;
            points.push(ProvinceDevDensityPoint { x, y });
        }

        ProvinceDevDensity {
            bandwidth,
            min: min_dev,
            max: max_dev,
            total_provinces,
            points,
        }
    }

    pub fn countries_mana(&self, filter: &TagFilter) -> Vec<CountryManaExpenditure> {
        let tags = self.matching_tags(filter);
        let save_game_query = SaveGameQuery::new(&self.query, &self.game);

        self.query
            .countries()
            .filter(|x| tags.contains(&x.tag))
            .map(|x| {
                let mana = self.query.country_mana_breakdown(x.country);
                let color = country_hex_color(x.country);
                CountryManaExpenditure {
                    country: LocalizedTag {
                        tag: x.tag,
                        name: save_game_query.localize_country(&x.tag),
                    },
                    color,
                    mana,
                }
            })
            .collect()
    }

    pub fn geographical_development(&self, filter: &TagFilter) -> RootTree {
        let tags = self.matching_tags(filter);

        let prov_area = self.game.province_area_lookup();

        let area_region: HashMap<_, _> = self
            .game
            .regions()
            .flat_map(|(region, areas)| areas.map(move |x| (x, region)))
            .collect();

        let region_superregion: HashMap<_, _> = self
            .game
            .superregions()
            .flat_map(|(superregion, regions)| regions.map(move |x| (x, superregion)))
            .collect();

        let (world_tax, world_production, world_manpower) =
            self.query.save().game.provinces.values().fold(
                (0f32, 0f32, 0f32),
                |(tax, production, manpower), prov| {
                    (
                        prov.base_tax + tax,
                        prov.base_production + production,
                        prov.base_manpower + manpower,
                    )
                },
            );

        let (uncolonized_tax, uncolonized_production, uncolonized_manpower) = self
            .query
            .save()
            .game
            .provinces
            .values()
            .filter(|prov| prov.owner.is_none())
            .fold((0f32, 0f32, 0f32), |(tax, production, manpower), prov| {
                (
                    prov.base_tax + tax,
                    prov.base_production + production,
                    prov.base_manpower + manpower,
                )
            });

        let mut continents = Vec::new();
        for (continent, provs) in self.game.continents() {
            let provs = provs
                .filter_map(|id| {
                    let prov = self.query.save().game.provinces.get(&id)?;
                    let owner = prov.owner.as_ref()?;

                    if !tags.contains(owner) {
                        return None;
                    }

                    Some(ProvinceIdDevelopment {
                        name: prov.name.clone(),
                        id,
                        tax: prov.base_tax,
                        production: prov.base_production,
                        manpower: prov.base_manpower,
                        value: prov.base_tax + prov.base_production + prov.base_manpower,
                    })
                })
                .filter_map(|prov| prov_area.get(&prov.id).map(|area| (area, prov)));

            let mut areas: HashMap<_, AreaDevelopmentValue> = HashMap::new();
            for (area_name, prov) in provs {
                let area = areas.entry(area_name).or_default();
                area.value += prov.value;
                area.tax += prov.tax;
                area.production += prov.production;
                area.manpower += prov.manpower;
                area.children.push(prov)
            }

            let mut regions: HashMap<_, RegionDevelopmentValue> = HashMap::new();
            for (area_name, area) in areas {
                match area_region.get(area_name) {
                    Some(region_name) => {
                        let region = regions.entry(region_name).or_default();
                        region.value += area.value;
                        region.tax += area.tax;
                        region.production += area.production;
                        region.manpower += area.manpower;
                        region.children.push(AreaDevelopment {
                            name: String::from(self.game.localize(area_name).unwrap_or(*area_name)),
                            children: area.children,
                            value: area.value,
                            tax: area.tax,
                            production: area.production,
                            manpower: area.manpower,
                        });
                    }
                    None => continue,
                }
            }

            let mut superregion: HashMap<_, SuperRegionDevelopmentValue> = HashMap::new();
            for (region_name, region) in regions {
                match region_superregion.get(region_name) {
                    Some(superregion_name) => {
                        let superregion = superregion.entry(superregion_name).or_default();
                        superregion.value += region.value;
                        superregion.tax += region.tax;
                        superregion.production += region.production;
                        superregion.manpower += region.manpower;
                        superregion.children.push(RegionDevelopment {
                            name: String::from(
                                self.game.localize(region_name).unwrap_or(*region_name),
                            ),
                            children: region.children,
                            value: region.value,
                            tax: region.tax,
                            production: region.production,
                            manpower: region.manpower,
                        });
                    }
                    None => continue,
                }
            }

            let continent_children: Vec<_> = superregion
                .into_iter()
                .map(|(superregion_name, superregion)| SuperRegionDevelopment {
                    name: String::from(
                        self.game
                            .localize(superregion_name)
                            .unwrap_or(*superregion_name),
                    ),
                    value: superregion.value,
                    tax: superregion.tax,
                    production: superregion.production,
                    manpower: superregion.manpower,
                    children: superregion.children,
                })
                .collect();

            let continent_value: f32 = continent_children.iter().map(|x| x.value).sum();
            let continent_tax: f32 = continent_children.iter().map(|x| x.tax).sum();
            let continent_production: f32 = continent_children.iter().map(|x| x.production).sum();
            let continent_manpower: f32 = continent_children.iter().map(|x| x.manpower).sum();

            if !continent_children.is_empty() {
                continents.push(ContinentDevelopment {
                    name: String::from(self.game.localize(continent).unwrap_or(continent)),
                    value: continent_value,
                    children: continent_children,
                    tax: continent_tax,
                    production: continent_production,
                    manpower: continent_manpower,
                });
            }
        }

        let (filtered_tax, filtered_production, filtered_manpower) =
            continents
                .iter()
                .fold((0f32, 0f32, 0f32), |(tax, production, manpower), c| {
                    (
                        c.tax + tax,
                        c.production + production,
                        c.manpower + manpower,
                    )
                });

        RootTree {
            name: "root",
            children: continents,
            world_tax,
            world_production,
            world_manpower,
            filtered_tax,
            filtered_production,
            filtered_manpower,
            uncolonized_tax,
            uncolonized_production,
            uncolonized_manpower,
        }
    }

    pub fn provinces(&self, filter: &TagFilter) -> Vec<ProvinceItem> {
        let tags = self.matching_tags(filter);
        let prov_region = self.game.province_region_lookup();
        self.query
            .save()
            .game
            .provinces
            .iter()
            .filter_map(|(id, prov)| {
                let owner = prov.owner.filter(|owner| tags.contains(owner))?;
                Some((id, prov, owner))
            })
            .map(|(id, prov, owner)| ProvinceItem {
                id: *id,
                name: prov.name.clone(),
                owner: self.localize_tag(owner),
                tax: prov.base_tax,
                production: prov.base_production,
                manpower: prov.base_manpower,
                development: crate::analysis::province_development(prov),
                expand_infrastructure: prov.expand_infrastructure,
                num_centralized_state: prov.num_centralize_state,
                religion: prov
                    .religion
                    .as_ref()
                    .map(|x| String::from(self.game.religion(x).map_or(x.as_str(), |r| r.name))),
                culture: prov
                    .culture
                    .as_ref()
                    .map(|x| String::from(self.game.localize(x).unwrap_or(x))),
                terrain: self
                    .game
                    .get_province(id)
                    .and_then(|x| x.terrain)
                    .map(|x| self.game.localize(x).unwrap_or(x).to_string())
                    .unwrap_or_default(),
                region: prov_region
                    .get(id)
                    .map(|region| String::from(self.game.localize(region).unwrap_or(region))),
                autonomy: prov.local_autonomy,
                devastation: prov.devastation,
                exploit_date: prov.exploit_date,
                in_hre: prov.hre,
                trade_goods: prov.trade_goods.clone(),
            })
            .collect()
    }

    /// The places of the provinces that the save has. An area or region
    /// counts its land provinces, as wasteland and water hold none.
    pub fn province_places(&self, ids: &[ProvinceId]) -> Vec<ProvincePlace> {
        let areas = self.game.province_area_lookup();
        let regions = self.game.province_region_lookup();
        let mut groups: HashMap<String, ProvinceGroup> = HashMap::new();
        let mut group = |key: &str, provinces: Option<Vec<ProvinceId>>| {
            groups
                .entry(String::from(key))
                .or_insert_with(|| ProvinceGroup {
                    key: String::from(key),
                    name: String::from(self.game.localize(key).unwrap_or(key)),
                    provinces: provinces
                        .into_iter()
                        .flatten()
                        .filter(|id| self.game.get_province(id).is_some_and(|x| x.is_habitable()))
                        .count(),
                })
                .clone()
        };
        ids.iter()
            .filter_map(|id| {
                let province = self.query.save().game.provinces.get(id)?;
                let center = self.game.get_province(id)?;
                let color_index = *self.color_index.get(usize::from(id.as_u16()))?;
                let area = areas
                    .get(id)
                    .map(|key| group(key, self.game.area_provinces(key).map(Iterator::collect)));
                let region = regions
                    .get(id)
                    .map(|key| group(key, self.game.region_provinces(key).map(Iterator::collect)));
                Some(ProvincePlace {
                    id: *id,
                    name: province.name.clone(),
                    area,
                    region,
                    center: [center.center_x, center.center_y],
                    color_index,
                })
            })
            .collect()
    }

    pub fn province_details(&self, id: ProvinceId) -> Option<ProvinceDetails> {
        let can_select = self
            .game
            .get_province(&id)
            .map(|x| x.is_habitable())
            .unwrap_or(false);

        if !can_select {
            return None;
        }

        let province = self.query.save().game.provinces.get(&id)?;
        let map_area = self
            .game
            .province_area(&id)
            .and_then(|area| {
                self.query
                    .save()
                    .game
                    .map_area_data
                    .get(area)
                    .map(|data| (area, data))
            })
            .map(|(area_id, area)| MapAreaDetails {
                area_id: String::from(area_id),
                area_name: self
                    .game
                    .localize(area_id)
                    .map(String::from)
                    .unwrap_or_else(|| area_id.to_string()),
                states: area
                    .state
                    .as_ref()
                    .map(|state| {
                        state
                            .country_states
                            .iter()
                            .map(|country_state| CountryState {
                                country: self.localize_tag(country_state.country),
                                prosperity: country_state.prosperity,
                            })
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default(),
                investments: area
                    .investments
                    .iter()
                    .map(|investment| TradeCompanyInvestments {
                        country: self.localize_tag(investment.tag),
                        investments: investment
                            .investments
                            .iter()
                            .map(|building| LocalizedObj {
                                id: building.clone(),
                                name: self.game.localize_trade_company(building),
                            })
                            .collect(),
                    })
                    .collect::<Vec<_>>(),
            });

        let owner = province.owner.as_ref().map(|tag| self.localize_tag(*tag));

        let controller = province
            .occupying_rebel_faction
            .as_ref()
            .and_then(|x| {
                self.query
                    .save()
                    .game
                    .rebel_factions
                    .iter()
                    .find_map(|reb| {
                        if reb.id.id == x.id {
                            Some(LocalizedTag {
                                tag: CountryTag::new(*b"REB"),
                                name: reb.name.clone(),
                            })
                        } else {
                            None
                        }
                    })
            })
            .or_else(|| {
                province
                    .controller
                    .as_ref()
                    .map(|tag| self.localize_tag(*tag))
            });

        let cores = province
            .cores
            .iter()
            .map(|tag| self.localize_tag(*tag))
            .collect();

        let claims = province
            .claims
            .iter()
            .map(|tag| self.localize_tag(*tag))
            .collect();

        let buildings = province
            .buildings
            .iter()
            .filter(|&(_, &built)| built)
            .map(|(building, _)| building)
            .map(|building| GfxObj {
                id: building.clone(),
                name: self
                    .game
                    .localize_building(building)
                    .map(String::from)
                    .unwrap_or_else(|| building.clone()),
                gfx: String::from("westerngfx"),
            })
            .collect();

        let building_set = self.query.built_buildings();
        let mut history = Vec::new();
        for (date, event) in province.history.events.iter() {
            match event {
                ProvinceEvent::Owner(x) => {
                    history.push(ProvinceHistoryEvent {
                        date: date.iso_8601().to_string(),
                        data: ProvinceHistoryEventKind::Owner(self.localize_tag(*x)),
                    });
                }
                ProvinceEvent::KV((key, ProvinceEventValue::Bool(value)))
                    if building_set.contains(key) =>
                {
                    let name = self
                        .game
                        .localize_building(key)
                        .map(String::from)
                        .unwrap_or_else(|| key.clone());
                    if *value {
                        history.push(ProvinceHistoryEvent {
                            date: date.iso_8601().to_string(),
                            data: ProvinceHistoryEventKind::Constructed(GfxObj {
                                id: key.clone(),
                                name,
                                gfx: String::from("westerngfx"),
                            }),
                        });
                    } else {
                        history.push(ProvinceHistoryEvent {
                            date: date.iso_8601().to_string(),
                            data: ProvinceHistoryEventKind::Demolished(GfxObj {
                                id: key.clone(),
                                name,
                                gfx: String::from("westerngfx"),
                            }),
                        });
                    }
                }
                _ => {}
            }
        }

        let improvements = province
            .country_improve_count
            .iter()
            .map(|(tag, &amount)| ProvinceCountryImprovement {
                country: self.localize_tag(*tag),
                improvements: amount,
            })
            .collect::<Vec<_>>();

        let religion = province
            .religion
            .as_ref()
            .map(|x| {
                self.game
                    .religion(x)
                    .map(|religion| religion.name)
                    .unwrap_or_else(|| x.as_str())
            })
            .map(String::from);

        Some(ProvinceDetails {
            id,
            name: province.name.clone(),
            owner,
            controller,
            cores,
            claims,
            base_tax: province.base_tax,
            base_production: province.base_production,
            base_manpower: province.base_manpower,
            religion,
            culture: province
                .culture
                .as_ref()
                .map(|x| String::from(self.game.localize(x).unwrap_or(x))),
            devastation: province.devastation,
            trade_goods: province.trade_goods.clone(),
            latent_trade_goods: province.latent_trade_goods.clone(),
            buildings,
            is_in_trade_company: province.active_trade_company,
            improvements,
            history,
            map_area,
        })
    }

    pub fn owned_development_states(&self, filter: &TagFilter) -> Vec<OwnedDevelopmentStates> {
        let tags = self.filter_stored_tags(filter, 12);
        let mut devs: HashMap<CountryTag, CountryDevelopment> = HashMap::new();
        let prov_area = self.game.province_area_lookup();
        let provs = self
            .query
            .save()
            .game
            .provinces
            .iter()
            .filter_map(|(id, prov)| prov.owner.as_ref().map(|owner| (id, owner, prov)))
            .filter(|(_id, owner, _)| tags.contains(owner));

        let states: HashSet<_> = self
            .query
            .save()
            .game
            .map_area_data
            .iter()
            .flat_map(|(area, data)| data.state.as_ref().map(|state| (area, state)))
            .flat_map(move |(area, data)| {
                data.country_states
                    .iter()
                    .map(move |x| (area.as_str(), &x.country))
            })
            .filter(|(_area, owner)| tags.contains(owner))
            .collect();

        for (id, owner, prov) in provs {
            let dev = devs.entry(*owner).or_default();
            let owner_has_stated = prov_area
                .get(id)
                .is_some_and(|area| states.contains(&(area, owner)));

            let has_any_core = prov.cores.contains(owner);
            if owner_has_stated && prov.territorial_core.contains(owner) {
                dev.half_states += prov;
            } else if owner_has_stated && has_any_core {
                dev.full_cores += prov;
            } else if !has_any_core {
                dev.no_core += prov;
            } else if prov.active_trade_company {
                dev.tc += prov;
            } else {
                dev.territories += prov;
            }
        }

        #[derive(Clone, Debug, Default)]
        pub struct CountryDevelopment {
            full_cores: ProvinceDevelopment,
            half_states: ProvinceDevelopment,
            territories: ProvinceDevelopment,
            no_core: ProvinceDevelopment,
            tc: ProvinceDevelopment,
        }

        let mut results: Vec<_> = devs
            .into_iter()
            .map(|(tag, dev)| OwnedDevelopmentStates {
                country: self.localize_tag(tag),
                full_cores: dev.full_cores,
                half_states: dev.half_states,
                territories: dev.territories,
                no_core: dev.no_core,
                tc: dev.tc,
            })
            .collect();

        results.sort_unstable_by(|a, b| a.total().total_cmp(&b.total()).reverse());
        results
    }

    pub fn idea_groups(&self, filter: &TagFilter) -> Vec<IdeaGroup> {
        let tags = self.matching_tags(filter);
        self.query
            .save()
            .game
            .countries
            .iter()
            .filter(|(tag, _)| tags.contains(tag))
            .flat_map(|(_tag, country)| {
                country
                    .active_idea_groups
                    .iter()
                    .enumerate()
                    .skip(1)
                    .map(|(idx, (idea, count))| IdeaGroup {
                        group_rank: idx,
                        group_name: String::from(idea.strip_suffix("_ideas").unwrap_or(idea)),
                        completed_ideas: *count,
                    })
            })
            .collect()
    }
}
