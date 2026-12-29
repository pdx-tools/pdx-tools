//! Builds the records of [`crate::tables`] that name people, places and wars.

use super::entity_profile::into_profile_subject_type;
use super::tables::day;
use super::*;
use crate::population::POP_SIZE_SCALE;
use crate::presentation::{Present, character_name, war_name};
use crate::tables::{
    BattleRef, CountryDetail, Expense, ExpenseKind, Losses, Person, Relation, RelationKind,
    Subject, War, WarCountry, WarSide,
};
use eu5save::Eu5Date;
use eu5save::models::{
    Battle, CharacterId, DiplomaticRelationKind, Government, MaintenanceKind, WarLoss,
    WarLossCause, WarParticipantStatus, WarSide as Side,
};
use jomini::common::PdsDate;

impl Eu5Workspace<'_> {
    /// The row of a country. `None` for one that is gone.
    fn living_row(&self, id: CountryId) -> Option<u32> {
        let idx = self.real_country(id)?;
        self.country_row(id)
            .filter(|_| self.table_rows().alive[idx])
    }

    fn relations(&self, own: CountryId) -> Vec<Relation> {
        let game = &self.gamestate;
        let other = |first, second| match own {
            _ if first == own => Some(second),
            _ if second == own => Some(first),
            _ => None,
        };
        let mut relations: Vec<(RelationKind, CountryId, Option<Eu5Date>)> = Vec::new();
        for union in game.international_organization_manager.unions() {
            let Some(&(_, joined)) = union.members.iter().find(|(id, _)| *id == own) else {
                continue;
            };
            for &(member, date) in union.members.iter().filter(|(id, _)| *id != own) {
                let kind = if union.leader() == Some(member) {
                    RelationKind::UnionLeader
                } else {
                    RelationKind::Union
                };
                relations.push((kind, member, Some(date.max(joined))));
            }
        }
        let diplomacy = &game.diplomacy_manager;
        for tie in diplomacy
            .mutual_relations()
            .chain(diplomacy.one_way_relations())
        {
            let kind = match tie.kind {
                DiplomaticRelationKind::Alliance => RelationKind::Alliance,
                DiplomaticRelationKind::Guarantee => RelationKind::Guarantee,
                DiplomaticRelationKind::Other => continue,
            };
            if let Some(other) = other(tie.first, tie.second) {
                relations.push((kind, other, tie.start_date));
            }
        }
        for tie in diplomacy.royal_marriages() {
            if let Some(other) = other(tie.first, tie.second) {
                relations.push((RelationKind::RoyalMarriage, other, tie.start_date));
            }
        }
        relations.sort_by_key(|&(kind, country, since)| (kind, country, since));
        relations.dedup_by_key(|&mut (kind, country, _)| (kind, country));
        relations
            .into_iter()
            .filter_map(|(kind, country, since)| {
                Some(Relation {
                    country: self.living_row(country)?,
                    kind,
                    since: since.map(day),
                })
            })
            .collect()
    }

    fn subjects(&self, own: CountryId) -> Vec<Subject> {
        let diplomacy = &self.gamestate.diplomacy_manager;
        let liberty_desire: FxHashMap<CountryId, f64> = diplomacy
            .entries()
            .filter_map(|entry| Some((entry.country, entry.liberty_desire?)))
            .collect();
        diplomacy
            .dependencies()
            .filter(|tie| tie.first == own)
            .filter_map(|tie| {
                let country = self.living_row(tie.second)?;
                let annexation = diplomacy.annexations().find(|annexation| {
                    (annexation.overlord, annexation.subject) == (own, tie.second)
                });
                Some(Subject {
                    country,
                    subject_type: into_profile_subject_type(tie.subject_type),
                    liberty_desire: liberty_desire.get(&tie.second).copied(),
                    since: tie.start_date.map(day),
                    annexing_since: annexation
                        .and_then(|annexation| annexation.start_date)
                        .map(day),
                })
            })
            .collect()
    }
}

impl Eu5Presenter<'_, '_> {
    fn person(&self, id: Option<CharacterId>, since: Option<Eu5Date>) -> Option<Person> {
        let game = &self.workspace.gamestate;
        let character = game.character_db.database.get(id?)?;
        let (born, today) = (character.birth_date, game.metadata().date);
        let had_birthday = (today.month(), today.day()) >= (born.month(), born.day());
        Some(Person {
            name: character_name(character.first_name.to_str(), self.ctx.localization),
            age: i32::from(today.year()) - i32::from(born.year()) - i32::from(!had_birthday),
            since: since.map(day),
        })
    }

