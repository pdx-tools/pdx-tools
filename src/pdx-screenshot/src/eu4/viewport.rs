use eu4game::game::Game;
use eu4save::query::Query;
use pdx_map::{HemisphereSize, PhysicalSize, WorldPoint, WorldRect, WorldSize};

pub(super) const EU4_HEMISPHERE_SIZE: HemisphereSize<u32> = HemisphereSize::new(2816, 2048);
pub(super) const EU4_WORLD_SIZE: WorldSize<u32> = EU4_HEMISPHERE_SIZE.world();
pub(super) const OUTPUT_IMAGE_SIZE: PhysicalSize<u32> = PhysicalSize::new(1200, 630);
/// Multiplayer draws the map short of the output height. The remaining rows are
/// the ocean band that holds the date overlay, so this must stay narrower than
/// the world and short enough to leave room for the rasterized date.
pub(super) const MP_MAP_IMAGE_SIZE: PhysicalSize<u32> = PhysicalSize::new(1200, 570);

fn centered_viewport(center: WorldPoint<u32>, size: WorldSize<u32>) -> WorldRect<u32> {
    let half_size = size / 2;
    let x =
        (center.x as i64 - half_size.width as i64).rem_euclid(EU4_WORLD_SIZE.width as i64) as u32;
    let y = center
        .y
        .saturating_sub(half_size.height)
        .min(EU4_WORLD_SIZE.height.saturating_sub(size.height));

    WorldRect::new(WorldPoint::new(x, y), size)
}

/// Calculate viewport for single-player (centered on capital)
pub fn calculate_sp_viewport(center: WorldPoint<u32>) -> WorldRect<u32> {
    const OUTPUT_WORLD_SIZE: WorldSize<u32> =
        WorldSize::new(OUTPUT_IMAGE_SIZE.width, OUTPUT_IMAGE_SIZE.height);

    centered_viewport(center, OUTPUT_WORLD_SIZE)
}

/// Calculate viewport for multiplayer (full world)
pub fn calculate_mp_viewport() -> WorldRect<u32> {
    // Use the full map height and crop the east/west edges.
    // Apply most of the crop to the Americas to keep East Asia in view.
    let width = EU4_WORLD_SIZE.height * MP_MAP_IMAGE_SIZE.width / MP_MAP_IMAGE_SIZE.height;
    let horizontal_crop = EU4_WORLD_SIZE
        .width
        .checked_sub(width)
        .expect("multiplayer output must be narrower than the world");
    WorldRect::new(
        WorldPoint::new(horizontal_crop * 3 / 4, 0),
        WorldSize::new(width, EU4_WORLD_SIZE.height),
    )
}

/// Get the player's capital coordinates for single-player viewport placement.
pub fn player_capital_anchor(query: &Query, game: &Game) -> Option<(u16, u16)> {
    let player_tag = &query.save().meta.player;
    let country = query.country(player_tag)?;
    let capital_id = country.capital;
    let capital_prov = game.get_province(&capital_id)?;

    Some((capital_prov.center_x, capital_prov.center_y))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multiplayer_viewport_covers_output_aspect() {
        let viewport = calculate_mp_viewport();

        assert_eq!(viewport.size.width, 4311);
        assert_eq!(viewport.size.height, EU4_WORLD_SIZE.height);
        assert_eq!(viewport.origin.x, 990);
        assert_eq!(viewport.origin.y, 0);
    }

    #[test]
    fn singleplayer_viewport_wraps_x_and_clamps_y() {
        let viewport = calculate_sp_viewport(WorldPoint::new(100, 100));

        assert_eq!(viewport.size.width, OUTPUT_IMAGE_SIZE.width);
        assert_eq!(viewport.size.height, OUTPUT_IMAGE_SIZE.height);
        assert_eq!(viewport.origin.x, 5132);
        assert_eq!(viewport.origin.y, 0);

        let viewport = calculate_sp_viewport(WorldPoint::new(5500, 2000));

        assert_eq!(viewport.origin.x, 4900);
        assert_eq!(viewport.origin.y, 1418);
    }
}
