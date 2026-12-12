use crate::{GameDataError, GameProvince, modifiers::ModifierCatalog};
pub use eu4game_data::LATEST_MINOR;
use eu4save::{CountryTag, ProvinceId};
use std::{collections::HashMap, sync::OnceLock};

#[derive(Debug)]
pub struct LocalizedCountry {
    pub name: String,
    pub adjective: String,
}

#[derive(Debug)]
pub struct GameReligion<'a> {
    pub index: usize,
    pub id: &'a str,
    pub name: &'a str,
    pub color: [u8; 3],
    pub allowed_conversions: Vec<&'a str>,
    pub negotiate_convert_on_dominant_religion: bool,
    pub force_convert_on_break: bool,
}

#[derive(Debug)]
pub struct LandUnit<'a> {
    pub name: &'a str,
    pub kind: LandUnitKind,
}

#[derive(Debug)]
pub enum LandUnitKind {
    Infantry,
    Cavalry,
    Artillery,
}

#[derive(Debug)]
pub struct NavalUnit<'a> {
    pub name: &'a str,
    pub kind: NavalUnitKind,
}

#[derive(Debug)]
pub enum NavalUnitKind {
    HeavyShip,
    LightShip,
    Galley,
    Transport,
}

#[derive(Debug)]
pub struct EntryStringList<'a> {
    pub key: &'a str,
    pub list: Vec<&'a str>,
}

#[derive(Debug, Clone, Copy)]
pub struct Game<'a> {
    data: &'a schemas::eu4::Game<'a>,
}

impl Game<'static> {
    #[cfg(feature = "embedded")]
    pub fn new(version: &eu4save::models::SavegameVersion) -> Self {
        Self::embedded(version.second)
    }

    /// The embedded game data of a minor version, which is that of the
    /// latest version for a minor version without game data of its own
    #[cfg(feature = "embedded")]
    pub fn embedded(minor: u16) -> Self {
        let minor = if eu4game_data::MINORS.contains(&minor) {
            minor
        } else {
            LATEST_MINOR
        };
        Self::cached(minor, || Ok(eu4game_data::game_data(minor)))
            .expect("a minor version with game data")
            .expect("embedded game data to be valid")
    }

    /// The game data of a minor version from its zstd compressed data.bin,
    /// or None for a minor version without game data. Like the embedded game
    /// data, it is decoded once and kept, so later calls skip `data`.
    pub fn from_compressed(minor: u16, data: &[u8]) -> Option<Result<Self, GameDataError>> {
        Self::cached(minor, || {
            Ok(Box::leak(pdx_zstd::decode_all(data)?.into_boxed_slice()))
        })
    }

    /// The game data of a minor version, decoded on first use and kept for
    /// the life of the process, or None for a minor version without game
    /// data. There is one slot for each minor version with game data, so the
    /// cache stays as small as the versions are few.
    fn cached(
        minor: u16,
        data: impl FnOnce() -> Result<&'static [u8], GameDataError>,
    ) -> Option<Result<Self, GameDataError>> {
        static SLOTS: [OnceLock<schemas::eu4::Game<'static>>; eu4game_data::MINORS.len()] =
            [const { OnceLock::new() }; eu4game_data::MINORS.len()];
        let index = eu4game_data::MINORS.iter().position(|&x| x == minor)?;
        let slot = &SLOTS[index];
        let data = match slot.get() {
            Some(data) => data,
            None => match data().and_then(|x| Ok(schemas::eu4::Game::decode(x)?)) {
                Ok(data) => slot.get_or_init(|| data),
                Err(e) => return Some(Err(e)),
            },
        };
        Some(Ok(Self { data }))
    }
}

