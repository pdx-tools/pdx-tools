use super::{
    ActiveWarParticipant, CountryActiveWar, CountryAdvisors, CountryArmedForces, CountryCulture,
    CountryDetails, CountryHistory, CountryHistoryEvent, CountryHistoryEventKind,
    CountryHistoryLeader, CountryHistoryMonarch, CountryLeader, CountryMonarch, CountryReligions,
    CountryStateDetails, DecisionCount, DiplomacyEntry, DiplomacyKind, Estate, FailedHeir,
    GovernmentStrength, GreatAdvisor, InfluenceModifier, LandUnitStrength, LocalizedObj,
    MonarchKind, ProgressDate, ProvinceConquer, ProvinceGc, RulerRegency, RunningMonarch,
    SaveFileImpl, WarBattles, WarOverview, WarParticipant,
};
use crate::savefile::{
    BattleGroundProvince, CountryHistoryYear, CountryMana, CountryReligion, CultureTolerance,
    MonarchStats, RebelReligion, WarEnd, WarStart, hex_color,
};
use eu4game::{ProvinceExt, SaveGameQuery};
use eu4save::{
    CountryTag, Eu4Date, PdsDate, ProvinceId,
    models::{Country, CountryEvent, Leader, LeaderKind, Monarch, Province},
    query::{NationEvents, ProvinceOwnerChange, SaveCountry},
};
use std::collections::{HashMap, HashSet};

impl SaveFileImpl {
    pub fn get_country(&self, tag: String) -> CountryDetails {
        let country_tag = tag
            .parse::<CountryTag>()
            .expect("Country tags should only be strings");
        let save_country = self
            .query
            .save_country(&country_tag)
            .expect("Country to exist");
        self.get_country_details(save_country)
    }

    pub fn get_country_details(&self, save_country: SaveCountry) -> CountryDetails {
        let country_tag = save_country.tag;
        let country = save_country.country;
        let ruler = country
            .history
            .events
            .iter()
            .filter_map(|(date, event)| event.as_monarch().map(|x| (date, event, x)))
            .find(|(_date, _event, x)| {
                country
                    .monarch
                    .as_ref()
                    .is_none_or(|ruler| ruler.id == x.id.id)
            })
            .map(|(ascended, event, x)| CountryMonarch {
                name: x.name.clone(),
                ascended: *ascended,
                reign_years: ascended.days_until(&self.query.save().meta.date) / 365,
                age: x.birth_date.days_until(&self.query.save().meta.date) / 365,
                culture: x
                    .culture
                    .as_ref()
                    .map(|x| self.game.localize(x).unwrap_or(x))
                    .map(String::from)
                    .unwrap_or_else(|| String::from("unknown")),
                religion: x
                    .religion
                    .clone()
                    .unwrap_or_else(|| String::from("unknown")),
                personalities: x
                    .personalities
                    .iter()
                    .map(|(personality, _)| LocalizedObj {
                        id: personality.clone(),
                        name: self.game.localize_personality(personality),
                    })
                    .collect(),
                adm: x.adm as u16,
                dip: x.dip as u16,
                mil: x.mil as u16,
                // The ruler's first entry may be from before they ruled, but
                // it is a snapshot of their latest state, which is current.
                regency: ruler_regency(
                    x,
                    matches!(
                        event,
                        CountryEvent::Queen(_) | CountryEvent::MonarchConsort(_)
                    ),
                ),
            })
            .unwrap_or_else(|| CountryMonarch {
                name: "Interregnum".to_string(),
                ascended: Eu4Date::from_ymd(1, 1, 1),
                reign_years: 0,
                age: 0,
                personalities: Vec::new(),
                culture: String::from("unknown"),
                religion: String::from("unknown"),
                adm: 0,
                dip: 0,
                mil: 0,
                regency: None,
            });

        let religion = country
            .religion
            .as_ref()
            .map(|x| {
                self.game
                    .religion(x)
                    .map(|r| String::from(r.name))
                    .unwrap_or_else(|| String::from(x))
            })
            .unwrap_or_else(|| String::from("noreligion"));

        let primary_culture = country
            .primary_culture
            .clone()
            .unwrap_or_else(|| String::from("noculture"));

        let active_wars = self
            .query
            .save()
            .game
            .active_wars
            .iter()
            .map(WarOverview::from)
            .filter(|war| war.participants.iter().any(|x| x.tag == country_tag))
            .map(|x| self.war_info(&x))
            .filter(|war| {
                war.attackers
                    .members
                    .iter()
                    .chain(war.defenders.members.iter())
                    .find(|x| x.country.tag == country_tag)
                    .is_some_and(|x| x.exited.is_none())
            })
            .map(|war| {
                let attackers = war
                    .attackers
                    .members
                    .into_iter()
                    .filter_map(|part| {
                        let country = self.query.country(&part.country.tag)?;
                        Some(self.active_war_participant(part, country))
                    })
                    .collect::<Vec<_>>();

                let defenders = war
                    .defenders
                    .members
                    .into_iter()
                    .filter_map(|part| {
                        let country = self.query.country(&part.country.tag)?;
                        Some(self.active_war_participant(part, country))
                    })
                    .collect::<Vec<_>>();

                CountryActiveWar {
                    name: war.name,
                    start_date: war.start_date,
                    days: war.days,
                    attackers,
                    defenders,
                }
            })
            .collect::<Vec<_>>();

        let mut building_count = HashMap::new();
        let prov_buildings = self
            .query
            .save()
            .game
            .provinces
            .values()
            .filter(|prov| prov.owner.as_ref() == Some(&country_tag))
            .flat_map(|x| x.buildings.keys());
        for building in prov_buildings {
            *building_count.entry(building).or_default() += 1
        }

        let mut investment_count: HashMap<&String, i32> = HashMap::new();
        let investments = self
            .query
            .save()
            .game
            .map_area_data
            .values()
            .flat_map(|x| x.investments.iter())
            .filter(|x| x.tag == country_tag)
            .flat_map(|x| x.investments.iter());
        for investment in investments {
            *investment_count.entry(investment).or_default() += 1;
        }

        let invests = investment_count.iter().map(|(investment, count)| {
            let key = self.game.localize_trade_company(investment);
            let key = format!("TC {}", key);
            (key, *count)
        });

        let buildings: HashMap<_, _> = building_count
            .iter()
            .map(|(building, count)| {
                let key = self
                    .game
                    .localize_building(building)
                    .unwrap_or(building)
                    .to_string();
                (key, *count)
            })
            .chain(invests)
            .collect();

        let loans = country.loans.len();
        let debt = country.loans.iter().map(|x| x.amount).sum();
        let ideas = country
            .active_idea_groups
            .iter()
            .map(|(name, v)| (name.clone(), i32::from(*v)))
            .collect();

        let inheritance = self.query.inherit(&save_country);

        let diplomacy = &self.query.save().game.diplomacy;
        let mut diplomacy_entries = Vec::new();

        let dependencies = diplomacy
            .dependencies
            .iter()
            .filter(|x| x.first == country_tag || x.second == country_tag)
            .map(|x| {
                let kind = if x.subject_type == "personal_union" && x.first == country_tag {
                    DiplomacyKind::JuniorPartner {
                        pu_inheritance_value: self
                            .query
                            .save_country(&x.second)
                            .map(|x| self.query.inherit(&x).pu_inheritance_value)
                            .unwrap_or_default(),
                    }
                } else {
                    DiplomacyKind::Dependency {
                        subject_type: x.subject_type.clone(),
                    }
                };

                DiplomacyEntry {
                    first: self.localize_tag(x.first),
                    second: self.localize_tag(x.second),
                    start_date: x.start_date,
                    data: kind,
                }
            });

        diplomacy_entries.extend(dependencies);

        let alliances = diplomacy
            .alliances
            .iter()
            .filter(|x| x.first == country_tag || x.second == country_tag)
            .map(|x| DiplomacyEntry {
                first: self.localize_tag(x.first),
                second: self.localize_tag(x.second),
                start_date: x.start_date,
                data: DiplomacyKind::Alliance,
            });
        diplomacy_entries.extend(alliances);

        let royal_marriages = diplomacy
            .royal_marriages
            .iter()
            .filter(|x| x.first == country_tag || x.second == country_tag)
            .map(|x| DiplomacyEntry {
                first: self.localize_tag(x.first),
                second: self.localize_tag(x.second),
                start_date: x.start_date,
                data: DiplomacyKind::RoyalMarriage,
            });
        diplomacy_entries.extend(royal_marriages);

        let warnings = diplomacy
            .warnings
            .iter()
            .filter(|x| x.first == country_tag || x.second == country_tag)
            .map(|x| DiplomacyEntry {
                first: self.localize_tag(x.first),
                second: self.localize_tag(x.second),
                start_date: x.start_date,
                data: DiplomacyKind::Warning,
            });
        diplomacy_entries.extend(warnings);

        let subsidies = diplomacy
            .subsidies
            .iter()
            .filter(|x| x.first == country_tag || x.second == country_tag)
            .map(|x| DiplomacyEntry {
                first: self.localize_tag(x.first),
                second: self.localize_tag(x.second),
                start_date: x.start_date,
                data: DiplomacyKind::Subsidy {
                    amount: x.amount,
                    duration: x.duration,
                    total: x.start_date.map(|start| {
                        let end = self.query.save().meta.date;
                        let result = (i64::from(end.year()) * 12 + i64::from(end.month()))
                            - (i64::from(start.year()) * 12 + i64::from(start.month()));
                        result as f32 * x.amount
                    }),
                },
            });
        diplomacy_entries.extend(subsidies);

        let war_reparations = diplomacy
            .war_reparations
            .iter()
            .filter(|x| x.first == country_tag || x.second == country_tag)
            .map(|x| DiplomacyEntry {
                first: self.localize_tag(x.first),
                second: self.localize_tag(x.second),
                start_date: x.start_date,
                data: DiplomacyKind::Reparations {
                    end_date: x.end_date,
                },
            });
        diplomacy_entries.extend(war_reparations);

        let transfer_trade_powers = diplomacy
            .transfer_trade_powers
            .iter()
            .filter(|x| x.first == country_tag || x.second == country_tag)
            .map(|x| DiplomacyEntry {
                first: self.localize_tag(x.first),
                second: self.localize_tag(x.second),
                start_date: x.start_date,
                data: DiplomacyKind::TransferTrade,
            });
        diplomacy_entries.extend(transfer_trade_powers);

        let steer_trades = diplomacy
            .steer_trades
            .iter()
            .filter(|x| x.first == country_tag || x.second == country_tag)
            .map(|x| DiplomacyEntry {
                first: self.localize_tag(x.first),
                second: self.localize_tag(x.second),
                start_date: x.start_date,
                data: DiplomacyKind::SteerTrade,
            });
        diplomacy_entries.extend(steer_trades);

        let government_strength = match (
            country.legitimacy,
            country.republican_tradition,
            country.devotion,
            country.meritocracy,
            country.horde_unity,
        ) {
            (value, _, _, _, _) if value > 0.0 => GovernmentStrength::Legitimacy { value },
            (_, value, _, _, _) if value > 0.0 => GovernmentStrength::Republic { value },
            (_, _, value, _, _) if value > 0.0 => GovernmentStrength::Devotion { value },
            (_, _, _, value, _) if value > 0.0 => GovernmentStrength::Meritocracy { value },
            (_, _, _, _, value) if value > 0.0 => GovernmentStrength::Horde { value },
            _ => GovernmentStrength::Native,
        };

        let save_game_query = SaveGameQuery::new(&self.query, &self.game);
        CountryDetails {
            id: save_country.id,
            tag: country_tag,
            name: save_game_query.localize_country(&country_tag),
            ruler,
            base_tax: country.base_tax,
            development: country.development,
            raw_development: country.raw_development,
            prestige: country.prestige,
            stability: country.stability,
            treasury: country.treasury,
            inflation: country.inflation,
            corruption: country.corruption,
            overextension: country.overextension,
            innovativeness: country.innovativeness,
            technology: country.technology.clone(),
            num_cities: country.num_of_cities,
            ideas,
            primary_culture,
            religion,
            loans,
            debt,
            adm_mana: country.powers[0],
            dip_mana: country.powers[1],
            mil_mana: country.powers[2],
            income: self.query.country_income_breakdown(country),
            expenses: self.query.country_expense_breakdown(country),
            ytd_income: self.query.country_ytd_income_breakdown(country),
            ytd_expenses: self.query.country_ytd_expense_breakdown(country),
            last_year_income: self.query.country_last_year_income_breakdown(country),
            last_year_expenses: self.query.country_last_year_expense_breakdown(country),
            total_expenses: self.query.country_total_expense_breakdown(country),
            building_count: buildings,
            inheritance,
            diplomacy: diplomacy_entries,
            armed_forces: self.armed_forces(country),
            manpower: country.manpower,
            max_manpower: country.max_manpower,
            professionalism: country.army_professionalism,
            army_tradition: country.army_tradition,
            navy_tradition: country.navy_tradition,
            power_projection: country.current_power_projection,
            religious_unity: country.religious_unity,
            mercantilism: country.mercantilism,
            absolutism: country.absolutism,
            splendor: country.splendor,
            merchants: country.merchants.envoys.len(),
            diplomats: country.diplomats.envoys.len(),
            colonists: country.colonists.envoys.len(),
            missionaries: country.missionaries.envoys.len(),
            government_strength,
            national_focus: country.national_focus.clone(),
            active_wars,
        }
    }

