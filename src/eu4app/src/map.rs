use crate::{
    models::{LocalizedObj, LocalizedTag, MapPayload, MapPayloadKind, MapQuickTipPayload},
    timeline::BattleTimelapse,
    workspace::Eu4Workspace,
};
use eu4game::ProvinceKind;
use eu4save::{CountryTag, Eu4Date, ProvinceId, models::Province};
use pdx_map::LocationFlags;
use std::collections::HashMap;

// The alpha of a color says what the land is to the map: see `province_paint`.
pub(crate) const WASTELAND: [u8; 4] = [61, 61, 61, 0];

/// Land that no country owns
pub(crate) const UNOWNED: [u8; 4] = [94, 94, 94, 128];

/// Land with an owner whose color the map mode does not know
const UNKNOWN: [u8; 4] = [106, 108, 128, 255];

/// A color of land that the country filter leaves out has this alpha.
pub(crate) const DIMMED_ALPHA: u8 = 64;

impl Eu4Workspace<'_> {
    /// Which provinces are sea, lake or wasteland, in color index order
    pub(crate) fn province_kinds(&self) -> Vec<LocationFlags> {
        // A color that no province has is wasteland
        let wasteland = LocationFlags::IMPASSABLE.union(LocationFlags::NO_LOCATION_BORDERS);
        let mut result = vec![wasteland; self.color_index.len()];
        for province in self.game.provinces() {
            let index = self.color_index[usize::from(province.id.as_u16())];
            result[usize::from(index)] = match province.kind {
                ProvinceKind::Ocean => {
                    LocationFlags::WATER.union(LocationFlags::NO_LOCATION_BORDERS)
                }
                ProvinceKind::Lake => LocationFlags::LAKE.union(LocationFlags::NO_LOCATION_BORDERS),
                ProvinceKind::Land => LocationFlags::empty(),
                ProvinceKind::Wasteland => wasteland,
            };
        }
        result
    }

    /// The map's color index of the capital of a country, or of the player.
    pub fn capital_color_index(&self, tag: Option<CountryTag>) -> Option<u16> {
        let tag = tag.unwrap_or(self.meta().player);
        let capital = self.query.country(&tag)?.capital;
        self.game.get_province(&capital)?;
        self.color_index.get(usize::from(capital.as_u16())).copied()
    }

    pub fn map_quick_tip(
        &self,
        province_id: ProvinceId,
        kind: MapPayloadKind,
        days: Option<i32>,
    ) -> Option<MapQuickTipPayload> {
        let province = self.query.save().game.provinces.get(&province_id)?;
        let requested_date = days.map(|x| self.query.save().game.start_date.add_days(x));
        let reb = CountryTag::new(*b"REB");

        let local_controller = 'controller: {
            let Some(date) = requested_date else {
                let current_controller = province.controller.unwrap_or(CountryTag::NONE);
                if current_controller == CountryTag::NONE {
                    return None;
                }

                if let Some(rebels) = province.occupying_rebel_faction.as_ref() {
                    let rebel_name = self.query.save().game.rebel_factions.iter().find_map(|x| {
                        if x.id.id == rebels.id {
                            Some(x.name.clone())
                        } else {
                            None
                        }
                    });

                    if let Some(rebel_name) = rebel_name {
                        break 'controller LocalizedTag {
                            name: rebel_name,
                            tag: current_controller,
                        };
                    }
                };

                break 'controller self.localize_tag(current_controller);
            };

            let resolver = self.tag_resolver.at(date);
            let controller_events = province
                .history
                .events
                .iter()
                .filter_map(|(date, event)| match event {
                    eu4save::models::ProvinceEvent::Controller(c) if c.tag != reb => {
                        Some((date, c))
                    }
                    _ => None,
                })
                .take_while(|(cdate, _c)| **cdate <= date);

            let mut controller_date = Eu4Date::from_ymd(1, 1, 1);
            let mut controller_tag = province.history.owner.unwrap_or(CountryTag::NONE);
            for (date, event) in controller_events {
                // See political timelapse code for why we require at least a
                // day of controllership
                if *date != controller_date {
                    controller_tag = event.tag;
                    controller_date = *date;
                }
            }

            let current_controller = resolver
                .resolve(controller_tag, controller_date)
                .or_else(|| province.history.owner.and_then(|x| resolver.initial(x)))
                .map(|x| x.current)
                .unwrap_or(CountryTag::NONE);

            if current_controller == CountryTag::NONE {
                return None;
            } else {
                self.localize_tag(current_controller)
            }
        };

        let (owner_tag, stored_owner_tag) = 'owner: {
            let Some(date) = requested_date else {
                let owner = province.owner.as_ref()?;
                break 'owner (*owner, *owner);
            };

            let resolver = self.tag_resolver.at(date);
            let latest_owner = province
                .history
                .events
                .iter()
                .filter_map(|(date, event)| match event {
                    eu4save::models::ProvinceEvent::Owner(c) => Some((date, c)),
                    _ => None,
                })
                .take_while(|(cdate, _c)| **cdate <= date)
                .last()
                .map(|(cdate, owner)| {
                    resolver
                        .resolve(*owner, *cdate)
                        .map(|x| (x.current, x.stored))
                        .unwrap_or((*owner, *owner))
                });

            latest_owner.unwrap_or_else(|| {
                let fallback = province.history.owner.unwrap_or(CountryTag::NONE);
                resolver
                    .initial(fallback)
                    .map(|x| (x.current, x.stored))
                    .unwrap_or((
                        fallback,
                        self.tag_resolver
                            .initial(fallback)
                            .map(|x| x.stored)
                            .unwrap_or(fallback),
                    ))
            })
        };

        if owner_tag == CountryTag::NONE {
            return None;
        }

        let local_owner = self.localize_tag(owner_tag);

        match kind {
            MapPayloadKind::Political => Some(MapQuickTipPayload::Political {
                province_id,
                province_name: province.name.clone(),
                owner: local_owner,
                controller: local_controller,
            }),

            MapPayloadKind::Religion => {
                let religion_in_province_id = 'prov_religion: {
                    let Some(date) = requested_date else {
                        break 'prov_religion province.religion.clone()?;
                    };
                    let latest_religion = province
                        .history
                        .events
                        .iter()
                        .take_while(|(cdate, _c)| *cdate <= date)
                        .filter_map(|(_date, event)| match event {
                            eu4save::models::ProvinceEvent::Religion(c) => Some(c),
                            _ => None,
                        })
                        .last()
                        .cloned();

                    latest_religion
                        .or_else(|| province.history.religion.clone())
                        .or_else(|| province.religion.clone())?
                };

                let religion_in_province = self.game.religion(&religion_in_province_id)?;

                let owner = self.query.country(&stored_owner_tag)?;
                let state_religion_id = 'state_religion: {
                    let Some(date) = requested_date else {
                        break 'state_religion owner.religion.clone()?;
                    };
                    let latest_religion = owner
                        .history
                        .events
                        .iter()
                        .take_while(|(cdate, _c)| *cdate <= date)
                        .filter_map(|(_date, event)| match event {
                            eu4save::models::CountryEvent::Religion(c) => Some(c),
                            _ => None,
                        })
                        .last()
                        .cloned();

                    latest_religion
                        .or_else(|| owner.history.religion.clone())
                        .or_else(|| owner.religion.clone())?
                };
                let state_religion = self.game.religion(&state_religion_id)?;

                let religion_in_province = LocalizedObj {
                    id: religion_in_province_id,
                    name: String::from(religion_in_province.name),
                };

                let state_religion = LocalizedObj {
                    id: state_religion_id,
                    name: String::from(state_religion.name),
                };

                Some(MapQuickTipPayload::Religion {
                    province_id,
                    province_name: province.name.clone(),
                    owner: local_owner,
                    controller: local_controller,
                    religion_in_province,
                    state_religion,
                })
            }

            MapPayloadKind::Development => Some(MapQuickTipPayload::Development {
                province_id,
                province_name: province.name.clone(),
                owner: local_owner,
                controller: local_controller,
                base_tax: province.base_tax,
                base_production: province.base_production,
                base_manpower: province.base_manpower,
            }),

            MapPayloadKind::Technology => {
                let owner_tag = province.owner.as_ref()?;
                let owner = self.query.country(owner_tag)?;

                Some(MapQuickTipPayload::Technology {
                    province_id,
                    province_name: province.name.clone(),
                    owner: local_owner,
                    controller: local_controller,
                    adm_tech: owner.technology.adm_tech,
                    dip_tech: owner.technology.dip_tech,
                    mil_tech: owner.technology.mil_tech,
                })
            }

            MapPayloadKind::Battles => {
                let previous_events = self
                    .query
                    .save()
                    .game
                    .previous_wars
                    .iter()
                    .flat_map(|war| war.history.events.iter());
                let active_events = self
                    .query
                    .save()
                    .game
                    .active_wars
                    .iter()
                    .flat_map(|war| war.history.events.iter());
                let war_events = previous_events.chain(active_events);

                let battles = war_events.filter_map(|(date, event)| match event {
                    eu4save::models::WarEvent::Battle(b) => {
                        Some((b.location, date, b.attacker.losses + b.defender.losses))
                    }
                    _ => None,
                });

                let (battles, losses) = battles
                    .filter(|(location, _, _)| *location == province_id)
                    .filter(|(_, date, _)| requested_date.is_none_or(|x| **date <= x))
                    .map(|(_, _, losses)| losses)
                    .fold((0, 0), |(count, losses), x| (count + 1, losses + x));

                Some(MapQuickTipPayload::Battles {
                    province_id,
                    province_name: province.name.clone(),
                    battles,
                    losses,
                })
            }
        }
    }

    /// The colors of a map mode, with RGBA for each province in color index
    /// order: the primary, the secondary and then the country colors. The
    /// political mode has no third part, as its primary colors are those of
    /// the countries.
    pub fn map_colors(&self, payload: &MapPayload) -> Vec<u8> {
        if matches!(
            payload.kind,
            MapPayloadKind::Political | MapPayloadKind::Religion | MapPayloadKind::Battles
        ) {
            let date = payload
                .date
                .map(|x| self.query.save().game.start_date.add_days(x));

            if let Some(date) = date {
                return self.historical_map_color(date, payload.kind);
            }
        }

        let color_index = &self.color_index;
        let result_len: usize = color_index.len() * 4;
        let mut result: Vec<u8> = vec![0; result_len * 2];
        let (primary, secondary) = result.split_at_mut(result_len);

        let tags = self.matching_tags(&payload.tag_filter);

        let provs: Vec<(&ProvinceId, &Province, bool)> = self
            .query
            .save()
            .game
            .provinces
            .iter()
            .filter(|(id, _)| usize::from(id.as_u16()) < color_index.len())
            .map(|(id, prov)| {
                (
                    id,
                    prov,
                    tags.is_empty() || prov.owner.as_ref().is_some_and(|x| tags.contains(x)),
                )
            })
            .collect();

        match payload.kind {
            MapPayloadKind::Political => {
                let mut country_colors: HashMap<&CountryTag, [u8; 4]> = HashMap::new();
                for (tag, country) in &self.query.save().game.countries {
                    let c = &country.colors.map_color;
                    country_colors
                        .entry(tag)
                        .or_insert_with(|| [c[0], c[1], c[2], 255]);

                    if payload.paint_subject_in_overlord_hue {
                        for sub in &country.subjects {
                            let data = [
                                country.colors.map_color[0].saturating_add((255.0 * 0.1) as u8),
                                country.colors.map_color[1].saturating_add((255.0 * 0.1) as u8),
                                country.colors.map_color[2].saturating_add((255.0 * 0.1) as u8),
                                255,
                            ];
                            country_colors.insert(sub, data);
                        }
                    }
                }

                for &(&id, prov, _) in &provs {
                    let offset = color_index[usize::from(id.as_u16())] as usize * 4;
                    let primary_color = &mut primary[offset..offset + 4];
                    let secondary_color = &mut secondary[offset..offset + 4];

                    primary_color.copy_from_slice(&WASTELAND);
                    secondary_color.copy_from_slice(&WASTELAND);

                    if let Some(controller_tag) = prov.controller.as_ref() {
                        primary_color.copy_from_slice(&UNKNOWN);
                        secondary_color.copy_from_slice(&UNKNOWN);

                        if let Some(owner_tag) = prov.owner.as_ref() {
                            if let Some(known_color) = country_colors.get(owner_tag) {
                                primary_color.copy_from_slice(known_color);
                                secondary_color.copy_from_slice(known_color);
                            }

                            if let Some(known_color) = country_colors.get(controller_tag) {
                                secondary_color.copy_from_slice(known_color);
                            }
                        }
                    } else if let Some(prov) = self.game.get_province(&id)
                        && prov.is_habitable()
                    {
                        primary_color.copy_from_slice(&UNOWNED);
                        secondary_color.copy_from_slice(&UNOWNED);
                    }
                }
            }

            MapPayloadKind::Religion => {
                for &(&id, prov, _) in &provs {
                    let offset = color_index[usize::from(id.as_u16())] as usize * 4;
                    let primary_color = &mut primary[offset..offset + 4];
                    let secondary_color = &mut secondary[offset..offset + 4];

                    primary_color.copy_from_slice(&WASTELAND);
                    secondary_color.copy_from_slice(&WASTELAND);

                    if let Some(owner_tag) = prov.owner.as_ref() {
                        let owner = self.query.country(owner_tag);

                        primary_color.copy_from_slice(&UNKNOWN);
                        secondary_color.copy_from_slice(&UNKNOWN);

                        if let Some(prov_religion) = prov.religion.as_ref() {
                            if let Some(known_color) =
                                self.game.religion(prov_religion).map(|x| x.color)
                            {
                                secondary_color[..3].copy_from_slice(&known_color);
                                secondary_color[3] = 255;
                            }

                            if let Some(known_color) = owner
                                .and_then(|x| x.religion.as_ref())
                                .and_then(|x| self.game.religion(x))
                                .map(|x| x.color)
                            {
                                primary_color[..3].copy_from_slice(&known_color);
                                primary_color[3] = 255;
                            }
                        }
                    } else if let Some(prov) = self.game.get_province(&id)
                        && prov.is_habitable()
                    {
                        primary_color.copy_from_slice(&UNOWNED);
                        secondary_color.copy_from_slice(&UNOWNED);
                    }
                }
            }

            MapPayloadKind::Development => {
                let min_color = [152., 25., 25.];
                let diff_color = [25. - 152., 237. - 25., 169. - 25.];

                let max_dev = provs
                    .iter()
                    .filter(|(_, _, include)| *include)
                    .map(|(_id, prov, _)| prov.base_manpower + prov.base_production + prov.base_tax)
                    .max_by(|a, b| a.total_cmp(b))
                    .unwrap_or(0.0);
                let max_dev = max_dev.clamp(10.0, 50.0);

                for &(&id, prov, _) in &provs {
                    let offset = color_index[usize::from(id.as_u16())] as usize * 4;
                    let primary_color = &mut primary[offset..offset + 4];
                    let secondary_color = &mut secondary[offset..offset + 4];

                    primary_color.copy_from_slice(&WASTELAND);
                    secondary_color.copy_from_slice(&WASTELAND);

                    if prov.owner.is_some() {
                        primary_color.copy_from_slice(&UNKNOWN);
                        secondary_color.copy_from_slice(&UNKNOWN);

                        let prov_dev = prov.base_tax + prov.base_manpower + prov.base_production;
                        let ratio = prov_dev.min(max_dev) / max_dev;
                        let color = [
                            (min_color[0] + ratio * diff_color[0]).round() as u8,
                            (min_color[1] + ratio * diff_color[1]).round() as u8,
                            (min_color[2] + ratio * diff_color[2]).round() as u8,
                        ];

                        primary_color[..3].copy_from_slice(&color);
                        secondary_color[..3].copy_from_slice(&color);
                    } else if let Some(prov) = self.game.get_province(&id)
                        && prov.is_habitable()
                    {
                        primary_color.copy_from_slice(&UNOWNED);
                        secondary_color.copy_from_slice(&UNOWNED);
                    }
                }
            }

            MapPayloadKind::Battles => {
                let mut timelapse = BattleTimelapse::new(self);
                let final_date = self.query.save().meta.date;
                let prep_date = final_date
                    .add_days(-365)
                    .max(self.query.save().game.start_date);
                let _ = timelapse.advance_to(self, prep_date);
                return timelapse.advance_to(self, final_date);
            }

            MapPayloadKind::Technology => {
                let min_color = [152., 25., 25.];
                let diff_color = [25. - 152., 237. - 25., 169. - 25.];

                let max_tech = self
                    .query
                    .countries()
                    .map(|x| x.country)
                    .filter(|x| x.num_of_cities > 0)
                    .map(|x| {
                        i16::from(x.technology.adm_tech)
                            + i16::from(x.technology.dip_tech)
                            + i16::from(x.technology.mil_tech)
                    })
                    .max()
                    .unwrap_or(15);

                let min_tech = max_tech - 15;

                for &(&id, prov, _) in &provs {
                    let offset = color_index[usize::from(id.as_u16())] as usize * 4;
                    let primary_color = &mut primary[offset..offset + 4];
                    let secondary_color = &mut secondary[offset..offset + 4];

                    primary_color.copy_from_slice(&WASTELAND);
                    secondary_color.copy_from_slice(&WASTELAND);

                    if let Some(owner) = prov.owner.as_ref() {
                        primary_color.copy_from_slice(&UNKNOWN);
                        secondary_color.copy_from_slice(&UNKNOWN);

                        let owner = if let Some(c) = self.query.country(owner) {
                            c
                        } else {
                            continue;
                        };

                        let c_tech = i16::from(owner.technology.adm_tech)
                            + i16::from(owner.technology.dip_tech)
                            + i16::from(owner.technology.mil_tech);
                        let c_tech = c_tech.max(min_tech);
                        let ratio = ((c_tech - min_tech) as f64) / ((max_tech - min_tech) as f64);
                        let color = [
                            (min_color[0] + ratio * diff_color[0]).round() as u8,
                            (min_color[1] + ratio * diff_color[1]).round() as u8,
                            (min_color[2] + ratio * diff_color[2]).round() as u8,
                        ];

                        primary_color[..3].copy_from_slice(&color);
                        secondary_color[..3].copy_from_slice(&color);
                    } else if let Some(prov) = self.game.get_province(&id)
                        && prov.is_habitable()
                    {
                        primary_color.copy_from_slice(&UNOWNED);
                        secondary_color.copy_from_slice(&UNOWNED);
                    }
                }
            }
        }

        let left_out = provs
            .iter()
            .filter(|(_, prov, include)| !include && prov.owner.is_some());
        for (id, _, _) in left_out {
            let alpha = usize::from(color_index[usize::from(id.as_u16())]) * 4 + 3;
            primary[alpha] = DIMMED_ALPHA;
            secondary[alpha] = DIMMED_ALPHA;
        }

        if !matches!(payload.kind, MapPayloadKind::Political) {
            result.resize(result_len * 3, 0);
            let country = &mut result[result_len * 2..];
            for &(&id, prov, _) in &provs {
                let is_habitable = || {
                    self.game
                        .get_province(&id)
                        .is_some_and(|x| x.is_habitable())
                };
                let color = match prov.owner.as_ref() {
                    Some(owner) => self.query.country(owner).map_or(UNKNOWN, |x| {
                        let c = &x.colors.map_color;
                        [c[0], c[1], c[2], 255]
                    }),
                    None if is_habitable() => UNOWNED,
                    None => WASTELAND,
                };
                let offset = usize::from(color_index[usize::from(id.as_u16())]) * 4;
                country[offset..offset + 4].copy_from_slice(&color);
            }
        }

        result
    }
}
