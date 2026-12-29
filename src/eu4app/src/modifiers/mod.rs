//! The modifier resolver joins the modifier catalog of the game data with a
//! save: which sources are active for a country or a province, scaled by
//! what the save records, and what they add up to for each modifier key.
//!
//! Collectors (see `collect`) are the only code that knows where the save
//! keeps each kind of source. Conditions of the catalog are evaluated with
//! three values, so a source whose condition the save cannot answer is kept
//! as an uncertain contribution. Stats (see `stat`) combine key totals into
//! a value with a breakdown, like the tooltips of the game.

mod collect;
mod condition;
mod development;
mod military;
mod stat;

use crate::Eu4Workspace;
use collect::development_scaled;
use condition::{Scope, Truth};
pub(crate) use development::DevelopmentCost;
use eu4game::modifiers::{
    MODIFIER_VALUE_SCALE, ModifierCatalog, ModifierKeyId, ModifierRole, ModifierRow, ModifierRowId,
    ModifierSourceKind,
};
use eu4save::{
    CountryTag, Eu4Date, ProvinceId,
    models::{Country, StateEdict},
};
pub use military::{DISCIPLINE, LAND_MORALE};
pub use stat::{Assume, GroupDef, LineSource, Stat, StatBase, StatDef};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

/// A save quantity as ten-thousandths
fn fixed(value: f32) -> i32 {
    (f64::from(value) * f64::from(MODIFIER_VALUE_SCALE)).round() as i32
}

fn climate_name(climate: eu4game::Climate) -> &'static str {
    use eu4game::Climate as C;
    match climate {
        C::Tropical => "tropical",
        C::Arid => "arid",
        C::Arctic => "arctic",
        _ => "temperate",
    }
}

/// Whether a contribution certainly applies, or depends on what the save
/// cannot tell, like a trigger the resolver does not model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Certainty {
    Certain,
    Uncertain,
}

/// What one active part of a source adds to a key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Contribution {
    pub row: ModifierRowId,
    pub key: ModifierKeyId,
    /// In ten-thousandths, after the row's scale
    pub value: i32,
    pub certainty: Certainty,
    /// When it ends, if the save tells
    pub until: Option<Eu4Date>,
}

/// Contributions sorted by key, so that the breakdown of a key is one
/// contiguous slice.
#[derive(Debug, Default, Clone)]
pub struct Contributions(Vec<Contribution>);

impl Contributions {
    fn new(mut contributions: Vec<Contribution>) -> Self {
        contributions.sort_by_key(|x| x.key);
        Self(contributions)
    }

    pub fn of(&self, key: ModifierKeyId) -> &[Contribution] {
        let start = self.0.partition_point(|x| x.key < key);
        let end = start + self.0[start..].partition_point(|x| x.key == key);
        &self.0[start..end]
    }

    /// The sum of the certain contributions to a key
    fn total(&self, key: ModifierKeyId) -> i32 {
        self.of(key)
            .iter()
            .filter(|x| x.certainty == Certainty::Certain)
            .map(|x| x.value)
            .sum()
    }

    pub fn iter(&self) -> impl Iterator<Item = &Contribution> {
        self.0.iter()
    }
}

/// The modifiers of a country.
#[derive(Debug)]
pub struct CountryModifiers {
    /// The sums of the certain contributions, indexed by key id
    totals: Box<[i32]>,
    contributions: Contributions,
}

impl CountryModifiers {
    fn total(&self, key: ModifierKeyId) -> i32 {
        self.totals.get(key.index()).copied().unwrap_or_default()
    }

    pub fn contributions(&self) -> &Contributions {
        &self.contributions
    }
}

/// The modifiers of a province: its own sources, and those of its owner.
#[derive(Debug)]
pub struct ProvinceModifiers<'w> {
    id: ProvinceId,
    owner: CountryTag,
    country: &'w CountryModifiers,
    local: Contributions,
}

impl ProvinceModifiers<'_> {
    fn total(&self, key: ModifierKeyId) -> i32 {
        self.country.total(key) + self.local.total(key)
    }

    /// The province's own contributions to a key, then its owner's
    pub fn breakdown(&self, key: ModifierKeyId) -> impl Iterator<Item = &Contribution> {
        self.local
            .of(key)
            .iter()
            .chain(self.country.contributions.of(key))
    }
}

/// The geographic divisions of a province, as indices into the names of
/// the world
#[derive(Debug, Default, Clone, Copy)]
struct Geo {
    area: Option<u16>,
    region: Option<u16>,
    superregion: Option<u16>,
    continent: Option<u16>,
}