    fn active_war_participant(
        &self,
        part: WarParticipant,
        country: &Country,
    ) -> ActiveWarParticipant {
        let debt = country.loans.iter().map(|x| x.amount).sum::<i32>();

        let income = self.query.country_income_breakdown(country);
        let expenses = self.query.country_expense_breakdown(country);

        ActiveWarParticipant {
            armed_forces: self.armed_forces(country),
            treasury: country.treasury,
            debt,
            income,
            expenses,
            participant: part,
            manpower: country.manpower,
            war_exhaustion: country.war_exhaustion,
            professionalism: country.army_professionalism,
            army_tradition: country.army_tradition,
            navy_tradition: country.navy_tradition,
            mil_tech: country.technology.mil_tech,
        }
    }

    pub(crate) fn armed_forces(&self, country: &Country) -> CountryArmedForces {
        let game_land_units: HashMap<_, _> =
            self.game.land_units().map(|x| (x.name, x.kind)).collect();
        let units = country
            .armies
            .iter()
            .filter(|x| x.mercenary_company.is_none())
            .flat_map(|x| x.regiments.iter())
            .filter_map(|x| game_land_units.get(x._type.as_str()).map(|unit| (unit, x)));

        let mut infantry = LandUnitStrength::default();
        let mut cavalry = LandUnitStrength::default();
        let mut artillery = LandUnitStrength::default();
        let mut max_land_morale = 0.0f32;

        for (unit, regiment) in units {
            max_land_morale = max_land_morale.max(regiment.morale);

            match unit {
                eu4game::game::LandUnitKind::Infantry => {
                    infantry.count += 1;
                    infantry.strength += regiment.strength;
                }
                eu4game::game::LandUnitKind::Cavalry => {
                    cavalry.count += 1;
                    cavalry.strength += regiment.strength;
                }
                eu4game::game::LandUnitKind::Artillery => {
                    artillery.count += 1;
                    artillery.strength += regiment.strength;
                }
            }
        }

        let mercs = country
            .armies
            .iter()
            .filter(|x| x.mercenary_company.is_some());
        let mut mercenaries = LandUnitStrength::default();
        for merc in mercs.flat_map(|x| x.regiments.iter()) {
            mercenaries.count += 1;
            mercenaries.strength += merc.strength;
        }

        let game_naval_units: HashMap<_, _> =
            self.game.naval_units().map(|x| (x.name, x.kind)).collect();
        let ships = country
            .navies
            .iter()
            .flat_map(|x| x.ships.iter())
            .filter_map(|x| game_naval_units.get(x._type.as_str()).map(|unit| (unit, x)));

        let mut heavy_ship = 0;
        let mut light_ship = 0;
        let mut galley = 0;
        let mut transport = 0;
        let mut max_naval_morale = 0.0f32;

        for (unit, regiment) in ships {
            // Flagships often have boosted morale, so skip them for morale calculations
            if regiment.flagship.is_none() {
                max_naval_morale = max_naval_morale.max(regiment.morale);
            }

            match unit {
                eu4game::game::NavalUnitKind::HeavyShip => heavy_ship += 1,
                eu4game::game::NavalUnitKind::LightShip => light_ship += 1,
                eu4game::game::NavalUnitKind::Galley => galley += 1,
                eu4game::game::NavalUnitKind::Transport => transport += 1,
            }
        }

        // Using unit morale as an approximation for total morale is fraught
        // with edge cases. The biggest is unit morale may not reflect land
        // maintenance costs which takes at least a month tick to update. We at
        // least try and mitigate the harm by checking if the morale is at the
        // minimum value so we can communicate to the user we gave up on the
        // calculation.

        // Minimum morale should be 0.51, but we use 0.52 for a bit of leeway.
        const MIN_MORALE: f32 = 0.52;
        let max_land_morale = if max_land_morale <= MIN_MORALE {
            None
        } else {
            Some(max_land_morale)
        };

        // Same thing for naval morale
        let max_naval_morale = if max_naval_morale <= MIN_MORALE {
            None
        } else {
            Some(max_naval_morale)
        };

        let (best_general, best_admiral) = country_best_leaders(country);

        let reinforcements_needed = (infantry.count as f32 - infantry.strength)
            + (cavalry.count as f32 - cavalry.strength)
            + (artillery.count as f32 - artillery.strength);

        let net_manpower = country.manpower - reinforcements_needed;
        let max_manpower = country.max_manpower;

        CountryArmedForces {
            best_admiral: best_admiral.cloned(),
            best_general: best_general.cloned(),
            infantry_units: infantry,
            cavalry_units: cavalry,
            artillery_units: artillery,
            mercenary_units: mercenaries,
            heavy_ship_units: heavy_ship,
            light_ship_units: light_ship,
            galley_units: galley,
            transport_units: transport,
            net_manpower,
            max_manpower,
            land_morale: max_land_morale,
            naval_morale: max_naval_morale,
        }
    }