impl<'a> Game<'a> {
    pub fn localize(&self, key: &str) -> Option<&'a str> {
        lookup(&self.data.localization, key).map(|x| x.value)
    }

    pub fn localize_building(&self, key: &str) -> Option<&'a str> {
        let needle = format!("building_{}", key);
        self.localize(&needle)
    }

    pub fn localize_country_ref(&self, tag: &CountryTag) -> Option<&'a str> {
        let countries = &self.data.countries;
        let idx = countries.binary_search_by_key(&tag.as_str(), |x| x.tag);
        idx.ok().map(|x| countries[x].name)
    }

    pub fn localize_country(&self, tag: &CountryTag) -> Option<String> {
        self.localize_country_ref(tag).map(String::from)
    }

    pub fn localize_trade_company(&self, key: &str) -> String {
        let value = lookup(&self.data.trade_companies, key).map(|x| x.value);
        String::from(value.unwrap_or(key))
    }

    pub fn localize_personality(&self, key: &str) -> String {
        let value = lookup(&self.data.personalities, key).map(|x| x.value);
        String::from(value.unwrap_or(key))
    }

    pub fn advisor_ids(&self) -> impl Iterator<Item = &'a str> + 'a {
        self.data.advisors.iter().map(|x| x.key)
    }

    pub fn localize_advisor(&self, key: &str) -> String {
        let value = lookup(&self.data.advisors, key).map(|x| x.value);
        String::from(value.unwrap_or(key))
    }

    fn province(&self, x: &schemas::eu4::Province) -> GameProvince<'a> {
        GameProvince {
            id: ProvinceId::new(x.id),
            province_is_on_an_island: x.province_is_on_an_island,
            kind: x.kind,
            terrain: x
                .terrain
                .and_then(|t| self.data.terrain.get(usize::from(t)).copied()),
            center_x: x.center_x,
            center_y: x.center_y,
            climate: x.climate,
            has_port: x.has_port,
        }
    }

    pub fn get_province(&self, key: &ProvinceId) -> Option<GameProvince<'a>> {
        let provs = &self.data.provinces;
        let idx = provs.binary_search_by_key(&key.as_u16(), |x| x.id).ok()?;
        Some(self.province(&provs[idx]))
    }

    /// Count of provinces (includes placeholder ones found in save files)
    pub fn total_provinces(&self) -> usize {
        self.data.total_provinces as usize
    }

    /// Iterator provinces (excludes placholder ones)
    pub fn provinces(&self) -> impl Iterator<Item = GameProvince<'a>> + 'a {
        let game = *self;
        self.data.provinces.iter().map(move |x| game.province(x))
    }

    pub fn modifiers(&self) -> ModifierCatalog<'a> {
        ModifierCatalog::new(&self.data.modifiers)
    }

    /// The religion group of a religion, like `christian`
    pub fn religion_group(&self, key: &str) -> Option<&'a str> {
        lookup(&self.data.religions, key).map(|x| x.group)
    }

    pub fn religion(&self, key: &str) -> Option<GameReligion<'a>> {
        let religions = &self.data.religions;
        let idx = religions.binary_search_by_key(&key, |x| x.key).ok()?;
        let res = &religions[idx];

        Some(GameReligion {
            index: idx,
            id: res.key,
            name: res.name,
            color: res.color,
            allowed_conversions: res.allowed_conversion.clone(),
            force_convert_on_break: res.force_convert_on_break,
            negotiate_convert_on_dominant_religion: res.negotiate_convert_on_dominant_religion,
        })
    }

    pub fn continent_provinces(
        &self,
        continent: &str,
    ) -> Option<impl Iterator<Item = ProvinceId> + 'a + use<'a>> {
        lookup(&self.data.continents, continent).map(|x| provinces(&x.value))
    }

    pub fn continents(
        &self,
    ) -> impl Iterator<Item = (&'a str, impl Iterator<Item = ProvinceId> + 'a)> + 'a {
        self.data
            .continents
            .iter()
            .map(|x| (x.key, provinces(&x.value)))
    }

    pub fn superregions(
        &self,
    ) -> impl Iterator<Item = (&'a str, impl Iterator<Item = &'a str> + 'a)> + 'a {
        self.data
            .superregions
            .iter()
            .map(|x| (x.key, x.value.iter().copied()))
    }

    pub fn regions(
        &self,
    ) -> impl Iterator<Item = (&'a str, impl Iterator<Item = &'a str> + 'a)> + 'a {
        self.data
            .regions
            .iter()
            .map(|x| (x.key, x.value.iter().copied()))
    }

    pub fn areas(
        &self,
    ) -> impl Iterator<Item = (&'a str, impl Iterator<Item = ProvinceId> + 'a)> + 'a {
        self.data.areas.iter().map(|x| (x.key, provinces(&x.value)))
    }

    pub fn area_provinces(
        &self,
        area: &str,
    ) -> Option<impl Iterator<Item = ProvinceId> + 'a + use<'a>> {
        lookup(&self.data.areas, area).map(|x| provinces(&x.value))
    }

    pub fn region_provinces(
        &self,
        region: &str,
    ) -> Option<impl Iterator<Item = ProvinceId> + 'a + use<'a>> {
        let game = *self;
        let areas = self.region_areas(region)?;
        Some(
            areas
                .flat_map(move |area| game.area_provinces(area))
                .flatten(),
        )
    }

    pub fn region_areas(
        &self,
        region: &str,
    ) -> Option<impl Iterator<Item = &'a str> + 'a + use<'a>> {
        lookup(&self.data.regions, region).map(|x| x.value.iter().copied())
    }

    pub fn superregion_regions(
        &self,
        superregion: &str,
    ) -> Option<impl Iterator<Item = &'a str> + 'a + use<'a>> {
        lookup(&self.data.superregions, superregion).map(|x| x.value.iter().copied())
    }

    pub fn culture_group_cultures(
        &self,
        group: &str,
    ) -> Option<impl Iterator<Item = &'a str> + 'a + use<'a>> {
        lookup(&self.data.culture_groups, group).map(|x| x.value.iter().copied())
    }

    pub fn culture_groups(&self) -> impl Iterator<Item = EntryStringList<'a>> + 'a {
        self.data
            .culture_groups
            .iter()
            .map(|group| EntryStringList {
                key: group.key,
                list: group.value.clone(),
            })
    }

    pub fn province_area(&self, id: &ProvinceId) -> Option<&'a str> {
        self.data
            .areas
            .iter()
            .find(|entry| entry.value.contains(&id.as_u16()))
            .map(|entry| entry.key)
    }

    pub fn province_area_lookup(&self) -> HashMap<ProvinceId, &'a str> {
        self.areas()
            .flat_map(|(area, provs)| provs.map(move |p| (p, area)))
            .collect()
    }

    pub fn province_region_lookup(&self) -> HashMap<ProvinceId, &'a str> {
        let area_region: HashMap<_, _> = self
            .regions()
            .flat_map(|(region, areas)| areas.map(move |area| (area, region)))
            .collect();
        self.areas()
            .flat_map(|(area, provs)| provs.map(move |p| (p, area)))
            .filter_map(|(p, area)| area_region.get(area).map(|region| (p, *region)))
            .collect()
    }

    pub fn land_units(&self) -> impl Iterator<Item = LandUnit<'a>> + 'a {
        self.data.land_units.iter().map(|x| LandUnit {
            name: x.name,
            kind: match x.kind {
                schemas::eu4::LandUnitKind::Infantry => LandUnitKind::Infantry,
                schemas::eu4::LandUnitKind::Cavalry => LandUnitKind::Cavalry,
                schemas::eu4::LandUnitKind::Artillery => LandUnitKind::Artillery,
            },
        })
    }

    pub fn naval_units(&self) -> impl Iterator<Item = NavalUnit<'a>> + 'a {
        self.data.naval_units.iter().map(|x| NavalUnit {
            name: x.name,
            kind: match x.kind {
                schemas::eu4::NavalUnitKind::HeavyShip => NavalUnitKind::HeavyShip,
                schemas::eu4::NavalUnitKind::LightShip => NavalUnitKind::LightShip,
                schemas::eu4::NavalUnitKind::Galley => NavalUnitKind::Galley,
                schemas::eu4::NavalUnitKind::Transport => NavalUnitKind::Transport,
            },
        })
    }
}

