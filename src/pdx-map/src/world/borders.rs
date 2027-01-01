use super::{InvalidTiles, WorldTiles};
use crate::hash::FnvBuildHasher;
use crate::{R16, WorldPoint, WorldSize};
use std::collections::HashMap;

/// Where every two neighbors meet, to draw lines along some of the borders of
/// a world.
///
/// A border is a set of steps: the sides of pixels that the two locations
/// share. Those of a world with 13,000 locations take 4 MB.
#[derive(Debug, Clone)]
pub struct WorldBorders {
    size: WorldSize<u32>,
    /// Each pair of neighbors, and where its steps end in `steps`
    pairs: Vec<([R16; 2], u32)>,
    steps: Vec<Step>,
}

/// One side of a pixel. It starts at a corner of the pixel grid, `x` in the
/// high 16 bits and `y` in the next 15, and goes down if the last bit is set,
/// and right if not.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Step(u32);

impl Step {
    fn new(x: usize, y: usize, down: bool) -> Self {
        Self((x as u32) << 16 | (y as u32) << 1 | u32::from(down))
    }

    /// The corners at its ends, with x wrapped around the world
    fn ends(self, world_width: u32) -> [Corner; 2] {
        let (x, y) = (self.0 >> 16, self.0 >> 1 & 0x7fff);
        let end = if self.0 & 1 == 1 {
            (x, y + 1)
        } else {
            ((x + 1) % world_width, y)
        };
        [(x, y), end].map(|(x, y)| Corner(y << 16 | x))
    }
}

/// A corner of the pixel grid: `y` in the high bits and `x` in the low 16
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct Corner(u32);

/// A line along borders, from one end or fork to the next, or around
#[derive(Debug, Clone, PartialEq)]
pub struct BorderLine {
    /// Points about one pixel apart, rounded so that they do not show the
    /// steps of the pixels. A line that crosses the edge of the world goes on
    /// past it.
    pub points: Vec<WorldPoint<f32>>,
    /// Whether the last point meets the first
    pub is_ring: bool,
    /// The length in world pixels of this line and all lines joined to it
    pub joined_length: f32,
    /// Whether this line and the lines joined to it have a loose end. Without
    /// one, they go around something, such as a pocket.
    pub is_open: bool,
}

impl WorldBorders {
    /// # Panics
    ///
    /// When the world is wider than 65,535 or taller than 32,767 pixels.
    pub fn from_tiles(tiles: &WorldTiles) -> Result<Self, InvalidTiles> {
        let size = tiles.hemisphere_size().world();
        assert!(
            size.width <= 0xffff && size.height <= 0x7fff,
            "the corners of a {size} world do not fit a step"
        );

        // The pair in the high bits, so that a sort groups its steps
        let mut found: Vec<u64> = Vec::new();
        let mut above: Vec<R16> = Vec::new();
        let mut row: Vec<R16> = Vec::new();
        tiles.for_each_band(|rows| {
            for (y, (west, east)) in (rows.first_row() as usize..).zip(rows.rows()) {
                row.clear();
                row.extend_from_slice(west);
                row.extend_from_slice(east);
                let mut push = |a: R16, b: R16, step: Step| {
                    let pair = u32::from(a.min(b).value()) << 16 | u32::from(a.max(b).value());
                    found.push(u64::from(pair) << 32 | u64::from(step.0));
                };
                let mut left = row[row.len() - 1];
                for (x, &id) in row.iter().enumerate() {
                    if id != left {
                        push(left, id, Step::new(x, y, true));
                    }
                    left = id;
                }
                for (x, (&a, &b)) in above.iter().zip(&row).enumerate() {
                    if a != b {
                        push(a, b, Step::new(x, y, false));
                    }
                }
                std::mem::swap(&mut above, &mut row);
            }
        })?;
        found.sort_unstable();

        let mut end = 0;
        let pairs = found
            .chunk_by(|a, b| a >> 32 == b >> 32)
            .map(|steps| {
                end += steps.len() as u32;
                let pair = (steps[0] >> 32) as u32;
                let ids = [pair >> 16, pair & 0xffff].map(|id| R16::new(id as u16));
                (ids, end)
            })
            .collect();
        Ok(Self {
            size,
            pairs,
            steps: found.iter().map(|&step| Step(step as u32)).collect(),
        })
    }