    pub fn get_country_rulers(&self, tag: &str) -> Vec<RunningMonarch> {
        let tag = tag.parse::<CountryTag>().unwrap();
        let country = self.query.country(&tag).unwrap();

        let monarch_ids = country
            .previous_monarchs
            .iter()
            .map(|x| x.id)
            .chain(country.monarch.as_ref().map(|x| x.id).iter().copied())
            .collect::<HashSet<_>>();

        let mut prev: Option<(&Eu4Date, RunningMonarch)> = None;
        let mut failed_heirs = Vec::new();
        let mut result = Vec::new();

        let mut total_adm = 0;
        let mut total_dip = 0;
        let mut total_mil = 0;
        let mut total_month_adm = 0;
        let mut total_month_dip = 0;
        let mut total_month_mil = 0;
        let mut total_months = 0;

        for (date, event) in &country.history.events {
            // we exclude heirs and queens (before they've become monarch heirs and monarch consorts)
            match event {
                CountryEvent::Monarch(x)
                | CountryEvent::MonarchHeir(x)
                | CountryEvent::MonarchConsort(x) => {
                    if monarch_ids.contains(&x.id.id) {
                        if let Some((prev_start_date, prev_monarch)) = prev.take() {
                            let death_date = *date;

                            let months = (i32::from(death_date.year()) * 12
                                + i32::from(death_date.month()))
                                - (i32::from(prev_start_date.year()) * 12
                                    + i32::from(prev_start_date.month()));

                            if *date > self.query.save().game.start_date {
                                total_months += months;
                                total_adm += prev_monarch.adm;
                                total_dip += prev_monarch.dip;
                                total_mil += prev_monarch.mil;
                                total_month_adm += months * i32::from(prev_monarch.adm);
                                total_month_dip += months * i32::from(prev_monarch.dip);
                                total_month_mil += months * i32::from(prev_monarch.mil);

                                let rulers = f64::from(result.len() as u32 + 1);
                                let avg_adm = f64::from(total_adm) / rulers;
                                let avg_dip = f64::from(total_dip) / rulers;
                                let avg_mil = f64::from(total_mil) / rulers;
                                let add_monarch = RunningMonarch {
                                    reign: months,
                                    end: Some(date.iso_8601().to_string()),
                                    avg_adm,
                                    avg_dip,
                                    avg_mil,
                                    avg_dur_adm: reign_weighted_average(
                                        total_month_adm,
                                        total_months,
                                        avg_adm,
                                    ),
                                    avg_dur_dip: reign_weighted_average(
                                        total_month_dip,
                                        total_months,
                                        avg_dip,
                                    ),
                                    avg_dur_mil: reign_weighted_average(
                                        total_month_mil,
                                        total_months,
                                        avg_mil,
                                    ),
                                    ..prev_monarch
                                };
                                result.push(add_monarch);
                            }
                        }

                        let start_date = date.max(&self.query.save().game.start_date);

                        let tmp_monarch = RunningMonarch {
                            name: x.name.clone(),
                            start: start_date.iso_8601().to_string(),
                            country: self.localize_tag(x.country),
                            end: None,
                            personalities: x
                                .personalities
                                .iter()
                                .map(|(personality, _)| LocalizedObj {
                                    id: personality.clone(),
                                    name: self.game.localize_personality(personality),
                                })
                                .collect(),
                            failed_heirs: failed_heirs.clone(),
                            adm: x.adm as u16,
                            dip: x.dip as u16,
                            mil: x.mil as u16,
                            avg_adm: 0.0,
                            avg_dip: 0.0,
                            avg_mil: 0.0,
                            avg_dur_adm: 0.0,
                            avg_dur_dip: 0.0,
                            avg_dur_mil: 0.0,
                            reign: 0,
                            regency: ruler_regency(
                                x,
                                matches!(event, CountryEvent::MonarchConsort(_)),
                            ),
                        };

                        prev = Some((date, tmp_monarch));
                        failed_heirs.clear();
                    }
                }
                CountryEvent::Heir(heir) if !monarch_ids.contains(&heir.id.id) => {
                    failed_heirs.push(FailedHeir {
                        name: heir.name.clone(),
                        country: self.localize_tag(heir.country),
                        birth: heir.birth_date.iso_8601().to_string(),
                        personalities: heir
                            .personalities
                            .iter()
                            .map(|(personality, _)| LocalizedObj {
                                id: personality.clone(),
                                name: self.game.localize_personality(personality),
                            })
                            .collect(),
                        adm: heir.adm as u16,
                        dip: heir.dip as u16,
                        mil: heir.mil as u16,
                    });
                }
                _ => {}
            }
        }

        if let Some((prev_start_date, prev_monarch)) = prev.take() {
            let date = self.query.save().meta.date;
            let months = (i32::from(date.year()) * 12 + i32::from(date.month()))
                - (i32::from(prev_start_date.year()) * 12 + i32::from(prev_start_date.month()));

            if date >= self.query.save().game.start_date {
                total_months += months;
                total_adm += prev_monarch.adm;
                total_dip += prev_monarch.dip;
                total_mil += prev_monarch.mil;
                total_month_adm += months * i32::from(prev_monarch.adm);
                total_month_dip += months * i32::from(prev_monarch.dip);
                total_month_mil += months * i32::from(prev_monarch.mil);

                let rulers = f64::from(result.len() as u32 + 1);
                let avg_adm = f64::from(total_adm) / rulers;
                let avg_dip = f64::from(total_dip) / rulers;
                let avg_mil = f64::from(total_mil) / rulers;
                let add_monarch = RunningMonarch {
                    reign: months,
                    end: None,
                    avg_adm,
                    avg_dip,
                    avg_mil,
                    avg_dur_adm: reign_weighted_average(total_month_adm, total_months, avg_adm),
                    avg_dur_dip: reign_weighted_average(total_month_dip, total_months, avg_dip),
                    avg_dur_mil: reign_weighted_average(total_month_mil, total_months, avg_mil),
                    ..prev_monarch
                };
                result.push(add_monarch);
            }
        }

        result
    }

    pub fn get_country_advisors(&self, tag: &str) -> CountryAdvisors {
        let tag = tag.parse::<CountryTag>().unwrap();
        let country = self.query.country(&tag).unwrap();

        let radical_reforms = country
            .flags
            .iter()
            .find(|(flag, _)| flag == "radical_mercantilist_reforms")
            .map(|(_, date)| *date);

        let mut great_advisors = Vec::new();
        for advisor_id in self.game.advisor_ids() {
            let advisor_name = self.game.localize_advisor(advisor_id);
            let trigger_date = country.flags.iter().find_map(|(flag, date)| {
                if flag == advisor_id {
                    Some(*date)
                } else {
                    None
                }
            });

            great_advisors.push(GreatAdvisor {
                occupation: LocalizedObj {
                    id: String::from(advisor_id),
                    name: advisor_name,
                },
                trigger_date,
            })
        }

        great_advisors.sort_unstable_by(|a, b| a.occupation.name.cmp(&b.occupation.name));
        CountryAdvisors {
            radical_reforms,
            great_advisors,
        }
    }