/// A country's state in an area
#[derive(Debug)]
pub(crate) struct AreaState {
    country: CountryTag,
    prosperity: f32,
    pub(crate) edict: Option<StateEdict>,
    holy_order: Option<String>,
}

#[derive(Debug)]
struct Area {
    name: String,
    provinces: Vec<ProvinceId>,
    states: Vec<AreaState>,
    /// Trade company investments by investor
    investments: Vec<(CountryTag, Vec<String>)>,
}

#[derive(Debug)]
struct Monument {
    name: String,
    province: ProvinceId,
    tier: u8,
}

/// What the resolver looks up across the save, computed once per save.
#[derive(Debug)]
pub(crate) struct World {
    geo: Vec<Geo>,
    /// Names of regions, superregions, and continents
    names: Vec<String>,
    areas: Vec<Area>,
    /// (culture, group), sorted by culture
    culture_groups: Vec<(String, String)>,
    /// The overlord of each subject, and the type of the subject
    overlords: HashMap<CountryTag, (CountryTag, String)>,
    /// The subjects of each overlord with their type
    subjects: HashMap<CountryTag, Vec<(CountryTag, String)>>,
    /// Each country at war, with the countries it is at war with
    enemies: HashMap<CountryTag, Vec<CountryTag>>,
    /// The countries on the side of the defenders of a war
    defenders: HashSet<CountryTag>,
    /// The countries in a truce with each one, from either side
    truces: HashMap<CountryTag, Vec<CountryTag>>,
    /// Hired advisors by id: their type and skill
    advisors: HashMap<u32, (String, u8)>,
    /// The provinces with triggered modifiers in effect, by owner
    triggered: HashMap<CountryTag, Vec<ProvinceId>>,
    monuments: Vec<Monument>,
    /// The number of countries of each religion
    religion_countries: HashMap<String, u32>,
}

