use pdx_map::{R16, Rgb};
use serde::{Deserialize, Serialize};

#[derive(
    Debug,
    Clone,
    Copy,
    PartialEq,
    Eq,
    Hash,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    bitcode::Encode,
    bitcode::Decode,
)]
#[serde(transparent)]
pub struct ColorIdx(R16);

impl ColorIdx {
    pub const fn new(idx: u16) -> Self {
        Self(R16::new(idx))
    }

    pub const fn value(self) -> u16 {
        self.0.value()
    }
}

impl From<R16> for ColorIdx {
    fn from(value: R16) -> Self {
        ColorIdx(value)
    }
}

impl From<ColorIdx> for R16 {
    fn from(value: ColorIdx) -> Self {
        value.0
    }
}

#[derive(Debug, Clone, bitcode::Encode, bitcode::Decode)]
pub struct GameLocation {
    pub name: String,
    pub terrain: Terrain,
    pub color_id: Option<ColorIdx>,
}

#[derive(Debug, Clone)]
pub struct RawGameLocationData {
    pub name: String,
    pub color_id: Rgb,
    pub color_idx: ColorIdx,
    pub terrain: Terrain,
    pub coordinates: (u16, u16),
}

#[derive(Debug, Default, Copy, Clone, PartialEq, Eq, Hash, bitcode::Encode, bitcode::Decode)]
pub enum Terrain {
    #[default]
    Other,
    Impassable,
    Sea,
    Lake,
}

impl Terrain {
    /// Seas and lakes. Both take the water color and neither has an owner.
    pub fn is_water(&self) -> bool {
        matches!(self, Terrain::Sea | Terrain::Lake)
    }

    pub fn is_sea(&self) -> bool {
        matches!(self, Terrain::Sea)
    }

    pub fn is_passable(&self) -> bool {
        matches!(self, Terrain::Other)
    }

    pub fn is_surround_fillable(&self) -> bool {
        matches!(self, Terrain::Lake | Terrain::Impassable)
    }
}