    pub fn get_country_province_religion(&self, tag: &str) -> CountryReligions {
        let tag = tag.parse::<CountryTag>().unwrap();

        let state_religion = self
            .query
            .country(&tag)
            .and_then(|x| x.religion.as_ref())
            .and_then(|x| self.game.religion(x));

        let allowed_conversions = state_religion
            .as_ref()
            .map(|x| {
                x.allowed_conversions
                    .iter()
                    .filter_map(|r| self.game.religion(r))
                    .map(|r| LocalizedObj {
                        id: String::from(r.id),
                        name: String::from(r.name),
                    })
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        let owned_provinces = self
            .query
            .save()
            .game
            .provinces
            .values()
            .filter(|x| x.owner.as_ref() == Some(&tag))
            .filter_map(|x| x.religion.as_ref().map(|r| (x, r)));

        #[derive(Default)]
        struct ProvinceCount {
            count: usize,
            development: f32,
            exploitable: usize,
        }

        let mut province_counts: HashMap<_, ProvinceCount> = HashMap::new();
        for (prov, religion) in owned_provinces {
            let entry = province_counts.entry(religion).or_default();
            entry.count += 1;
            entry.development += prov.base_manpower + prov.base_production + prov.base_tax;
            entry.exploitable += prov.exploitable(self.query.save().meta.date) as usize;
        }

        let mut total_provinces = 0;
        let mut total_development = 0.0;
        for tally in province_counts.values() {
            total_provinces += tally.count;
            total_development += f64::from(tally.development);
        }

        let mut result = Vec::with_capacity(province_counts.len());
        for (religion_id, tally) in province_counts {
            let religion = self.game.religion(religion_id);
            let color = religion.as_ref().map(|x| x.color).unwrap_or_default();
            let name = religion
                .as_ref()
                .map(|x| String::from(x.name))
                .unwrap_or_else(|| String::from(religion_id));

            result.push(CountryReligion {
                index: religion.as_ref().map(|x| x.index),
                id: String::from(religion_id),
                name,
                color: hex_color(color),
                provinces: tally.count,
                provinces_percent: (tally.count as f64) / (total_provinces as f64) * 100.0,
                development: tally.development,
                development_percent: f64::from(tally.development) / total_development * 100.0,
                exploitable: tally.exploitable,
                force_convert_on_break: religion.as_ref().map(|x| x.force_convert_on_break),
                negotiate_convert_on_dominant_religion: religion
                    .as_ref()
                    .map(|x| x.negotiate_convert_on_dominant_religion),
            })
        }

        result.sort_unstable_by(|a, b| a.name.cmp(&b.name));

        let all_religions: HashSet<_> = result.iter().map(|x| &x.id).collect();
        let direct_religions: HashSet<_> = allowed_conversions.iter().map(|x| &x.id).collect();

        let rebel = all_religions
            .difference(&direct_religions)
            .filter(|x| {
                state_religion
                    .as_ref().is_some_and(|r| r.id != x.as_str())
            })
            .filter_map(|x| result.iter().find(|r| x == &&r.id))
            .max_by(|a, b| a.development.total_cmp(&b.development))
            .map(|leader| {
                let most_popular = result
                    .iter()
                    .max_by(|a, b| {
                        a.development
                            .total_cmp(&b.development)
                            .then_with(|| a.index.cmp(&b.index).reverse())
                    })
                    .unwrap();

                let more_popular = result
                    .iter()
                    .filter(|x| x.id != leader.id && (x.development > leader.development || (x.development == leader.development && x.index.is_none_or(|a| leader.index.is_none_or(|b| a < b)))))
                    .cloned()
                    .collect::<Vec<_>>();

                let plurality_offset = if matches!((leader.index, most_popular.index), (Some(x), Some(y)) if x <= y) {
                    0f32
                } else {
                    1f32
                };

                let until_plurality = most_popular.development - leader.development + plurality_offset;
                RebelReligion {
                    religion: leader.clone(),
                    until_plurality,
                    more_popular,
                }
            });

        CountryReligions {
            allowed_conversions,
            religions: result,
            rebel,
        }
    }

    pub fn get_country_province_culture(&self, tag: &str) -> Vec<CountryCulture> {
        let tag = tag.parse::<CountryTag>().unwrap();

        let mut culture_to_group = HashMap::new();
        for culture_group in self.game.culture_groups() {
            for culture in culture_group.list {
                culture_to_group.insert(culture, culture_group.key);
            }
        }

        let country = self.query.country(&tag);
        let accepted_cultures = if let Some(country) = country {
            let mut accepted_cultures = country.accepted_cultures.clone();
            if country.government_rank >= 3 {
                let cultural_union = country
                    .primary_culture
                    .as_ref()
                    .and_then(|culture: &String| culture_to_group.get(culture.as_str()))
                    .and_then(|group| self.game.culture_group_cultures(group))
                    .into_iter()
                    .flatten()
                    .map(String::from);
                accepted_cultures.extend(cultural_union);
            }
            accepted_cultures
        } else {
            Vec::new()
        };

        let primary_culture = country.and_then(|x| x.primary_culture.as_ref());

        let stated: HashSet<_> = self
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
            .filter(|&(_area, &owner)| owner == tag)
            .filter_map(|(area, _)| self.game.area_provinces(area))
            .flatten()
            .collect::<HashSet<_>>();

        let owned_provinces = self
            .query
            .save()
            .game
            .provinces
            .iter()
            .filter(|(_, prov)| prov.owner.as_ref() == Some(&tag))
            .filter_map(|(id, prov)| prov.culture.as_ref().map(|r| (id, prov, r)));

        #[derive(Default)]
        struct ProvinceCount {
            count: usize,
            development: f32,

            stated_core: usize,
            stated_core_development: f32,

            conversion: usize,
            conversion_development: f32,
        }

        let mut province_counts: HashMap<_, ProvinceCount> = HashMap::new();
        for (id, prov, culture) in owned_provinces {
            let entry = province_counts.entry(culture).or_default();
            let dev = prov.base_manpower + prov.base_production + prov.base_tax;
            entry.count += 1;
            entry.development += dev;

            // Only check if stated for culture shifting even though the wiki
            // says "Any accepted culture that has at least 50% of the
            // development of the country’s state cores". Per lambda.
            if stated.contains(id) {
                entry.stated_core += 1;
                entry.stated_core_development += dev;
            }

            if let Some(x) = prov.change_culture_construction.as_ref() {
                let entry = province_counts.entry(&x.culture).or_default();
                entry.conversion += 1;
                entry.conversion_development += dev;
            }
        }

        let mut total_provinces = 0;
        let mut total_development = 0.0;
        let mut total_stated_provs = 0;
        let mut total_stated_provs_development = 0.0;
        for tally in province_counts.values() {
            total_provinces += tally.count;
            total_development += f64::from(tally.development);
            total_stated_provs += tally.stated_core;
            total_stated_provs_development += f64::from(tally.stated_core_development);
        }

        // A country whose provinces are all territories has no state cores,
        // so its cultures' stated tallies are zero. Divide them by one
        // rather than by the empty totals.
        if total_stated_provs == 0 {
            total_stated_provs = 1;
            total_stated_provs_development = 1.0;
        }

        let mut result = Vec::with_capacity(province_counts.len());
        for (culture_id, tally) in province_counts {
            let name = self
                .game
                .localize(culture_id)
                .map(String::from)
                .unwrap_or_else(|| culture_id.clone());

            let tolerance = if Some(culture_id) == primary_culture {
                CultureTolerance::Primary
            } else if accepted_cultures.contains(culture_id) {
                CultureTolerance::Accepted
            } else {
                CultureTolerance::None
            };

            result.push(CountryCulture {
                id: String::from(culture_id),
                name,
                group: culture_to_group
                    .get(culture_id.as_str())
                    .map(|&x| String::from(x)),
                tolerance,
                provinces: tally.count,
                provinces_percent: (tally.count as f64) / (total_provinces as f64) * 100.0,
                development: tally.development,
                development_percent: f64::from(tally.development) / total_development * 100.0,
                stated_provs: tally.stated_core,
                stated_provs_percent: (tally.stated_core as f64) / (total_stated_provs as f64)
                    * 100.0,
                stated_provs_development: tally.stated_core_development,
                stated_provs_development_percent: f64::from(tally.stated_core_development)
                    / total_stated_provs_development
                    * 100.0,
                conversions: tally.conversion,
                conversions_development: tally.conversion_development,
            })
        }

        result.sort_unstable_by(|a, b| a.name.cmp(&b.name));
        result
    }

    pub fn get_country_leaders(&self, tag: &str) -> Vec<CountryLeader> {
        let tag = tag.parse::<CountryTag>().unwrap();
        let country = self.query.country(&tag).unwrap();

        struct CountryLeaderRaw<'a> {
            leader: &'a Leader,
            monarch: Option<MonarchStats>,
        }

        let mut leaders: HashMap<u32, CountryLeaderRaw> = HashMap::new();
        for (_date, event) in &country.history.events {
            if let Some(monarch) = event.as_monarch() {
                if let Some(leader) = monarch.leader.as_ref()
                    && let Some(id) = leader.id.as_ref()
                {
                    leaders.insert(
                        id.id,
                        CountryLeaderRaw {
                            leader,
                            monarch: Some(MonarchStats {
                                adm: monarch.adm as u16,
                                dip: monarch.dip as u16,
                                mil: monarch.mil as u16,
                            }),
                        },
                    );
                }
            } else if let CountryEvent::Leader(leader) = event
                && let Some(id) = leader.id.as_ref()
            {
                leaders.insert(
                    id.id,
                    CountryLeaderRaw {
                        leader,
                        monarch: None,
                    },
                );
            }
        }

        let mut result: Vec<_> = leaders
            .into_iter()
            .map(|(id, x)| CountryLeader {
                id,
                name: x.leader.name.clone(),
                fire: x.leader.fire,
                shock: x.leader.shock,
                maneuver: x.leader.maneuver,
                siege: x.leader.siege,
                kind: x.leader.kind.clone(),
                active: x
                    .leader
                    .id
                    .as_ref()
                    .map(|x| country.leaders.iter().any(|y| x.id == y.id))
                    .unwrap_or(false),
                activation: x.leader.activation,
                personality: x
                    .leader
                    .personality
                    .as_ref()
                    .map(|personality| LocalizedObj {
                        id: personality.clone(),
                        name: self.game.localize_personality(personality),
                    }),
                monarch_stats: x.monarch,
            })
            .collect();

        // Sort so active is first and then activation date
        result.sort_unstable_by(|a, b| {
            b.active
                .cmp(&a.active)
                .then_with(|| b.activation.cmp(&b.activation))
                .then_with(|| a.name.cmp(&b.name))
        });

        result
    }

    pub fn get_country_states(&self, tag: &str) -> Vec<CountryStateDetails> {
        let tag = tag.parse::<CountryTag>().unwrap();
        let country = self.query.country(&tag).unwrap();
        let state_lookup = self.game.province_area_lookup();

        let owned_provinces = self
            .query
            .save()
            .game
            .provinces
            .iter()
            .filter(|(_, prov)| prov.owner.as_ref() == Some(&tag))
            .filter_map(|(id, prov)| state_lookup.get(id).map(|state| (id, prov, state)));

        let mut province_states: HashMap<&str, Vec<(ProvinceId, &Province)>> = HashMap::new();
        for (id, prov, state) in owned_provinces {
            let provs = province_states.entry(state).or_default();
            provs.push((*id, prov));
        }

        let has_administrative_efficiency = country
            .active_idea_groups
            .iter()
            .any(|(idea_group, progress)| idea_group == "infrastructure_ideas" && *progress >= 5);
        let administrative_efficiency_modifier = if has_administrative_efficiency {
            0.1
        } else {
            0.0
        };

        let mut result: Vec<_> = province_states
            .iter()
            .map(|(state, provinces)| {
                let name = self.game.localize(state).unwrap_or(state);

                let total_dev = provinces
                    .iter()
                    .map(|(_, prov)| prov.base_manpower + prov.base_production + prov.base_tax)
                    .sum();

                let is_pirate = country
                    .government
                    .as_ref()
                    .map(|x| {
                        x.reform_stack
                            .reforms
                            .iter()
                            .any(|y| y == "pirate_republic_reform")
                    })
                    .unwrap_or_default();

                let is_capital_state = provinces.iter().any(|(id, _)| id == &country.capital);

                let state_house_gc_state_modifier = provinces
                    .iter()
                    .filter(|(_, prov)| prov.buildings.contains_key("state_house"))
                    .filter_map(|(_, prov)| prov.trade_goods.as_deref())
                    .map(|trade_good| match trade_good {
                        "gems" | "paper" | "glass" => 0.4,
                        _ => 0.2,
                    })
                    .fold(0.0, f32::max);

                let country_state = self
                    .query
                    .save()
                    .game
                    .map_area_data
                    .get(*state)
                    .and_then(|x| x.state.as_ref())
                    .and_then(|x| x.country_states.iter().find(|c| c.country == tag));

                // Some provinces in the state don't have the same num_centralize_state.
                // It appears EU4 takes the max one when calculating gov cost.
                let centralized = provinces
                    .iter()
                    .map(|(_, prov)| prov.num_centralize_state)
                    .max()
                    .unwrap_or(0);

                let provinces_gc: Vec<_> = provinces
                    .iter()
                    .map(|(_, prov)| {
                        let dev = prov.base_manpower + prov.base_production + prov.base_tax;
                        let mut flat = 0.0;
                        let mut gc_modifier = if country_state.is_some() {
                            if prov.territorial_core.contains(&tag) {
                                0.5
                            } else {
                                1.0
                            }
                        } else {
                            0.25
                        };

                        gc_modifier -= state_house_gc_state_modifier;

                        if is_pirate {
                            gc_modifier += 0.75;
                        }

                        if is_capital_state {
                            gc_modifier -= 1.0;
                        }

                        if prov.active_trade_company {
                            gc_modifier += 0.25;
                        }

                        if prov.buildings.contains_key("courthouse") {
                            gc_modifier -= 0.25;
                        }

                        if prov.buildings.contains_key("town_hall") {
                            gc_modifier -= 0.5;
                        }

                        if prov.buildings.contains_key("state_house") {
                            match prov.trade_goods.as_deref() {
                                Some("paper" | "glass" | "gems") => {
                                    gc_modifier -= 0.3;
                                    flat -= 20.0;
                                }
                                _ => {
                                    gc_modifier -= 0.15;
                                    flat -= 10.0;
                                }
                            }
                        }

                        gc_modifier += 0.1 * prov.expand_infrastructure as f32;
                        gc_modifier -= administrative_efficiency_modifier;
                        gc_modifier -= 0.2 * centralized as f32;

                        let base = (dev * gc_modifier).max(dev * 0.01);
                        let base_if_centralized = (dev * (gc_modifier - 0.2)).max(dev * 0.01);

                        flat += 15.0 * (prov.expand_infrastructure as f32);

                        ProvinceGc {
                            name: prov.name.clone(),
                            gc: (base + flat).max(0.0),
                            gc_if_centralized: (base_if_centralized + flat).max(0.0),
                        }
                    })
                    .collect();

                let total_gc = provinces_gc.iter().map(|prov| prov.gc).sum();
                let total_gc_if_centralized =
                    provinces_gc.iter().map(|prov| prov.gc_if_centralized).sum();

                let centralizing = provinces
                    .iter()
                    .filter_map(|(_, prov)| {
                        prov.centralize_state_construction
                            .as_ref()
                            .map(|x| ProgressDate {
                                progress: x.progress,
                                date: x.date,
                            })
                    })
                    .next();

                let prosperity = country_state.map(|x| x.prosperity).unwrap_or_default();
                let has_devastation = provinces.iter().any(|(_, prov)| prov.devastation > 0.);
                let prosperity_mode = if country.stability > 0.0
                    && !has_devastation
                    && prosperity < 100.0
                    && country_state.is_some()
                {
                    Some(true)
                } else if country_state.is_some() && (country.stability < 0.0 || has_devastation) {
                    Some(false)
                } else {
                    None
                };

                CountryStateDetails {
                    state: LocalizedObj {
                        id: String::from(*state),
                        name: String::from(name),
                    },
                    capital_state: is_capital_state,
                    provinces: provinces_gc,
                    total_gc,
                    total_gc_if_centralized,
                    total_dev,
                    centralizing,
                    centralized,
                    prosperity,
                    prosperity_mode,
                    state_house: state_house_gc_state_modifier != 0.0,
                }
            })
            .collect();

        result.sort_unstable_by(|a, b| a.state.name.cmp(&b.state.name));
        result
    }

    pub fn get_country_estates(&self, tag: &str) -> Vec<Estate<'_>> {
        let tag = tag.parse::<CountryTag>().unwrap();
        let country = self.query.country(&tag).unwrap();

        let estates: Vec<_> = country
            .estates
            .iter()
            .map(|x| {
                let mut privileges: Vec<_> = x
                    .granted_privileges
                    .iter()
                    .map(|(privilege, date)| {
                        (
                            privilege
                                .trim_start_matches(&x._type)
                                .trim_start_matches('_')
                                .replace('_', " "),
                            *date,
                        )
                    })
                    .collect();

                privileges.sort_by(|(privilege, _), (bprivilege, _)| privilege.cmp(bprivilege));

                let mut influence_modifiers: Vec<_> = x
                    .influence_modifiers
                    .iter()
                    .map(|modifier| InfluenceModifier {
                        value: modifier.value,
                        desc: modifier
                            .desc
                            .trim_start_matches("EST_VAL_")
                            .replace('_', " "),
                        date: modifier.date,
                    })
                    .collect();

                influence_modifiers.sort_by_key(|x| x.date);

                Estate {
                    kind: x._type.trim_start_matches("estate_"),
                    loyalty: x.loyalty,
                    territory: x.territory,
                    privileges,
                    influence_modifiers,
                    completed_agendas: x.num_of_estate_agendas_completed,
                }
            })
            .collect();

        estates
    }