/// Entries sorted by their key
trait Keyed<'a> {
    fn key(&self) -> &'a str;
}

macro_rules! keyed {
    ($($ty:ident),*) => {
        $(impl<'a> Keyed<'a> for schemas::eu4::$ty<'a> {
            fn key(&self) -> &'a str {
                self.key
            }
        })*
    };
}

keyed!(EntryString, EntryStringList, EntryU16List, Religion);

fn lookup<'a, 'b, T: Keyed<'a>>(entries: &'b [T], key: &str) -> Option<&'b T> {
    let idx = entries.binary_search_by_key(&key, |x| x.key()).ok()?;
    Some(&entries[idx])
}

fn provinces(ids: &[u16]) -> impl Iterator<Item = ProvinceId> + '_ {
    ids.iter().copied().map(ProvinceId::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The game data of a minor version, or None to skip a test without it,
    /// unless `PDX_REQUIRE_TEST_ASSETS=1`. Not the latest's in its place.
    fn game(minor: u16) -> Option<Game<'static>> {
        if eu4game_data::MINORS.contains(&minor) {
            return Some(Game::embedded(minor));
        }
        if std::env::var("PDX_REQUIRE_TEST_ASSETS").as_deref() == Ok("1") {
            panic!("no EU4 1.{minor} game data");
        }
        eprintln!("skipped: no EU4 1.{minor} game data");
        None
    }

    #[test]
    fn province_counts() {
        for (minor, total, provinces) in [
            (29, 4693, 3677),
            (30, 4789, 3773),
            (31, 4941, 3925),
            (32, 4941, 3925),
        ] {
            let Some(game) = game(minor) else { continue };
            let counts = (game.total_provinces(), game.provinces().count());
            assert_eq!(counts, (total, provinces), "1.{minor}");
        }
    }

    #[test]
    fn minor_versions_without_game_data_share_the_latest() {
        let Some(latest) = game(LATEST_MINOR) else {
            return;
        };
        for minor in [0, LATEST_MINOR + 1, u16::MAX] {
            assert!(
                std::ptr::eq(Game::embedded(minor).data, latest.data),
                "1.{minor}"
            );
        }
        let first = eu4game_data::MINORS[0];
        if first != LATEST_MINOR {
            assert!(!std::ptr::eq(Game::embedded(first).data, latest.data));
        }
    }

    #[test]
    fn only_land_provinces_have_a_terrain() {
        let Some(game) = game(37) else { return };
        let terrain = |id| game.get_province(&ProvinceId::new(id)).unwrap().terrain;
        assert_eq!(terrain(1), Some("grasslands"), "Stockholm");
        assert_eq!(terrain(354), Some("coastal_desert"));
        assert_eq!(terrain(1252), None, "a sea province");
        assert_eq!(game.localize("coastal_desert"), Some("Coastal Desert"));
    }
}
