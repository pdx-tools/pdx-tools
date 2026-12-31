//! The provinces as `pdx_map` draws them

use eu4save::ProvinceId;
use pdx_map::{GpuColor, GpuLocationIdx, LocationArrays, LocationFlags, LocationId};
use serde::Deserialize;

use crate::{
    map::{DIMMED_ALPHA, WASTELAND},
    workspace::Eu4Workspace,
};

type Rgba = [u8; 4];

/// The map modes give land that no country owns this alpha.
const UNOWNED_ALPHA: u8 = 128;

/// The borders to draw
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct MapBorders {
    /// Between all provinces, once the map is close enough
    pub province: bool,
    /// Between provinces of different countries
    pub country: bool,
    /// Between provinces that the map mode paints differently
    pub map_mode: bool,
}

/// The colors of a map mode, with RGBA for each province in color index order
#[derive(Debug, Clone, Copy)]
pub struct ProvinceColors<'a> {
    pub primary: &'a [u8],
    /// The stripes, or the primary color for none
    pub secondary: &'a [u8],
    /// The color of the owner
    pub country: &'a [u8],
}

fn gpu_color(color: Rgba) -> GpuColor {
    let [r, g, b, alpha] = color;
    match alpha {
        _ if alpha == WASTELAND[3] => GpuColor::IMPASSABLE,
        UNOWNED_ALPHA => GpuColor::UNOWNED,
        _ => GpuColor::from_rgb(r, g, b),
    }
}

/// A border runs between neighbors with different keys.
fn border_key(borders: MapBorders, primary: Rgba, country: Rgba) -> u32 {
    let primary = u32::from_le_bytes(primary);
    let country = u32::from_le_bytes(country);
    match (borders.country, borders.map_mode) {
        (_, false) => country,
        (false, true) => primary,
        // Mixes the bits, as the two are often the same color
        (true, true) => country.wrapping_mul(0x9E37_79B1) ^ primary,
    }
}

fn paint(
    arrays: &mut LocationArrays,
    kinds: &[LocationFlags],
    colors: ProvinceColors<'_>,
    borders: MapBorders,
    lit: &[u16],
) {
    let layers = [colors.primary, colors.secondary, colors.country].map(|x| x.as_chunks::<4>().0);
    // When the filter leaves out land, the sea and the land of no country go with it.
    let is_filtered = layers[0].iter().any(|x| x[3] == DIMMED_ALPHA);
    for (i, &kind) in kinds.iter().enumerate() {
        let is_dimmed = is_filtered && layers[0][i][3] != u8::MAX;
        // Only the look differs: a border does not run where the filter ends.
        let [primary, secondary, country] = layers.map(|x| match x[i] {
            [r, g, b, DIMMED_ALPHA] => [r, g, b, 255],
            color => color,
        });
        let mut flags = kind;

        if is_dimmed {
            flags.set(LocationFlags::DIMMED);
        }

        if !borders.province {
            flags.set(LocationFlags::NO_LOCATION_BORDERS);
        }

        // The edge between owned and unowned land is a country border.
        let unowned =
            primary[3] == UNOWNED_ALPHA || (borders.country && country[3] == UNOWNED_ALPHA);
        if kind == LocationFlags::empty() && unowned {
            flags.set(LocationFlags::UNOWNED);
        }

        let is_water = [LocationFlags::WATER, LocationFlags::LAKE]
            .iter()
            .any(|&x| kind.contains(x));
        let fill = if is_water {
            GpuColor::WATER
        } else {
            gpu_color(primary)
        };
        // A naval battle stripes the sea.
        let stripes = if primary == secondary {
            fill
        } else {
            gpu_color(secondary)
        };

        let mut location = arrays.get_mut(GpuLocationIdx::new(i as u16));
        location.set_primary_color(fill);
        location.set_secondary_color(stripes);
        location.set_border_color(GpuColor::from_packed(border_key(borders, primary, country)));
        *location.flags_mut() = flags;
    }
    for &index in lit {
        arrays
            .get_mut(GpuLocationIdx::new(index))
            .flags_mut()
            .set(LocationFlags::PICKED);
    }
}