impl World {
    fn new(ws: &Eu4Workspace) -> Self {
        let save = ws.query.save();
        let game = &ws.game;

        let max_id = game.provinces().map(|p| p.id.as_u16()).max().unwrap_or(0);
        let mut geo = vec![Geo::default(); usize::from(max_id) + 1];
        fn at(geo: &mut [Geo], id: ProvinceId) -> Option<&mut Geo> {
            geo.get_mut(usize::from(id.as_u16()))
        }
        let mut names: Vec<String> = Vec::new();
        let mut name_index = HashMap::new();
        let mut intern = |name: &str| {
            *name_index.entry(name.to_string()).or_insert_with(|| {
                names.push(name.to_string());
                (names.len() - 1) as u16
            })
        };

        let mut areas = Vec::new();
        let mut area_index = HashMap::new();
        for (name, provinces) in game.areas() {
            let index = areas.len() as u16;
            let provinces: Vec<_> = provinces.collect();
            for &id in &provinces {
                if let Some(g) = at(&mut geo, id) {
                    g.area = Some(index);
                }
            }
            area_index.insert(name, index);
            areas.push(Area {
                name: name.to_string(),
                provinces,
                states: Vec::new(),
                investments: Vec::new(),
            });
        }

        let mut region_of_area = HashMap::new();
        for (region, region_areas) in game.regions() {
            for area in region_areas {
                region_of_area.insert(area, region);
            }
        }
        let mut superregion_of_region = HashMap::new();
        for (superregion, regions) in game.superregions() {
            for region in regions {
                superregion_of_region.insert(region, superregion);
            }
        }
        for area in &areas {
            let region = region_of_area.get(area.name.as_str()).copied();
            let superregion = region.and_then(|r| superregion_of_region.get(r).copied());
            let region = region.map(&mut intern);
            let superregion = superregion.map(&mut intern);
            for &id in &area.provinces {
                if let Some(g) = at(&mut geo, id) {
                    g.region = region;
                    g.superregion = superregion;
                }
            }
        }
        for (continent, provinces) in game.continents() {
            let continent = intern(continent);
            for id in provinces {
                if let Some(g) = at(&mut geo, id) {
                    g.continent = Some(continent);
                }
            }
        }

        for (name, datum) in &save.game.map_area_data {
            let Some(area) = area_index
                .get(name.as_str())
                .map(|&i| &mut areas[usize::from(i)])
            else {
                continue;
            };
            area.states = datum
                .state
                .iter()
                .flat_map(|x| &x.country_states)
                .map(|x| AreaState {
                    country: x.country,
                    prosperity: x.prosperity,
                    edict: x.active_edict.clone(),
                    holy_order: x.holy_order.clone(),
                })
                .collect();
            area.investments = datum
                .investments
                .iter()
                .map(|x| (x.tag, x.investments.clone()))
                .collect();
        }

        let mut culture_groups: Vec<_> = game
            .culture_groups()
            .flat_map(|group| {
                let key = group.key;
                group
                    .list
                    .into_iter()
                    .map(move |c| (c.to_string(), key.to_string()))
            })
            .collect();
        culture_groups.sort_unstable();

        let dependencies = &save.game.diplomacy.dependencies;
        let overlords = dependencies
            .iter()
            .map(|x| (x.second, (x.first, x.subject_type.clone())))
            .collect();
        let mut subjects: HashMap<_, Vec<_>> = HashMap::new();
        for x in dependencies {
            let subject = (x.second, x.subject_type.clone());
            subjects.entry(x.first).or_default().push(subject);
        }

        let mut enemies: HashMap<_, Vec<_>> = HashMap::new();
        let mut defenders = HashSet::new();
        for war in &save.game.active_wars {
            // A war that is over can stay in the save with only one side
            for &attacker in &war.attackers {
                for &defender in &war.defenders {
                    enemies.entry(attacker).or_default().push(defender);
                    enemies.entry(defender).or_default().push(attacker);
                    defenders.insert(defender);
                }
            }
        }

        let mut truces: HashMap<_, Vec<_>> = HashMap::new();
        for (tag, country) in &save.game.countries {
            let relations = country.active_relations.iter();
            for (other, _) in relations.filter(|(_, x)| x.truce) {
                truces.entry(*other).or_default().push(*tag);
                truces.entry(*tag).or_default().push(*other);
            }
        }
        // Saves list a truce on both sides or only one
        for tags in truces.values_mut() {
            tags.sort_unstable();
            tags.dedup();
        }

        let hired: HashSet<u32> = save
            .game
            .countries
            .iter()
            .flat_map(|(_, c)| &c.advisors)
            .map(|x| x.id)
            .collect();
        let mut advisors = HashMap::with_capacity(hired.len());
        for province in save.game.provinces.values() {
            for advisor in &province.history.advisors {
                if hired.contains(&advisor.id.id) {
                    advisors.insert(advisor.id.id, (advisor.kind.clone(), advisor.skill));
                }
            }
        }

        let mut triggered: HashMap<CountryTag, Vec<ProvinceId>> = HashMap::new();
        for (&id, province) in &save.game.provinces {
            if let Some(owner) = province.owner
                && !province.applied_triggered_modifiers.is_empty()
            {
                triggered.entry(owner).or_default().push(id);
            }
        }

        let monuments = save
            .game
            .great_projects
            .iter()
            .filter_map(|(name, project)| {
                Some(Monument {
                    name: name.clone(),
                    province: project.province?,
                    tier: project.development_tier,
                })
            })
            .collect();

        let mut religion_countries = HashMap::new();
        for (_, country) in &save.game.countries {
            if country.num_of_cities > 0
                && let Some(religion) = &country.religion
            {
                *religion_countries.entry(religion.clone()).or_default() += 1;
            }
        }

        Self {
            geo,
            names,
            areas,
            culture_groups,
            overlords,
            subjects,
            enemies,
            defenders,
            truces,
            advisors,
            triggered,
            monuments,
            religion_countries,
        }
    }

    fn geo(&self, id: ProvinceId) -> Geo {
        self.geo
            .get(usize::from(id.as_u16()))
            .copied()
            .unwrap_or_default()
    }

    fn area(&self, id: ProvinceId) -> Option<&Area> {
        self.geo(id).area.map(|i| &self.areas[usize::from(i)])
    }

    fn area_name(&self, id: ProvinceId) -> Option<&str> {
        self.area(id).map(|x| x.name.as_str())
    }

    fn name(&self, index: Option<u16>) -> Option<&str> {
        self.names.get(usize::from(index?)).map(String::as_str)
    }

    /// The state of a country that a province is in, if the area is one
    pub(crate) fn state(&self, id: ProvinceId, tag: CountryTag) -> Option<&AreaState> {
        self.area(id)?.states.iter().find(|x| x.country == tag)
    }

    fn culture_group(&self, culture: &str) -> Option<&str> {
        let i = self
            .culture_groups
            .binary_search_by(|(c, _)| c.as_str().cmp(culture))
            .ok()?;
        Some(self.culture_groups[i].1.as_str())
    }
}

