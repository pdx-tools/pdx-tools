use pdx_map::R16;
use std::num::NonZeroU16;

/// The number of a province in the game files and the save.
///
/// The provinces of a game are numbered from one without a gap. The compiled
/// map keeps that order, so the location index of a province is its number
/// minus one, and no table is needed between the two.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, bitcode::Encode, bitcode::Decode,
)]
pub struct ProvinceId(NonZeroU16);

impl ProvinceId {
    /// `None` for zero, which means no province, and for a number that no map
    /// can hold
    pub fn new(id: u32) -> Option<Self> {
        NonZeroU16::new(u16::try_from(id).ok()?).map(Self)
    }

    pub fn value(self) -> u16 {
        self.0.get()
    }

    /// The province at a location of the compiled map
    pub fn from_location(location: R16) -> Option<Self> {
        NonZeroU16::MIN.checked_add(location.value()).map(Self)
    }

    pub fn location(self) -> R16 {
        R16::new(self.0.get() - 1)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, bitcode::Encode, bitcode::Decode)]
pub enum ProvinceKind {
    Land,
    Sea,
    Lake,
}