impl Eu4Workspace<'_> {
    /// The map with these colors. A location ID is a province ID, or 0 for a
    /// color that no province has. `lit` are the provinces to outline.
    pub fn paint_provinces(
        &self,
        colors: ProvinceColors<'_>,
        borders: MapBorders,
        lit: &[ProvinceId],
    ) -> LocationArrays {
        let mut ids = vec![LocationId::new(0); self.color_index.len()];
        for province in self.game.provinces() {
            let index = self.color_index[usize::from(province.id.as_u16())];
            ids[usize::from(index)] = LocationId::new(u32::from(province.id.as_u16()));
        }
        let lit: Vec<_> = lit
            .iter()
            .filter_map(|x| self.color_index.get(usize::from(x.as_u16())).copied())
            .collect();
        let mut arrays = LocationArrays::from_locations(&ids);
        paint(&mut arrays, &self.province_kinds(), colors, borders, &lit);
        arrays
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RED: Rgba = [200, 0, 0, 255];
    const BLUE: Rgba = [0, 0, 200, 255];
    const GOLD: Rgba = [200, 200, 0, 255];
    const UNOWNED: Rgba = [94, 94, 94, UNOWNED_ALPHA];
    const LAND: LocationFlags = LocationFlags::empty();

    /// Paint provinces of a kind, primary, secondary and country color.
    fn painted<const N: usize>(
        provinces: [(LocationFlags, Rgba, Rgba, Rgba); N],
        (country, map_mode): (bool, bool),
    ) -> LocationArrays {
        let mut arrays = LocationArrays::allocate(N);
        paint(
            &mut arrays,
            &provinces.map(|x| x.0),
            ProvinceColors {
                primary: provinces.map(|x| x.1).as_flattened(),
                secondary: provinces.map(|x| x.2).as_flattened(),
                country: provinces.map(|x| x.3).as_flattened(),
            },
            MapBorders {
                province: true,
                country,
                map_mode,
            },
            &[],
        );
        arrays
    }

    #[test]
    fn borders_follow_the_settings() {
        // Red's two provinces have different religions, and blue shares one
        // of them.
        let provinces = [
            (LAND, GOLD, GOLD, RED),
            (LAND, BLUE, BLUE, RED),
            (LAND, BLUE, BLUE, BLUE),
        ];
        for (settings, within_red, red_and_blue) in [
            ((true, false), false, true),
            ((false, true), true, false),
            ((true, true), true, true),
        ] {
            let arrays = painted(provinces, settings);
            let keys = arrays.buffers().border_colors();
            assert_eq!(keys[0] != keys[1], within_red, "{settings:?}");
            assert_eq!(keys[1] != keys[2], red_and_blue, "{settings:?}");
        }
    }

    #[test]
    fn only_land_is_unowned() {
        let arrays = painted(
            [LAND, LocationFlags::WATER].map(|x| (x, UNOWNED, UNOWNED, UNOWNED)),
            (true, false),
        );
        let unowned = [0, 1]
            .map(|i: usize| arrays.buffers().state_flags()[i].contains(LocationFlags::UNOWNED));
        assert_eq!(unowned, [true, false]);
    }

    #[test]
    fn a_filter_dims_all_but_its_countries() {
        let dimmed = |provinces: [(LocationFlags, Rgba); 3]| {
            let arrays = painted(provinces.map(|(kind, x)| (kind, x, x, RED)), (true, true));
            let data = arrays.buffers();
            // Dimmed land keeps its color, and has no border with the same land in the filter.
            assert_eq!(data.primary_colors()[..2], [gpu_color(GOLD); 2]);
            assert_eq!(data.border_colors()[0], data.border_colors()[1]);
            [0, 1, 2].map(|i: usize| data.state_flags()[i].contains(LocationFlags::DIMMED))
        };
        let [r, g, b, _] = GOLD;
        let left_out = [r, g, b, DIMMED_ALPHA];
        let sea = (LocationFlags::WATER, WASTELAND);
        assert_eq!(
            dimmed([(LAND, GOLD), (LAND, left_out), sea]),
            [false, true, true]
        );
        assert_eq!(dimmed([(LAND, GOLD), (LAND, GOLD), sea]), [false; 3]);
    }

    #[test]
    fn the_sea_keeps_its_color_but_shows_naval_battles() {
        let arrays = painted(
            [GOLD, RED].map(|x| (LocationFlags::WATER, GOLD, x, GOLD)),
            (true, true),
        );
        let data = arrays.buffers();
        assert_eq!(data.primary_colors(), [GpuColor::WATER; 2]);
        assert_eq!(data.secondary_colors(), [GpuColor::WATER, gpu_color(RED)]);
    }
}