    /// Lines along the borders between the neighbors that `draws` picks. It
    /// gets each two neighbors once, in no particular order. Borders that
    /// meet are joined into one line.
    pub fn lines(&self, mut draws: impl FnMut(R16, R16) -> bool) -> Vec<BorderLine> {
        let mut steps: Vec<[Corner; 2]> = Vec::new();
        let mut start = 0;
        for &([a, b], end) in &self.pairs {
            if draws(a, b) {
                let border = &self.steps[start as usize..end as usize];
                steps.extend(border.iter().map(|step| step.ends(self.size.width)));
            }
            start = end;
        }
        self.join(&steps)
    }

    fn join(&self, steps: &[[Corner; 2]]) -> Vec<BorderLine> {
        let mut corners: HashMap<Corner, StepsAt, FnvBuildHasher> =
            HashMap::with_capacity_and_hasher(steps.len(), FnvBuildHasher::default());
        for (i, ends) in steps.iter().enumerate() {
            for &corner in ends {
                corners.entry(corner).or_default().push(i as u32);
            }
        }

        // Lines run between the corners where they end or fork. What is left
        // after those are rings.
        let mut walked = vec![false; steps.len()];
        let mut lines = Vec::new();
        for ends_only in [true, false] {
            for i in 0..steps.len() {
                for from in steps[i] {
                    if !walked[i] && (!ends_only || corners[&from].len != 2) {
                        lines.push(self.walk(steps, &corners, &mut walked, i, from));
                    }
                }
            }
        }

        // Add up the lines that share an end
        let mut groups: Vec<usize> = (0..lines.len()).collect();
        let mut line_at: HashMap<Corner, usize, FnvBuildHasher> = HashMap::default();
        for (i, (ends, _)) in lines.iter().enumerate() {
            for &end in ends {
                let other = *line_at.entry(end).or_insert(i);
                let (a, b) = (root(&mut groups, i), root(&mut groups, other));
                groups[a] = b;
            }
        }
        let mut joined = vec![(0.0, false); lines.len()];
        for (i, (ends, line)) in lines.iter().enumerate() {
            let (length, is_open) = &mut joined[root(&mut groups, i)];
            *length += line.joined_length;
            *is_open |= ends.iter().any(|end| corners[end].len == 1);
        }
        let mut done = Vec::with_capacity(lines.len());
        for (i, (_, mut line)) in lines.into_iter().enumerate() {
            (line.joined_length, line.is_open) = joined[root(&mut groups, i)];
            done.push(line);
        }
        done
    }

    /// The line from `corner` along `step`, to where it ends, forks or is back
    /// at `corner`, with the corners at its ends
    fn walk(
        &self,
        steps: &[[Corner; 2]],
        corners: &HashMap<Corner, StepsAt, FnvBuildHasher>,
        walked: &mut [bool],
        step: usize,
        corner: Corner,
    ) -> ([Corner; 2], BorderLine) {
        let width = self.size.width as f32;
        let mut step = step;
        let mut at = corner;
        let mut points = vec![[(at.0 & 0xffff) as f32, (at.0 >> 16) as f32]];
        loop {
            walked[step] = true;
            let [a, b] = steps[step];
            at = if a == at { b } else { a };
            let last = points[points.len() - 1];
            // A step is one pixel long, so a longer one crossed the edge of
            // the world
            let x = (at.0 & 0xffff) as f32;
            let x = x + ((last[0] - x) / width).round() * width;
            points.push([x, (at.0 >> 16) as f32]);
            let around = &corners[&at];
            let next = around.steps().find(|&next| !walked[next]);
            match next {
                Some(next) if around.len == 2 => step = next,
                _ => break,
            }
        }

        let is_ring = at == corner && corners[&at].len == 2;
        round_off(&mut points, is_ring);
        let length = points
            .windows(2)
            .map(|pair| (pair[1][0] - pair[0][0]).hypot(pair[1][1] - pair[0][1]))
            .sum();
        let line = BorderLine {
            points: points.iter().map(|&[x, y]| WorldPoint::new(x, y)).collect(),
            is_ring,
            joined_length: length,
            is_open: false,
        };
        ([corner, at], line)
    }
}