    pub fn country_history(&self, tag: &str) -> Option<CountryHistory> {
        let tag = tag.parse::<CountryTag>().ok()?;
        let country = self.query.country(&tag)?;
        let game = &self.query.save().game;
        let mut events = Vec::new();

        let nation_events = self.nation_events.iter().find(|x| x.stored == tag)?;

        let resolver = InvertedResolver::new(nation_events);
        if nation_events.initial != nation_events.latest {
            events.push(CountryHistoryEvent {
                date: self.query.save().game.start_date,
                event: CountryHistoryEventKind::Initial(self.localize_tag(nation_events.initial)),
            });
        }

        for event in &nation_events.events {
            match event.kind {
                eu4save::query::NationEventKind::TagSwitch(tag) => {
                    events.push(CountryHistoryEvent {
                        date: event.date,
                        event: CountryHistoryEventKind::TagSwitch(self.localize_tag(tag)),
                    })
                }
                eu4save::query::NationEventKind::Appeared => events.push(CountryHistoryEvent {
                    date: event.date,
                    event: CountryHistoryEventKind::Appeared,
                }),
                eu4save::query::NationEventKind::Annexed => events.push(CountryHistoryEvent {
                    date: event.date,
                    event: CountryHistoryEventKind::Annexed,
                }),
            }
        }

        let policies = country
            .active_policies
            .iter()
            .map(|policy| CountryHistoryEvent {
                date: policy.date,
                event: CountryHistoryEventKind::EnactedPolicy {
                    name: policy.policy.clone(),
                },
            });
        events.extend(policies);

        let flags = [
            ("radical_mercantilist_reforms", "Radical reforms"),
            ("military_reform", "Military reforms"),
            ("last_jousting_tournament_held", "Last jousting tournament"),
            ("bank", "National bank"),
            ("became_great_power_flag", "Became a great power"),
        ];

        let flag_events = flags
            .iter()
            .filter_map(|(flag_id, name)| {
                country
                    .flags
                    .iter()
                    .find(|(flag, _)| flag == flag_id)
                    .map(|(_, date)| (date, name))
            })
            .map(|(date, name)| CountryHistoryEvent {
                date: *date,
                event: CountryHistoryEventKind::Flag {
                    name: String::from(*name),
                },
            });
        events.extend(flag_events);

        let prosper = country
            .flags
            .iter()
            .find(|(flag, _)| flag == "prosper_time_event");

        if let Some((_, date)) = prosper {
            let birth = "birth_of_a_new_city_";
            let birth_province = game
                .provinces
                .iter()
                .filter(|(_, p)| p.owner == Some(tag))
                .find_map(|(id, p)| {
                    p.modifiers.iter().find_map(|m| {
                        if m.modifier.starts_with(birth) {
                            Some((id, &p.name, m.modifier.trim_start_matches(birth)))
                        } else {
                            None
                        }
                    })
                });

            if let Some((id, name, kind)) = birth_province {
                events.push(CountryHistoryEvent {
                    date: *date,
                    event: CountryHistoryEventKind::Flag {
                        name: format!(
                            "Birth of a new {} city in {} ({})",
                            kind.to_uppercase(),
                            name,
                            id
                        ),
                    },
                });
            }
        }

        let advisors = self.get_country_advisors(tag.as_str());
        let great_advisors = advisors.great_advisors.into_iter().filter_map(|x| {
            x.trigger_date.map(|date| CountryHistoryEvent {
                date,
                event: CountryHistoryEventKind::GreatAdvisor {
                    occupation: x.occupation,
                },
            })
        });
        events.extend(great_advisors);

        if let Some(date) = country.golden_era_date {
            events.push(CountryHistoryEvent {
                date,
                event: CountryHistoryEventKind::Flag {
                    name: String::from("Golden era started"),
                },
            });
        }

        let starting_monarch = country
            .history
            .events
            .iter()
            .filter(|(date, event)| *date < game.start_date && event.as_monarch().is_some())
            .filter_map(|(_date, event)| self.country_history_event(game.start_date, event))
            .next_back();

        if let Some(starting_monarch) = starting_monarch {
            events.push(starting_monarch);
        }

        for (date, event) in country.history.events.iter() {
            if game.start_date > *date {
                continue;
            }

            // Game over eagerly records a capital change
            if game.start_date.add_days(1) == *date && matches!(event, CountryEvent::Capital(_)) {
                continue;
            }

            if let Some(elem) = self.country_history_event(*date, event) {
                events.push(elem);
            }
        }

        // Only take the last monarch introduced on a given day to workaround
        // glitches like 20k enthrone timurid princes:
        // https://pdx.tools/eu4/saves/nj8my4knkiao
        let mut monarch = None;
        let mut queen = None;
        let mut heir = None;
        for (date, event) in country.history.events.iter() {
            if game.start_date > *date {
                continue;
            }

            match event {
                CountryEvent::Monarch(m) => match monarch.replace((*date, m)) {
                    Some((d, m)) if d != *date => {
                        events.push(self.country_history_monarch_event(d, m, MonarchKind::Monarch))
                    }
                    _ => {}
                },
                CountryEvent::Queen(m) => match queen.replace((*date, m)) {
                    Some((d, m)) if d != *date => {
                        events.push(self.country_history_monarch_event(d, m, MonarchKind::Queen))
                    }
                    _ => {}
                },
                CountryEvent::Heir(m) => match heir.replace((*date, m)) {
                    Some((d, m)) if d != *date => {
                        events.push(self.country_history_monarch_event(d, m, MonarchKind::Heir))
                    }
                    _ => {}
                },
                _ => {}
            }
        }

        if let Some((d, m)) = monarch.take() {
            events.push(self.country_history_monarch_event(d, m, MonarchKind::Monarch));
        }

        if let Some((d, m)) = queen.take() {
            events.push(self.country_history_monarch_event(d, m, MonarchKind::Queen));
        }

        if let Some((d, m)) = heir.take() {
            events.push(self.country_history_monarch_event(d, m, MonarchKind::Heir));
        }

        let mut date_leaders: HashMap<(Eu4Date, LeaderKind), Vec<CountryHistoryLeader>> =
            HashMap::new();
        for (date, event) in country.history.events.iter() {
            if game.start_date > *date {
                continue;
            }

            let leader = match event {
                CountryEvent::Leader(leader) => leader,
                _ => continue,
            };

            let kind = leader.kind.clone();
            let leader = self.country_history_leader(leader);
            let leaders = date_leaders.entry((*date, kind)).or_default();
            leaders.push(leader);
        }

        for ((date, _), leaders) in date_leaders {
            events.push(CountryHistoryEvent {
                date,
                event: CountryHistoryEventKind::Leader { leaders },
            })
        }

        let mut date_decisions: HashMap<Eu4Date, HashMap<&String, usize>> = HashMap::new();
        for (date, event) in country.history.events.iter() {
            if game.start_date > *date {
                continue;
            }

            let decision = match event {
                CountryEvent::Decision(id) => id,
                _ => continue,
            };

            let decisions = date_decisions.entry(*date).or_default();
            let count = decisions.entry(decision).or_default();
            *count += 1;
        }

        for (date, decision_counts) in date_decisions {
            let decisions: Vec<_> = decision_counts
                .into_iter()
                .map(|(decision, count)| DecisionCount {
                    decision: decision.clone(),
                    count,
                })
                .collect();

            events.push(CountryHistoryEvent {
                date,
                event: CountryHistoryEventKind::Decision { decisions },
            })
        }

        for war in &game.previous_wars {
            self.country_history_war(&resolver, &mut events, WarOverview::from(war))
        }

        for war in &game.active_wars {
            self.country_history_war(&resolver, &mut events, WarOverview::from(war))
        }

        events.sort_by_key(|a| a.date);

        let mut years = Vec::new();
        for year in self.query.save().game.start_date.year()..=self.query.save().meta.date.year() {
            let this_year = events.iter().position(|x| x.date.year() > year);
            let mut this_year_events = Vec::with_capacity(this_year.unwrap_or(events.len()));
            this_year_events.extend(events.drain(..this_year_events.capacity()));
            years.push(CountryHistoryYear {
                year,
                events: this_year_events,
            })
        }

        Some(CountryHistory { data: years })
    }

