use eu4save::{CountryTag, ProvinceId};
pub use schemas::eu4::ProvinceKind;

#[derive(Debug, Clone, PartialEq)]
pub struct GameProvince<'a> {
    pub id: ProvinceId,
    pub kind: ProvinceKind,
    /// The key of a land province's terrain in map/terrain.txt, like
    /// `coastal_desert`
    pub terrain: Option<&'a str>,
    pub province_is_on_an_island: bool,
    pub center_x: u16,
    pub center_y: u16,
    pub climate: schemas::eu4::Climate,
    /// Whether it borders a sea, or None for game data compiled without it
    pub has_port: Option<bool>,
}

impl GameProvince<'_> {
    pub fn is_habitable(&self) -> bool {
        self.kind == ProvinceKind::Land
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct GameCountry {
    pub tag: CountryTag,
    pub culturegfx: String,
}
