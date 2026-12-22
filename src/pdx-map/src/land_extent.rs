use crate::{WorldPoint, WorldRect};

/// A gap wider than this share of the world width splits land into clusters.
const CLUSTER_GAP: f32 = 0.05;

/// A cluster stays in the extent when it has at least 1 / `CLUSTER_SHARE` of
/// the points of the largest cluster.
const CLUSTER_SHARE: usize = 2;

/// The area that holds the main land of one country, on a world that wraps
/// from east to west. A small cluster far from the rest, such as a colony, is
/// left out, because a frame across an ocean shows little of the land.
///
/// The area goes the short way around the world, so it can end east of
/// `world_width`. None when there are no points.
pub fn main_land_extent(
    mut points: Vec<WorldPoint<f32>>,
    world_width: f32,
) -> Option<WorldRect<f32>> {
    // Cut the world open at the widest gap, which can be the one across its
    // east edge, and move the land west of the cut one world east.
    points.sort_by(|a, b| a.x.total_cmp(&b.x));
    let gap_before = |i: usize| match i.checked_sub(1) {
        Some(west) => points[i].x - points[west].x,
        None => points[0].x + world_width - points[points.len() - 1].x,
    };
    let start = (0..points.len()).max_by(|&a, &b| gap_before(a).total_cmp(&gap_before(b)))?;
    for point in &mut points[..start] {
        point.x += world_width;
    }
    points.rotate_left(start);

    // A colony can be at the same longitude as its country, so also split
    // the land from north to south.
    let gap = world_width * CLUSTER_GAP;
    let mut points = main_clusters(&points, |p| p.x, gap);
    points.sort_by(|a, b| a.y.total_cmp(&b.y));
    WorldRect::bounding(main_clusters(&points, |p| p.y, gap))
}

/// The narrowest area that holds all of `areas`, on a world that wraps from
/// east to west. None when there are no areas.
pub fn enclosing_extent(areas: &[WorldRect<f32>], world_width: f32) -> Option<WorldRect<f32>> {
    // The narrowest area starts at the west edge of one of them. The others
    // move by whole worlds to follow it.
    areas
        .iter()
        .filter_map(|start| {
            WorldRect::bounding(areas.iter().flat_map(|area| {
                let worlds = ((start.origin.x - area.origin.x) / world_width).ceil();
                let (x, y) = (area.origin.x + worlds * world_width, area.origin.y);
                [
                    WorldPoint::new(x, y),
                    WorldPoint::new(x + area.size.width, y + area.size.height),
                ]
            }))
        })
        .min_by(|a, b| a.size.width.total_cmp(&b.size.width))
}

/// The points of the clusters that are not much smaller than the largest.
/// The points are sorted by `key`.
fn main_clusters(
    sorted: &[WorldPoint<f32>],
    key: impl Fn(&WorldPoint<f32>) -> f32,
    gap: f32,
) -> Vec<WorldPoint<f32>> {
    let clusters = || sorted.chunk_by(|a, b| key(b) - key(a) <= gap);
    let largest = clusters().map(<[_]>::len).max().unwrap_or(0);
    clusters()
        .filter(|cluster| cluster.len() * CLUSTER_SHARE >= largest)
        .flatten()
        .copied()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::WorldSize;

    const WORLD: f32 = 8192.0;

    fn line(x: f32, y: f32, n: usize) -> Vec<WorldPoint<f32>> {
        (0..n).map(|i| WorldPoint::new(x + i as f32, y)).collect()
    }

    /// The area of the main land of all countries.
    fn extent<const N: usize>(countries: [Vec<WorldPoint<f32>>; N]) -> WorldRect<f32> {
        let areas = countries.map(|points| main_land_extent(points, WORLD).unwrap());
        enclosing_extent(&areas, WORLD).unwrap()
    }

    #[test]
    fn no_points_have_no_extent() {
        assert_eq!(main_land_extent(Vec::new(), WORLD), None);
        assert_eq!(enclosing_extent(&[], WORLD), None);
    }

    #[test]
    fn an_extent_goes_the_short_way_around_the_world() {
        let points = vec![
            WorldPoint::new(WORLD - 10.0, 0.0),
            WorldPoint::new(10.0, 0.0),
        ];
        let rect = extent([points]);
        assert_eq!(rect.size.width, 20.0);
        assert_eq!(rect.center().x, WORLD);
    }

    #[test]
    fn a_far_colony_is_left_out() {
        let mut points = line(500.0, 300.0, 20);
        points.push(WorldPoint::new(5000.0, 900.0));
        let rect = extent([points]);
        assert_eq!(rect.size.width, 19.0);
        assert_eq!(rect.size.height, 0.0);
    }

    #[test]
    fn a_colony_at_the_same_longitude_is_left_out() {
        let mut points = line(500.0, 300.0, 20);
        points.push(WorldPoint::new(505.0, 4000.0));
        let rect = extent([points]);
        assert_eq!(rect.origin.y, 300.0);
        assert_eq!(rect.size.height, 0.0);
    }

    #[test]
    fn two_large_clusters_stay() {
        let mut points = line(1000.0, 0.0, 20);
        points.extend(line(3000.0, 0.0, 15));
        let rect = extent([points]);
        assert_eq!(rect.size.width, 2014.0);
    }

    #[test]
    fn a_small_country_next_to_a_large_one_stays() {
        let large = line(1000.0, 0.0, 200);
        let small = vec![WorldPoint::new(3000.0, 100.0)];
        let rect = extent([large, small]);
        assert_eq!(rect.origin.x, 1000.0);
        assert_eq!(rect.size.width, 2000.0);
        assert_eq!(rect.size.height, 100.0);
    }

    #[test]
    fn the_narrowest_span_can_start_at_any_area() {
        // On a world 1000 wide, 820..1500 holds all three areas.
        let area = |x: f32, width: f32| {
            WorldRect::new(WorldPoint::new(x, 0.0), WorldSize::new(width, 0.0))
        };
        let areas = [area(0.0, 400.0), area(500.0, 0.0), area(820.0, 0.0)];
        let rect = enclosing_extent(&areas, 1000.0).unwrap();
        assert_eq!(rect.origin.x, 820.0);
        assert_eq!(rect.size.width, 680.0);
    }

    #[test]
    fn countries_join_across_the_east_edge() {
        let west = line(10.0, 0.0, 5);
        let east = line(WORLD - 30.0, 0.0, 5);
        let rect = extent([west, east]);
        assert_eq!(rect.size.width, 44.0);
        assert_eq!(rect.origin.x, WORLD - 30.0);
    }
}