    fn country_history_monarch_event(
        &self,
        date: Eu4Date,
        m: &Monarch,
        kind: MonarchKind,
    ) -> CountryHistoryEvent {
        // A queen's entry is a snapshot of her latest state, so from the
        // wedding on it carries the regency of a consort who later became regent.
        let regency = match kind {
            MonarchKind::Monarch => ruler_regency(m, false),
            _ => None,
        };
        CountryHistoryEvent {
            date,
            event: CountryHistoryEventKind::Monarch(CountryHistoryMonarch {
                name: m.name.clone(),
                dynasty: m.dynasty.clone(),
                regency,
                kind,
                age: m.birth_date.days_until(&date) / 365,
                culture: m.culture.as_ref().map(|id| LocalizedObj {
                    id: id.clone(),
                    name: self
                        .game
                        .localize(id)
                        .map(String::from)
                        .unwrap_or_else(|| id.clone()),
                }),
                religion: m.religion.as_ref().map(|id| LocalizedObj {
                    id: id.clone(),
                    name: self
                        .game
                        .localize(id)
                        .map(String::from)
                        .unwrap_or_else(|| id.clone()),
                }),
                personalities: m
                    .personalities
                    .iter()
                    .map(|(personality, _)| LocalizedObj {
                        id: personality.clone(),
                        name: self.game.localize_personality(personality),
                    })
                    .collect(),
                adm: m.adm as u16,
                dip: m.dip as u16,
                mil: m.mil as u16,
                leader: m.leader.as_ref().map(|x| CountryHistoryLeader {
                    name: x.name.clone(),
                    fire: x.fire,
                    shock: x.shock,
                    maneuver: x.maneuver,
                    siege: x.siege,
                    kind: x.kind.clone(),
                    activation: x.activation,
                    personality: x.personality.as_ref().map(|personality| LocalizedObj {
                        id: personality.clone(),
                        name: self.game.localize_personality(personality),
                    }),
                }),
            }),
        }
    }