    pub fn country_detail(&self, idx: CountryIdx) -> Option<CountryDetail> {
        let workspace = self.workspace;
        let game = &workspace.gamestate;
        let entry = game.countries.index(idx);
        let country = entry.data()?;
        let id = entry.id();

        // The game's own country for all hired companies. A unit that one country
        // lends to another has a mercenary id too, but keeps its owner.
        let companies = game.countries.iter().find(|x| x.tag().as_str() == "MER");
        let companies = companies.map(|x| x.id());
        let (mut regiments, mut men, mut ships) = (0, 0.0, 0);
        for unit in game.subunit_manager.database.values() {
            let master = if Some(unit.owner) == companies {
                unit.controller
            } else {
                unit.owner
            };
            match unit.unit_type.filter(|_| master == id) {
                Some(kind) if kind.to_str().starts_with("a_") => {
                    regiments += 1;
                    men += unit.strength * POP_SIZE_SCALE;
                }
                Some(kind) if kind.to_str().starts_with("n_") => ships += 1,
                _ => {}
            }
        }

        let (mut lent, mut borrowed) = (0.0, 0.0);
        for loan in game.loan_manager.database.values() {
            if loan.lender == id {
                lent += loan.amount;
            }
            if loan.borrower == id {
                borrowed += loan.amount;
            }
        }

        // A country that is gone keeps its people, who grow older for ever, and the
        // money of its last months without a date.
        let alive = workspace.table_rows().alive[idx];
        let government = if alive {
            country.government.clone()
        } else {
            Government::default()
        };
        // Without land, a country can keep the heir of its last ruler for ever.
        let has_ruler = government.ruler.is_some() || government.regency.is_some();
        let heir = government.heir.filter(|_| has_ruler);
        let reign = game.ruler_term_manager.open_term(id);
        let maintenance = country.last_month_maintenance.filter(|_| alive);
        let expenses = maintenance.map(|kinds| {
            let mut expenses: Vec<Expense> = kinds
                .iter()
                .filter_map(|&(kind, ducats)| {
                    let kind = expense_kind(kind)?;
                    Some(Expense { kind, ducats })
                })
                .collect();
            expenses.sort_by(|a, b| b.ducats.total_cmp(&a.ducats));
            expenses
        });
        let months = |ducats: &[f64]| if alive { ducats.to_vec() } else { Vec::new() };
        let rivals = game
            .diplomacy_manager
            .entries()
            .filter(|entry| entry.country == id)
            .flat_map(|entry| entry.rivals)
            .filter_map(|rival| workspace.living_row(rival.country))
            .collect();

        Some(CountryDetail {
            stability: country.currency_data.stability,
            prestige: country.currency_data.prestige,
            regiments,
            men,
            ships,
            ruler: self.person(government.ruler, reign.and_then(|reign| reign.start_date)),
            heir: self.person(heir, None),
            regent: self.person(
                government.regent.filter(|_| government.regency.is_some()),
                government.regency_start_date,
            ),
            expenses,
            lent,
            borrowed,
            monthly_income: months(country.economy.monthly_gold),
            monthly_balance: months(country.economy.recent_balance),
            subjects: workspace.subjects(id),
            relations: workspace.relations(id),
            rivals,
        })
    }

    /// The wars, the latest first.
    pub fn wars(&self) -> Vec<War> {
        let database = &self.workspace.gamestate.war_manager.database;
        let mut wars: Vec<War> = database.iter().map(|(_, war)| self.war(war)).collect();
        wars.sort_by_key(|war| std::cmp::Reverse(war.start));
        wars
    }