/// The steps that meet at a corner, at most one in each direction
#[derive(Debug, Clone, Copy, Default)]
struct StepsAt {
    steps: [u32; 4],
    len: u8,
}

impl StepsAt {
    fn push(&mut self, step: u32) {
        self.steps[usize::from(self.len)] = step;
        self.len += 1;
    }

    fn steps(&self) -> impl Iterator<Item = usize> + '_ {
        self.steps[..usize::from(self.len)]
            .iter()
            .map(|&step| step as usize)
    }
}

fn root(groups: &mut [usize], mut i: usize) -> usize {
    while groups[i] != i {
        groups[i] = groups[groups[i]];
        i = groups[i];
    }
    i
}

/// Move each point toward the middle of its neighbors, a few times. That
/// makes the steps of the pixels a line, as the outlines of an upscaled map
/// are, and keeps the line within a pixel of the border. The ends of an open
/// line stay, so that lines still meet.
fn round_off(points: &mut [[f32; 2]], is_ring: bool) {
    const PASSES: usize = 4;
    let last = points.len() - 1;
    for _ in 0..PASSES {
        let first = points[0];
        // The last point of a ring is its first, but can be on another copy
        // of the world
        let around = [0, 1].map(|i| points[last][i] - first[i]);
        let mut before = if is_ring {
            [0, 1].map(|i| points[last - 1][i] - around[i])
        } else {
            first
        };
        for i in usize::from(!is_ring)..last {
            let [here, after] = [points[i], points[i + 1]];
            points[i] = [0, 1].map(|k| (before[k] + 2.0 * here[k] + after[k]) / 4.0);
            before = here;
        }
        if is_ring {
            points[last] = [0, 1].map(|i| points[0][i] + around[i]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{HemisphereLength, WorldRows};

    /// 1 is a block across the edge of the world, 2 and 3 are the halves of a
    /// block in the middle
    #[test]
    fn borders_join_into_rings_and_forks() {
        let id = |x: u32, y: u32| match (x, y) {
            (0..4 | 28..32, 4..12) => 1,
            (12..16, 4..12) => 2,
            (16..20, 4..12) => 3,
            _ => 0,
        };
        let half = |start: u32| {
            let row = move |y| (start..start + 16).map(move |x| R16::new(id(x, y)));
            (0..16).flat_map(row).collect::<Vec<_>>()
        };
        let (west, east) = (half(0), half(16));
        let rows = WorldRows::new(0, &west, &east, HemisphereLength::new(16));
        let borders = WorldBorders::from_tiles(&WorldTiles::from_rows(rows)).unwrap();
        let lines =
            |pairs: &[(u16, u16)]| borders.lines(|a, b| pairs.contains(&(a.value(), b.value())));

        let across = lines(&[(0, 1)]);
        assert_eq!(across.len(), 1);
        assert!(across[0].is_ring && !across[0].is_open);
        // Four sides of 8, less what the corners lose
        assert!((28.0..32.0).contains(&across[0].joined_length));
        let xs = || across[0].points.iter().map(|point| point.x);
        let width = xs().fold(f32::MIN, f32::max) - xs().fold(f32::MAX, f32::min);
        assert!((7.0..=8.0).contains(&width), "{width} wide");

        // Two halves and the line between them meet at two forks
        let halves = lines(&[(0, 2), (0, 3), (2, 3)]);
        assert_eq!(halves.len(), 3);
        for line in &halves {
            assert!(!line.is_ring && !line.is_open);
            assert!((36.0..40.0).contains(&line.joined_length));
        }

        // Half of the outline has two loose ends
        let half = lines(&[(0, 2)]);
        assert_eq!(half.len(), 1);
        assert!(half[0].is_open && !half[0].is_ring);
    }
}