    fn country_history_event(
        &self,
        date: Eu4Date,
        event: &CountryEvent,
    ) -> Option<CountryHistoryEvent> {
        match event {
            CountryEvent::Capital(x) => {
                let id = ProvinceId::new(*x as i32);
                Some(CountryHistoryEvent {
                    date,
                    event: CountryHistoryEventKind::Capital {
                        id,
                        name: self
                            .query
                            .save()
                            .game
                            .provinces
                            .get(&id)
                            .map(|x| x.name.clone())
                            .unwrap_or_else(|| String::from("unknown")),
                    },
                })
            }
            CountryEvent::Religion(religion_id) => {
                let name = self
                    .game
                    .localize(religion_id.as_str())
                    .map(String::from)
                    .unwrap_or_else(|| religion_id.clone());
                Some(CountryHistoryEvent {
                    date,
                    event: CountryHistoryEventKind::ChangeStateReligion(LocalizedObj {
                        id: religion_id.clone(),
                        name,
                    }),
                })
            }
            CountryEvent::AddAcceptedCulture(culture_id) => {
                let name = self
                    .game
                    .localize(culture_id.as_str())
                    .map(String::from)
                    .unwrap_or_else(|| culture_id.clone());

                Some(CountryHistoryEvent {
                    date,
                    event: CountryHistoryEventKind::AddAcceptedCulture(LocalizedObj {
                        id: culture_id.clone(),
                        name,
                    }),
                })
            }
            CountryEvent::RemoveAcceptedCulture(culture_id) => {
                let name = self
                    .game
                    .localize(culture_id.as_str())
                    .map(String::from)
                    .unwrap_or_else(|| culture_id.clone());
                Some(CountryHistoryEvent {
                    date,
                    event: CountryHistoryEventKind::RemoveAcceptedCulture(LocalizedObj {
                        id: culture_id.clone(),
                        name,
                    }),
                })
            }
            CountryEvent::PrimaryCulture(culture_id) => {
                let name = self
                    .game
                    .localize(culture_id.as_str())
                    .map(String::from)
                    .unwrap_or_else(|| culture_id.clone());
                Some(CountryHistoryEvent {
                    date,
                    event: CountryHistoryEventKind::PrimaryCulture(LocalizedObj {
                        id: culture_id.clone(),
                        name,
                    }),
                })
            }
            CountryEvent::NationalFocus(focus) => Some(CountryHistoryEvent {
                date,
                event: CountryHistoryEventKind::Focus {
                    focus: focus.clone(),
                },
            }),
            _ => None,
        }
    }

    fn country_history_leader(&self, leader: &Leader) -> CountryHistoryLeader {
        CountryHistoryLeader {
            name: leader.name.clone(),
            fire: leader.fire,
            shock: leader.shock,
            maneuver: leader.maneuver,
            siege: leader.siege,
            kind: leader.kind.clone(),
            activation: leader.activation,
            personality: leader.personality.as_ref().map(|personality| LocalizedObj {
                id: personality.clone(),
                name: self.game.localize_personality(personality),
            }),
        }
    }

    fn country_history_war(
        &self,
        resolver: &InvertedResolver,
        events: &mut Vec<CountryHistoryEvent>,
        war: WarOverview,
    ) {
        let Some(start) = war.history.events.iter().map(|(date, _)| date).min() else {
            return;
        };

        if *start < self.query.save().game.start_date {
            return;
        }

        let info = self.war_info(&war);

        let join_attackers = info
            .attackers
            .members
            .iter()
            .find(|x| resolver.matches(x.country.tag, x.joined));
        let join_defenders = info
            .defenders
            .members
            .iter()
            .find(|x| resolver.matches(x.country.tag, x.joined));

        let participant = match (join_attackers, join_defenders) {
            (None, None) => return,
            (Some(x), _) => x,
            (_, Some(x)) => x,
        };
        let join_tag = participant.country.tag;

        let attacker_tags = info
            .attackers
            .members
            .iter()
            .map(|x| x.country.clone())
            .collect::<Vec<_>>();
        let defender_tags = info
            .defenders
            .members
            .iter()
            .map(|x| x.country.clone())
            .collect::<Vec<_>>();
        let is_war_leader = join_tag == war.original_attacker || join_tag == war.original_defender;
        let is_attacking = join_attackers.is_some();

        let opposing_side = if is_attacking {
            &info.defenders
        } else {
            &info.attackers
        };

        let our_losses = participant.losses;

        let mut attacker_losses = [0u32; 21];
        for losses in info.attackers.members.iter().map(|x| &x.losses) {
            for (&x, y) in losses.iter().zip(attacker_losses.iter_mut()) {
                *y += x;
            }
        }

        let mut defender_losses = [0u32; 21];
        for losses in info.defenders.members.iter().map(|x| &x.losses) {
            for (&x, y) in losses.iter().zip(defender_losses.iter_mut()) {
                *y += x;
            }
        }

        let mut land_battles = self.country_history_battle(&war, true);

        let mut naval_battles = self.country_history_battle(&war, false);

        if !is_attacking {
            land_battles.won = land_battles.count - land_battles.won;
            naval_battles.won = naval_battles.count - naval_battles.won;
        }

        let peaced_out = participant.exited;

        events.push(CountryHistoryEvent {
            date: participant.joined,
            event: CountryHistoryEventKind::WarStart(WarStart {
                war: String::from(war.name),
                war_start: *start,
                attackers: attacker_tags,
                defenders: defender_tags,
                is_war_leader,
                is_attacking,
                is_active: peaced_out.is_none(),
                attacker_losses,
                defender_losses,
                our_losses,
                our_participation: participant.participation,
                our_participation_percent: participant.participation_percent,
            }),
        });

        let Some(peaced_out) = peaced_out else {
            return;
        };

        let opposing_peaces = opposing_side
            .members
            .iter()
            .filter_map(|x| Some((x.exited?, x.country.tag)))
            .collect::<Vec<_>>();

        let province_gains = opposing_peaces.iter().flat_map(|(date, opponent)| {
            self.province_owners
                .events_on(*date)
                .iter()
                .filter(move |x| x.from == opponent && x.to == join_tag)
        });
        let province_gains = self.province_conquered(province_gains);

        let province_losses = self
            .province_owners
            .events_on(peaced_out)
            .iter()
            .filter(|x| x.from == join_tag)
            .filter(|x| opposing_side.members.iter().any(|o| o.country.tag == x.to));
        let province_losses = self.province_conquered(province_losses);

        let end = info.end_date.unwrap_or(peaced_out);

        events.push(CountryHistoryEvent {
            date: peaced_out,
            event: CountryHistoryEventKind::WarEnd(WarEnd {
                war: String::from(war.name),
                war_end: (!war.is_active).then_some(end),
                is_attacking,
                war_duration_days: info.days,
                our_duration_days: participant.joined.days_until(&peaced_out),
                land_battles,
                naval_battles,
                attacker_losses,
                defender_losses,
                our_losses,
                our_participation: participant.participation,
                our_participation_percent: participant.participation_percent,
                province_gains,
                province_losses,
            }),
        });
    }