/// The resolver's memory of a save: lookups and the modifiers of each
/// country, computed when first needed.
#[derive(Debug, Default)]
pub(crate) struct ModifierCache {
    world: OnceLock<World>,
    countries: Box<[OnceLock<CountryModifiers>]>,
}

impl ModifierCache {
    pub(crate) fn new(countries: usize) -> Self {
        Self {
            world: OnceLock::new(),
            countries: (0..countries).map(|_| OnceLock::new()).collect(),
        }
    }
}

/// Resolves the modifiers of the countries and provinces of a save.
#[derive(Debug, Clone, Copy)]
pub struct ModifierResolver<'w, 'g> {
    ws: &'w Eu4Workspace<'g>,
    catalog: ModifierCatalog<'g>,
    pub(crate) world: &'w World,
}

impl<'g> Eu4Workspace<'g> {
    /// The modifier resolver
    pub fn modifiers(&self) -> ModifierResolver<'_, 'g> {
        let catalog = self.game.modifiers();
        let world = self.modifier_cache.world.get_or_init(|| World::new(self));
        ModifierResolver {
            ws: self,
            catalog,
            world,
        }
    }
}

impl<'w, 'g> ModifierResolver<'w, 'g> {
    pub fn catalog(&self) -> ModifierCatalog<'g> {
        self.catalog
    }

    fn country(&self, tag: CountryTag) -> Option<(CountryTag, &'w Country)> {
        let country = self.ws.query.save_country(&tag)?;
        Some((country.tag, country.country))
    }

    /// The modifiers of a country
    pub fn country_modifiers(&self, tag: CountryTag) -> Option<&'w CountryModifiers> {
        let save_country = self.ws.query.save_country(&tag)?;
        let cell = self.ws.modifier_cache.countries.get(save_country.id)?;
        Some(cell.get_or_init(|| {
            let contributions =
                Contributions::new(self.collect_country(save_country.tag, save_country.country));
            let mut totals = vec![0; self.catalog.key_count()].into_boxed_slice();
            let certain = |x: &&Contribution| x.certainty == Certainty::Certain;
            for x in contributions.iter().filter(certain) {
                totals[x.key.index()] += x.value;
            }
            CountryModifiers {
                totals,
                contributions,
            }
        }))
    }

    /// The modifiers of an owned province
    pub fn province_modifiers(&self, id: ProvinceId) -> Option<ProvinceModifiers<'w>> {
        let province = self.ws.query.save().game.provinces.get(&id)?;
        let owner = province.owner?;
        let country = self.country_modifiers(owner)?;
        let local = Contributions::new(self.collect_province(id, province, owner));
        Some(ProvinceModifiers {
            id,
            owner,
            country,
            local,
        })
    }

    /// The type of a subject, like "vassal"
    fn subject_type_label(&self, tag: CountryTag) -> Option<String> {
        let (_, kind) = self.world.overlords.get(&tag)?;
        let label = self.ws.game.localize(&format!("{kind}_title"));
        Some(label.map_or_else(|| kind.replace('_', " "), str::to_lowercase))
    }

    /// The English name of the row of a contribution, falling back to the
    /// script name of its source
    pub fn row_label(&self, row: ModifierRowId) -> String {
        let row = self.catalog.row_by_id(row);
        // The names of technologies are those of other sources too, like the
        // university
        if row.kind() == ModifierSourceKind::Technology && row.role() != ModifierRole::AheadOfTime {
            return format!("{} technology {}", row.name().to_uppercase(), row.part());
        }
        let label = row.label().or_else(|| {
            (row.kind() == ModifierSourceKind::Idea)
                .then(|| self.catalog.source_label(row.kind(), row.name()))
                .flatten()
        });
        let label = label.or_else(|| self.ws.game.localize(row.name()));

        // Without color codes, like "§YGolden Era§!", and what the game
        // fills in, like "[Root.GetAdjective] District"
        let mut out = String::new();
        let mut chars = label.unwrap_or_default().chars();
        while let Some(c) = chars.next() {
            match c {
                '§' => drop(chars.next()),
                '[' => drop(chars.find(|c| *c == ']')),
                c => out.push(c),
            }
        }
        let out = out.split_whitespace().collect::<Vec<_>>().join(" ");
        if !out.is_empty() {
            return out;
        }
        let name = row.name().replace('_', " ");
        let (first, rest) = name.split_at(name.chars().next().map_or(0, char::len_utf8));
        first.to_uppercase() + rest
    }
}