    fn war(&self, war: &eu5save::models::War<'_>) -> War {
        let game = &self.workspace.gamestate;
        let row = |id: CountryId| self.workspace.country_row(id);
        let side = |side: Side, leader: Option<CountryId>, losses: Option<&[WarLoss]>| {
            let mut countries: Vec<WarCountry> = war
                .participants
                .iter()
                .filter(|country| country.side() == Some(side))
                .filter(|country| country.status != WarParticipantStatus::Declined)
                .filter_map(|country| {
                    let stays = country
                        .history
                        .iter()
                        .filter_map(|stay| stay.joined.as_ref());
                    let men: Option<u32> = stays.map(|stay| Some(men_lost(stay.losses?))).sum();
                    // The game has all countries leave on the day that a war ends.
                    let last = country.history.last().and_then(|stay| stay.left.as_ref());
                    let left_early = war.end_date.is_none_or(|end| {
                        let left = last.and_then(|left| left.date);
                        left.is_some_and(|date| date < end)
                    });
                    Some(WarCountry {
                        country: row(country.country)?,
                        men,
                        left: country.status == WarParticipantStatus::Left && left_early,
                    })
                })
                .collect();
            countries.sort_by_key(|country| std::cmp::Reverse(country.men));
            WarSide {
                leader: leader.and_then(row),
                losses: losses.map(losses_of),
                countries,
            }
        };
        let attacker = war.original_attacker;
        let defender = war
            .original_attacker_target
            .or(war.original_defenders.first().copied());
        let name = |id: Option<CountryId>| {
            let idx = id.and_then(|id| game.countries.get(id))?;
            Some(idx.present(&self.ctx).name)
        };
        let template = war.name.as_ref();
        let own_name = template.and_then(|name| war_name(name, self.ctx.localization));
        let named =
            own_name.or_else(|| Some(format!("{} against {}", name(attacker)?, name(defender)?)));
        War {
            name: named.unwrap_or_else(|| String::from("War")),
            start: day(war.start_date),
            end: war.end_date.map(day),
            score: war.last_quarter_score,
            attacker: side(Side::Attacker, attacker, war.attacker_losses),
            defender: side(Side::Defender, defender, war.defender_losses),
            battles: war.battles.len() as u32,
            largest_battle: war
                .battles
                .iter()
                .filter_map(|battle| self.battle(battle))
                .max_by_key(|battle| {
                    (
                        !battle.at_sea,
                        battle.attackers_lost + battle.defenders_lost,
                    )
                }),
        }
    }

    fn battle(&self, battle: &Battle<'_>) -> Option<BattleRef> {
        let place = self.workspace.gamestate.locations.get(battle.location)?;
        // A save of 1.0 does not say which battles were at sea. The parser takes one
        // of its four kinds of ship for men, so there a battle at sea is left out.
        let at_sea = match battle.is_naval() {
            Some(at_sea) => at_sea,
            None if self.workspace.location_terrain(place).is_water() => return None,
            None => false,
        };
        let lost = |side: &eu5save::models::BattleSide<'_>| {
            if at_sea {
                side.losses.ships().map(|ships| ships.round() as u32)
            } else {
                side.losses.men().map(|men| men as u32)
            }
        };
        let (attacked, defended) = (lost(&battle.attacker)?, lost(&battle.defender)?);
        let (attackers_lost, defenders_lost) = match battle.attacker_side()? {
            Side::Attacker => (attacked, defended),
            _ => (defended, attacked),
        };
        Some(BattleRef {
            place: place.present(&self.ctx).name,
            day: day(battle.date),
            at_sea,
            attackers_lost,
            defenders_lost,
            attackers_won: battle.winner()? == Side::Attacker,
        })
    }
}

/// `None` for a kind that a later patch added.
fn expense_kind(kind: MaintenanceKind) -> Option<ExpenseKind> {
    Some(match kind {
        MaintenanceKind::Court => ExpenseKind::Court,
        MaintenanceKind::Army => ExpenseKind::Army,
        MaintenanceKind::Navy => ExpenseKind::Navy,
        MaintenanceKind::Fort => ExpenseKind::Forts,
        MaintenanceKind::Cultural => ExpenseKind::Culture,
        MaintenanceKind::Diplomatic => ExpenseKind::Diplomacy,
        MaintenanceKind::Food => ExpenseKind::Food,
        MaintenanceKind::Colonial => ExpenseKind::Colonies,
        MaintenanceKind::Exploration => ExpenseKind::Exploration,
        MaintenanceKind::Buildings => ExpenseKind::Buildings,
        MaintenanceKind::Other => return None,
    })
}

/// A save can hold any whole number, and less than none is no loss.
fn count(loss: &WarLoss) -> u32 {
    u32::try_from(loss.amount).unwrap_or(0)
}

fn losses_of(losses: &[WarLoss]) -> Losses {
    let men = |cause| {
        let men = losses.iter().filter(|loss| !loss.unit.is_ship());
        men.filter(|loss| loss.cause == cause).map(count).sum()
    };
    let ships = losses.iter().filter(|loss| loss.unit.is_ship());
    Losses {
        battle: men(WarLossCause::Battle),
        attrition: men(WarLossCause::Attrition),
        capture: men(WarLossCause::Capture),
        ships: ships.map(count).sum(),
    }
}

fn men_lost(losses: &[WarLoss]) -> u32 {
    let losses = losses_of(losses);
    losses.battle + losses.attrition + losses.capture
}