    fn province_conquered<'a>(
        &self,
        iter: impl Iterator<Item = &'a ProvinceOwnerChange>,
    ) -> Vec<ProvinceConquer> {
        let mut result = iter
            .filter_map(|x| {
                self.query
                    .save()
                    .game
                    .provinces
                    .get(&x.province)
                    .map(|prov| ProvinceConquer {
                        province_id: x.province,
                        name: prov.name.clone(),
                        from: self.localize_tag(x.from),
                        to: self.localize_tag(x.to),
                        development: prov.base_tax + prov.base_production + prov.base_manpower,
                    })
            })
            .collect::<Vec<_>>();

        result.sort_by(|a: &ProvinceConquer, b| a.development.total_cmp(&b.development).reverse());
        result
    }

    fn country_history_battle(&self, war: &WarOverview, land_battle: bool) -> WarBattles {
        #[derive(Debug, Default)]
        struct BattleInfo {
            count: usize,
            attackers_won: usize,
            attacker_losses: i32,
            defender_losses: i32,
        }

        let battles = war
            .history
            .events
            .iter()
            .filter_map(|(_, evt)| match evt {
                eu4save::models::WarEvent::Battle(b) => Some(b),
                _ => None,
            })
            .filter(|x| {
                let is_land_battle =
                    x.attacker.artillery + x.attacker.infantry + x.attacker.cavalry != 0;
                is_land_battle == land_battle
            });

        let mut battle_prov: HashMap<ProvinceId, BattleInfo> = HashMap::new();
        for battle in battles {
            let elem = battle_prov.entry(battle.location).or_default();
            elem.count += 1;
            elem.attackers_won += battle.attacker_won as usize;
            elem.attacker_losses += battle.attacker.losses;
            elem.defender_losses += battle.defender.losses;
        }

        let mut battle_infos = battle_prov.into_iter().collect::<Vec<_>>();
        battle_infos.sort_by(|(_, a), (_, b)| {
            (b.attacker_losses + b.defender_losses).cmp(&(a.attacker_losses + a.defender_losses))
        });

        let losses_threshold = if land_battle { 10_000 } else { 0 };
        let battle_ground = match battle_infos.first() {
            Some((id, battles))
                if battles.count > 1
                    && battles.attacker_losses > losses_threshold
                    && battles.defender_losses > losses_threshold =>
            {
                self.query
                    .save()
                    .game
                    .provinces
                    .get(id)
                    .map(|prov| BattleGroundProvince {
                        id: *id,
                        name: prov.name.clone(),
                        battles: battles.count,
                        total_casualties: battles.attacker_losses + battles.defender_losses,
                    })
            }
            _ => None,
        };

        let count = battle_infos.iter().map(|(_, info)| info.count).sum();
        let attackers_won = battle_infos
            .iter()
            .map(|(_, info)| info.attackers_won)
            .sum();

        WarBattles {
            count,
            won: attackers_won,
            battle_ground,
        }
    }

    pub fn country_mana(&self, tag: &str) -> CountryMana {
        let tag = tag.parse::<CountryTag>().unwrap();
        let country = self.query.country(&tag).unwrap();

        let (generals, conquistadors, admirals, explorers) = country
            .history
            .events
            .iter()
            .filter_map(|(_, event)| match event {
                CountryEvent::Leader(leader) => Some(leader),
                _ => None,
            })
            .fold((0, 0, 0, 0), |(g, c, a, e), leader| match leader.kind {
                LeaderKind::Admiral => (g, c, a + 1, e),
                LeaderKind::General => (g + 1, c, a, e),
                LeaderKind::Explorer => (g, c, a, e + 1),
                LeaderKind::Conquistador => (g, c + 1, a, e),
            });

        let dev_efficiency = self
            .dev_efficiencies(std::iter::once((tag, country)))
            .pop()
            .expect("to have one element");

        CountryMana {
            mana_usage: dev_efficiency.mana,
            development: dev_efficiency.dev_breakdown,
            provinces_developed: dev_efficiency.provinces_improved,
            generals,
            conquistadors,
            admirals,
            explorers,
        }
    }
}

/// The regency of a ruler, from the `regent` flag of saves before 1.31 or the
/// `regency` block of later saves
fn ruler_regency(m: &Monarch, consort: bool) -> Option<RulerRegency> {
    if !m.regent && m.regency.is_none() {
        return None;
    }

    if consort {
        return Some(RulerRegency::Consort);
    }

    let estate = m.regency.as_ref().and_then(|x| x.estate.as_deref());
    Some(RulerRegency::Regent {
        estate: estate.map(|x| String::from(x.trim_start_matches("estate_"))),
    })
}

/// A ruler stat averaged over the months of each reign. Until a reign lasts
/// a month, no ruler has weight, and the plain average stands in for the
/// weighted one.
fn reign_weighted_average(weighted_total: i32, total_months: i32, plain_average: f64) -> f64 {
    if total_months > 0 {
        f64::from(weighted_total) / f64::from(total_months)
    } else {
        plain_average
    }
}

pub(crate) fn country_best_leaders(country: &Country) -> (Option<&Leader>, Option<&Leader>) {
    let merc_leader_ids = country
        .armies
        .iter()
        .filter_map(|x| x.mercenary_company.as_ref())
        .map(|x| x.id)
        .collect::<HashSet<_>>();
    let merc_leaders = country
        .mercenary_companies
        .iter()
        .filter(|x| merc_leader_ids.contains(&x.id.id))
        .filter_map(|x| x.leader.as_ref());

    let active_leaders: HashSet<_> = country.leaders.iter().map(|x| x.id).collect();

    let (best_general, best_admiral) = country
        .history
        .events
        .iter()
        .filter_map(|(_, event)| event.as_leader())
        .filter(|leader| {
            leader
                .id
                .as_ref()
                .is_some_and(|x| active_leaders.contains(&x.id))
        })
        .chain(merc_leaders)
        .fold((None, None), |(general, admiral), leader| {
            match leader.kind {
                eu4save::models::LeaderKind::General
                | eu4save::models::LeaderKind::Conquistador => {
                    if general.is_none_or(|b: &eu4save::models::Leader| {
                        leader.fire + leader.shock + leader.maneuver + leader.siege
                            > b.fire + b.shock + b.maneuver + b.siege
                    }) {
                        (Some(leader), admiral)
                    } else {
                        (general, admiral)
                    }
                }
                eu4save::models::LeaderKind::Admiral | eu4save::models::LeaderKind::Explorer => {
                    if admiral.is_none_or(|b: &eu4save::models::Leader| {
                        leader.fire + leader.shock + leader.maneuver > b.fire + b.shock + b.maneuver
                    }) {
                        (general, Some(leader))
                    } else {
                        (general, admiral)
                    }
                }
            }
        });

    (best_general, best_admiral)
}

#[derive(Debug)]
struct CountryTagDuration {
    tag: CountryTag,
    start: Eu4Date,
    end: Option<Eu4Date>,
}

impl CountryTagDuration {
    fn contains(&self, date: Eu4Date) -> bool {
        date >= self.start
            && match self.end {
                Some(end) => date <= end,
                None => true,
            }
    }
}

#[derive(Debug)]
struct InvertedResolver {
    switches: Vec<CountryTagDuration>,
}

impl InvertedResolver {
    fn matches(&self, tag: CountryTag, date: Eu4Date) -> bool {
        self.switches
            .iter()
            .any(|x| x.tag == tag && x.contains(date))
    }

    fn new(events: &NationEvents) -> Self {
        let mut switches: Vec<CountryTagDuration> = Vec::new();
        let existed_at_start = !events
            .events
            .first()
            .is_some_and(|x| matches!(x.kind, eu4save::query::NationEventKind::Appeared));

        if existed_at_start {
            switches.push(CountryTagDuration {
                tag: events.initial,
                start: Eu4Date::from_ymd(1, 1, 1),
                end: None,
            })
        }

        for e in &events.events {
            match e.kind {
                eu4save::query::NationEventKind::TagSwitch(to) => {
                    if let Some(x) = switches.last_mut() {
                        x.end = Some(e.date)
                    }

                    switches.push(CountryTagDuration {
                        tag: to,
                        start: e.date,
                        end: None,
                    });
                }
                eu4save::query::NationEventKind::Appeared => {
                    switches.push(CountryTagDuration {
                        tag: events.initial,
                        start: e.date,
                        end: None,
                    });
                }
                eu4save::query::NationEventKind::Annexed => {
                    if let Some(x) = switches.last_mut() {
                        x.end = Some(e.date)
                    }
                }
            }
        }

        Self { switches }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rulers_who_reigned_less_than_a_month_have_a_weighted_average() {
        // A ruler who died in the month of the campaign start.
        assert_eq!(reign_weighted_average(0, 0, 3.0), 3.0);
        // Then a ruler with 4 adm reigned for 10 months.
        assert_eq!(reign_weighted_average(40, 10, 3.5), 4.0);
    }
}
