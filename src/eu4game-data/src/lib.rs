/// The compiled assets of one version of the game
#[derive(Debug)]
pub struct Release {
    /// The directory of the assets in `assets/game/eu4`, like `1.37`
    pub name: &'static str,
    /// The minor version of the game, like 37
    pub minor: u16,
    /// The game data, as bitcode
    #[cfg(feature = "embedded")]
    pub game_data: &'static [u8],
    /// The color index of each province on the map, as little-endian
    /// u16s. Like the map, it is empty after a minimal compile.
    #[cfg(feature = "embedded-screenshot")]
    pub color_index: &'static [u8],
    /// The provinces, which `pdx_map::MapBundle` reads
    #[cfg(feature = "embedded-screenshot")]
    pub map: &'static [u8],
}

// The compiled releases, ascending by version
include!(concat!(env!("OUT_DIR"), "/releases.rs"));

/// The minor version of the latest release
pub const LATEST_MINOR: u16 = match RELEASES {
    [.., latest] => latest.minor,
    [] => 29,
};

/// The release for a minor version, which is the latest for a version without
/// a release of its own. None if no assets are compiled.
pub fn release(minor: u16) -> Option<&'static Release> {
    let exact = RELEASES.iter().find(|x| x.minor == minor);
    exact.or(RELEASES.last())
}

impl Release {
    /// The position in [`RELEASES`], for a cache with a slot per release
    pub fn index(&self) -> usize {
        let index = RELEASES.iter().position(|x| x.name == self.name);
        index.expect("a release of the table")
    }
}
