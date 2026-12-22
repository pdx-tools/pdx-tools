use super::{WorldRows, pixel_under};
use crate::{HemisphereSize, PhysicalSize, R16, World, WorldPoint, WorldRect, WorldSize};
use std::fmt::{self, Display};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Aabb {
    min: WorldPoint<u16>,
    max: WorldPoint<u16>,
}

impl Aabb {
    pub const fn empty() -> Self {
        Self {
            min: WorldPoint::new(u16::MAX, u16::MAX),
            max: WorldPoint::new(0, 0),
        }
    }

    pub const fn new(min: WorldPoint<u16>, max: WorldPoint<u16>) -> Self {
        Self { min, max }
    }

    #[inline]
    pub fn min(&self) -> WorldPoint<u16> {
        self.min
    }

    #[inline]
    pub fn max(&self) -> WorldPoint<u16> {
        self.max
    }

    #[inline]
    pub fn intersects(&self, other: &Self) -> bool {
        (self.min.x <= other.max.x)
            & (self.max.x >= other.min.x)
            & (self.min.y <= other.max.y)
            & (self.max.y >= other.min.y)
    }
}

impl Display for Aabb {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[{}-{}]", self.min, self.max)
    }
}

// Divide the world into 64x64 tiles and group locations that occur in each
// time.
const TILE_SIZE: u16 = 64;

/// A world coordinate as the index stores it. Sixteen bits keep the runs
/// small, so the index only takes a world whose size fits.
type StoredCoord = u16;

/// A world coordinate narrowed for storage, or `None` when it does not fit.
fn to_stored(value: u32) -> Option<StoredCoord> {
    StoredCoord::try_from(value).ok()
}

/// A stored coordinate widened back to a world coordinate.
fn from_stored(value: StoredCoord) -> u32 {
    u32::from(value)
}

/// One horizontal run of a location's pixels, from `x_start` to `x_end`
/// inclusive.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Span {
    y: StoredCoord,
    x_start: StoredCoord,
    x_end: StoredCoord,
}

/// Where every location lies on the map, built from a [`World`] or from its
/// rows with a [`SpatialIndexBuilder`]: the locations that touch each tile,
/// and every horizontal run of each location's pixels. The runs cover every
/// pixel, so the index answers what is at a point without the world.
#[derive(Debug, PartialEq, Eq)]
pub struct SpatialIndex {
    size: WorldSize<u32>,
    tiles_wide: u16,
    tiles_tall: u16,
    tile_offsets: Vec<u32>,
    tile_ranges: Vec<(R16, R16)>,
    span_offsets: Vec<u32>,
    spans: Vec<Span>,
    /// The bounds of each location's runs, `[x_min, y_min, x_max, y_max]`,
    /// which rule out most of the locations in a tile before a search of
    /// their runs
    bounds: Vec<[StoredCoord; 4]>,
}

impl SpatialIndex {
    /// # Panics
    ///
    /// When the world is wider or taller than the index's 16-bit coordinates
    /// hold (65,535).
    #[cfg_attr(
        feature = "tracing",
        tracing::instrument(name = "pdx-map.spatial-index.build", skip_all, level = "info")
    )]
    pub fn from_world(world: &World) -> Self {
        let mut builder = SpatialIndexBuilder::new(world.west().size());
        builder.push(world.as_rows());
        builder.finish()
    }

    /// Coarse query: union of tile hits across all `rects`. Clears `out`
    /// before writing.
    pub fn query(&self, rects: &[Aabb], out: &mut LocationBitset) {
        out.reset(self.len());
        for rect in rects {
            self.fill_coarse(*rect, &mut out.words);
        }
    }

    /// Like [`query`](Self::query), then clears any bit whose spans don't
    /// intersect at least one of the rects.
    pub fn query_exact(&self, rects: &[Aabb], out: &mut LocationBitset) {
        self.query(rects, out);

        for word_idx in 0..out.words.len() {
            let mut word = out.words[word_idx];
            while word != 0 {
                let bit = word.trailing_zeros() as usize;
                let bit_mask = 1u64 << bit;
                word &= !bit_mask;

                let spans = self.spans_of(R16::new((word_idx * 64 + bit) as u16));
                if !rects.iter().any(|r| spans_intersect_rect(spans, *r)) {
                    out.words[word_idx] &= !bit_mask;
                }
            }
        }
    }

    fn fill_coarse(&self, query_aabb: Aabb, bitset: &mut [u64]) {
        let qmin = query_aabb.min();
        let qmax = query_aabb.max();
        let tx_start = qmin.x / TILE_SIZE;
        let ty_start = qmin.y / TILE_SIZE;
        let tx_end = (qmax.x / TILE_SIZE).min(self.tiles_wide.saturating_sub(1));
        let ty_end = (qmax.y / TILE_SIZE).min(self.tiles_tall.saturating_sub(1));

        if tx_start > tx_end || ty_start > ty_end {
            return;
        }

        for ty in ty_start..=ty_end {
            for tx in tx_start..=tx_end {
                let idx = ty as usize * self.tiles_wide as usize + tx as usize;
                let lo = self.tile_offsets[idx] as usize;
                let hi = self.tile_offsets[idx + 1] as usize;
                for &(start, end) in &self.tile_ranges[lo..hi] {
                    set_bitrange(bitset, start.value() as usize, end.value() as usize);
                }
            }
        }
    }

    /// The location at `point`, with the same wrap and clamp as
    /// [`World::at`].
    pub fn location_at(&self, point: WorldPoint<f32>) -> R16 {
        let pixel = pixel_under(point, self.size);
        let stored = |value| to_stored(value).expect("a pixel of the world fits");
        let (x, y) = (stored(pixel.x), stored(pixel.y));
        let tile = (y / TILE_SIZE) as usize * self.tiles_wide as usize + (x / TILE_SIZE) as usize;
        let lo = self.tile_offsets[tile] as usize;
        let hi = self.tile_offsets[tile + 1] as usize;
        let ranges = &self.tile_ranges[lo..hi];

        // A tile with one location needs no search.
        if let [(start, end)] = ranges
            && start == end
        {
            return *start;
        }

        ranges
            .iter()
            .flat_map(|(start, end)| start.value()..=end.value())
            .map(R16::new)
            .find(|&loc| {
                let [x_min, y_min, x_max, y_max] = self.bounds[usize::from(loc.value())];
                (x_min..=x_max).contains(&x)
                    && (y_min..=y_max).contains(&y)
                    && spans_contain(self.spans_of(loc), x, y)
            })
            .expect("every pixel belongs to a location in its tile")
    }

    /// The location the map draws at `point`, in a view of `view` drawn
    /// on `surface`. Zoomed in past one world pixel per output pixel, the
    /// renderer smooths the outlines of locations, and this takes the same
    /// steps as its `upscaled_id` in `resolve.wgsl`, so that a pick lands
    /// on the location drawn under it.
    pub fn location_drawn_at(
        &self,
        point: WorldPoint<f32>,
        view: WorldRect<f32>,
        surface: PhysicalSize<u32>,
    ) -> R16 {
        let pixel = [
            view.size.width / surface.width.max(1) as f32,
            view.size.height / surface.height.max(1) as f32,
        ];
        if pixel[0] >= 1.0 {
            return self.location_at(point);
        }

        let origin = [view.origin.x, view.origin.y];
        let output = [
            ((point.x - origin[0]) / pixel[0]).floor() as i32,
            ((point.y - origin[1]) / pixel[1]).floor() as i32,
        ];
        let world = [0, 1].map(|i| origin[i] + (output[i] as f32 + 0.5) * pixel[i]);
        let p = world.map(|w| w - 0.5);
        let base = p.map(|p| p.floor() as i32);
        let t = [p[0] - p[0].floor(), p[1] - p[1].floor()];
        let id = |x: i32, y: i32| self.location_at(WorldPoint::new(x as f32 + 0.5, y as f32 + 0.5));

        let inner = [
            id(base[0], base[1]),
            id(base[0] + 1, base[1]),
            id(base[0], base[1] + 1),
            id(base[0] + 1, base[1] + 1),
        ];
        let [a, b, c, d] = inner;
        if a == b && a == c && a == d {
            return a;
        }

        const CORE: f32 = 0.3;
        let near = t.map(|t| i32::from(t >= 0.5));
        let offset = [0, 1].map(|i| t[i] - near[i] as f32);
        let center = [0, 1].map(|i| (base[i] + near[i]) as f32 + 0.5);
        if offset[0] * offset[0] + offset[1] * offset[1] < CORE * CORE
            || (0..2).all(|i| ((center[i] - origin[i]) / pixel[i]).floor() as i32 == output[i])
        {
            return inner[(near[1] * 2 + near[0]) as usize];
        }

        let (wx, wy) = (cubic(t[0]), cubic(t[1]));
        let mut total = [0.0f32; 4];
        let (mut count_a, mut count_b) = (0, 0);
        for j in 0..4 {
            for i in 0..4 {
                let loc = id(base[0] + i - 1, base[1] + j - 1);
                let w = wx[i as usize] * wy[j as usize];
                for (total, candidate) in total.iter_mut().zip(inner) {
                    if loc == candidate {
                        *total += w;
                    }
                }
                count_a += u32::from(loc == a);
                count_b += u32::from(loc == b);
            }
        }

        if a == d && b == c && a != b && count_a != count_b {
            return if count_a < count_b {
                if (t[0] - t[1]).abs() < 0.5 { a } else { b }
            } else if (t[0] + t[1] - 1.0).abs() < 0.5 {
                b
            } else {
                a
            };
        }

        let mut best = 0;
        for k in 1..4 {
            if total[k] > total[best] {
                best = k;
            }
        }
        inner[best]
    }

    /// The pixel that stands for the middle of `loc`: the middle of its middle
    /// run, with runs in row order. It belongs to `loc`, also when `loc` wraps
    /// around the map. `None` when `loc` is not on the map.
    pub fn point_of(&self, loc: R16) -> Option<WorldPoint<u32>> {
        let spans = self.spans_of(loc);
        let span = spans.get(spans.len() / 2)?;
        let x = span.x_start + (span.x_end - span.x_start) / 2;
        Some(WorldPoint::new(from_stored(x), from_stored(span.y)))
    }

    /// The [`point_of`](Self::point_of) every location, indexed by location.
    pub fn points(&self) -> impl ExactSizeIterator<Item = Option<WorldPoint<u32>>> + '_ {
        (0..self.len()).map(|loc| self.point_of(R16::new(loc as u16)))
    }

    /// The runs of `loc`, sorted by `(y, x_start)`. Empty when `loc` is not
    /// on the map.
    fn spans_of(&self, loc: R16) -> &[Span] {
        let idx = loc.value() as usize;
        match (self.span_offsets.get(idx), self.span_offsets.get(idx + 1)) {
            (Some(&lo), Some(&hi)) => &self.spans[lo as usize..hi as usize],
            _ => &[],
        }
    }

    pub fn len(&self) -> usize {
        self.span_offsets.len().saturating_sub(1)
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// The runs are kept in chunks of this many, so the list never has to move
/// to grow.
const RUN_CHUNK: usize = 1 << 16;

/// A run and the location it belongs to.
#[derive(Debug, Clone, Copy)]
struct Run {
    location: R16,
    span: Span,
}

/// Builds a [`SpatialIndex`] from the rows of a world, given top to bottom
/// in as many bands as the caller likes, so the whole world never has to be
/// in memory.
#[derive(Debug)]
pub struct SpatialIndexBuilder {
    size: WorldSize<u32>,
    hemisphere_width: StoredCoord,
    tiles_wide: u16,
    tiles_tall: u16,
    /// The row that comes next.
    next_row: u32,
    /// Every run so far, in row order.
    runs: Vec<Vec<Run>>,
    /// The locations in each tile of the row of tiles in progress.
    tile_row: Vec<Vec<R16>>,
    tile_offsets: Vec<u32>,
    tile_ranges: Vec<(R16, R16)>,
    max_location: Option<R16>,
}

impl SpatialIndexBuilder {
    /// A builder for a world of two hemispheres of `hemisphere` size.
    ///
    /// # Panics
    ///
    /// When the world is wider or taller than the index's 16-bit coordinates
    /// hold (65,535).
    pub fn new(hemisphere: HemisphereSize<u32>) -> Self {
        let size = hemisphere.world();
        let (Some(world_width), Some(world_height)) =
            (to_stored(size.width), to_stored(size.height))
        else {
            panic!("a {size} world does not fit the spatial index's 16-bit coordinates");
        };
        let tiles_wide = world_width.div_ceil(TILE_SIZE);
        let tiles_tall = world_height.div_ceil(TILE_SIZE);
        let mut tile_offsets = Vec::with_capacity(tiles_wide as usize * tiles_tall as usize + 1);
        tile_offsets.push(0);
        Self {
            size,
            hemisphere_width: world_width / 2,
            tiles_wide,
            tiles_tall,
            next_row: 0,
            runs: Vec::new(),
            tile_row: vec![Vec::new(); tiles_wide as usize],
            tile_offsets,
            tile_ranges: Vec::new(),
            max_location: None,
        }
    }

    /// Add `rows`, which start where the rows already added end.
    ///
    /// # Panics
    ///
    /// When `rows` are not as wide as the world's hemispheres, do not start
    /// at the next row, or go past the world's last row.
    pub fn push(&mut self, rows: WorldRows<'_>) {
        assert_eq!(
            rows.width().value,
            u32::from(self.hemisphere_width),
            "rows must be as wide as the world's hemispheres"
        );
        assert_eq!(
            rows.first_row(),
            self.next_row,
            "rows must come top to bottom"
        );
        assert!(
            rows.height() <= self.size.height - self.next_row,
            "rows go past the bottom of a {} world",
            self.size
        );
        for (west, east) in rows.rows() {
            // Below the height, which fits.
            let y = self.next_row as StoredCoord;
            self.push_half_row(west, 0, y);
            self.push_half_row(east, self.hemisphere_width, y);
            self.next_row += 1;
            if self.next_row.is_multiple_of(u32::from(TILE_SIZE))
                || self.next_row == self.size.height
            {
                self.close_tile_row();
            }
        }
    }

    /// The index of every row.
    ///
    /// # Panics
    ///
    /// When rows are missing.
    pub fn finish(self) -> SpatialIndex {
        assert_eq!(
            self.next_row, self.size.height,
            "the index needs every row of the world"
        );

        // Group the runs by location. A location's runs stay in row order,
        // west half before east half, which sorts them by (y, x_start).
        let location_capacity = self
            .max_location
            .map_or(1, |max| usize::from(max.value()) + 1);
        let mut span_offsets = vec![0u32; location_capacity + 1];
        for run in self.runs.iter().flatten() {
            span_offsets[usize::from(run.location.value()) + 1] += 1;
        }
        for i in 1..span_offsets.len() {
            span_offsets[i] += span_offsets[i - 1];
        }

        let empty = Span {
            y: 0,
            x_start: 0,
            x_end: 0,
        };
        let mut spans = vec![empty; span_offsets[location_capacity] as usize];
        let mut cursors = span_offsets[..location_capacity].to_vec();
        for chunk in self.runs {
            for run in chunk {
                let slot = &mut cursors[usize::from(run.location.value())];
                spans[*slot as usize] = run.span;
                *slot += 1;
            }
        }
        let bounds = span_offsets
            .windows(2)
            .map(|pair| {
                spans[pair[0] as usize..pair[1] as usize].iter().fold(
                    [StoredCoord::MAX, StoredCoord::MAX, 0, 0],
                    |[x0, y0, x1, y1], span| {
                        [
                            x0.min(span.x_start),
                            y0.min(span.y),
                            x1.max(span.x_end),
                            y1.max(span.y),
                        ]
                    },
                )
            })
            .collect();

        SpatialIndex {
            size: self.size,
            tiles_wide: self.tiles_wide,
            tiles_tall: self.tiles_tall,
            tile_offsets: self.tile_offsets,
            tile_ranges: self.tile_ranges,
            span_offsets,
            spans,
            bounds,
        }
    }

    fn push_half_row(&mut self, row: &[R16], mut x: StoredCoord, y: StoredCoord) {
        for group in row.chunk_by(|a, b| a == b) {
            // A run is at most a hemisphere wide, which fits.
            let x_end = x + (group.len() as StoredCoord - 1);
            self.push_run(Run {
                location: group[0],
                span: Span {
                    y,
                    x_start: x,
                    x_end,
                },
            });
            x = x_end + 1;
        }
    }

    fn push_run(&mut self, run: Run) {
        self.max_location = self.max_location.max(Some(run.location));
        let tiles =
            usize::from(run.span.x_start / TILE_SIZE)..=usize::from(run.span.x_end / TILE_SIZE);
        for tile in &mut self.tile_row[tiles] {
            if tile.last() != Some(&run.location) {
                tile.push(run.location);
            }
        }

        match self.runs.last_mut() {
            Some(chunk) if chunk.len() < RUN_CHUNK => chunk.push(run),
            _ => {
                let mut chunk = Vec::with_capacity(RUN_CHUNK);
                chunk.push(run);
                self.runs.push(chunk);
            }
        }
    }

    /// Store the locations of each tile in the row of tiles that just ended.
    /// Equal locations are merged, and consecutive ones become one range,
    /// as neighboring locations usually have neighboring ids.
    fn close_tile_row(&mut self) {
        for tile in &mut self.tile_row {
            tile.sort_unstable();
            let mut i = 0;
            while i < tile.len() {
                let start = tile[i];
                let mut end = start;
                let mut j = i + 1;
                while j < tile.len() && tile[j].value() <= end.value().saturating_add(1) {
                    if tile[j].value() == end.value().saturating_add(1) {
                        end = tile[j];
                    }
                    j += 1;
                }
                self.tile_ranges.push((start, end));
                i = j;
            }
            tile.clear();
            self.tile_offsets.push(self.tile_ranges.len() as u32);
        }
    }
}

/// Whether one of `spans`, sorted by `(y, x_start)`, covers pixel `(x, y)`.
fn spans_contain(spans: &[Span], x: StoredCoord, y: StoredCoord) -> bool {
    // One number for the row and the column, so that each step of the search is one comparison
    let key = |y: StoredCoord, x: StoredCoord| u32::from(y) << 16 | u32::from(x);
    let idx = spans.partition_point(|span| key(span.y, span.x_end) < key(y, x));
    spans
        .get(idx)
        .is_some_and(|span| span.y == y && span.x_start <= x)
}

fn spans_intersect_rect(spans: &[Span], rect: Aabb) -> bool {
    let y_min = rect.min().y;
    let y_max = rect.max().y;
    let x_min = rect.min().x;
    let x_max = rect.max().x;

    let start = spans.partition_point(|span| span.y < y_min);
    for span in &spans[start..] {
        if span.y > y_max {
            break;
        }
        if span.x_end >= x_min && span.x_start <= x_max {
            return true;
        }
    }

    false
}

/// Reusable scratch buffer for [`SpatialIndex`] queries. Construct once and
/// pass into [`SpatialIndex::query`] / [`SpatialIndex::query_exact`] to avoid
/// per-call allocations on hot paths.
#[derive(Debug, Default)]
pub struct LocationBitset {
    words: Vec<u64>,
}

impl LocationBitset {
    pub fn new() -> Self {
        Self { words: Vec::new() }
    }

    pub fn drain(&mut self) -> Drain<'_> {
        Drain {
            words: &mut self.words,
            word_idx: 0,
        }
    }

    pub fn count(&self) -> usize {
        self.words.iter().map(|w| w.count_ones() as usize).sum()
    }

    pub fn clear(&mut self) {
        self.words.fill(0);
    }

    pub fn contains(&self, index: R16) -> bool {
        let index = index.value() as usize;
        let word = index / 64;
        let bit = index % 64;
        self.words
            .get(word)
            .is_some_and(|value| value & (1u64 << bit) != 0)
    }

    pub fn set(&mut self, index: R16) {
        let index = index.value() as usize;
        let word = index / 64;
        if word >= self.words.len() {
            self.words.resize(word + 1, 0);
        }
        self.words[word] |= 1u64 << (index % 64);
    }

    fn reset(&mut self, len: usize) {
        let words = len.div_ceil(64);
        self.words.clear();
        self.words.resize(words, 0);
    }
}

pub struct Drain<'a> {
    words: &'a mut [u64],
    word_idx: usize,
}

impl<'a> Iterator for Drain<'a> {
    type Item = R16;

    fn next(&mut self) -> Option<Self::Item> {
        while self.word_idx < self.words.len() {
            let word = self.words[self.word_idx];
            if word != 0 {
                let bit = word.trailing_zeros() as usize;
                self.words[self.word_idx] = word & (word - 1);
                return Some(R16::new((self.word_idx * 64 + bit) as u16));
            }
            self.word_idx += 1;
        }
        None
    }

    fn count(self) -> usize {
        self.words[self.word_idx..]
            .iter()
            .map(|w| w.count_ones() as usize)
            .sum()
    }
}

#[inline]
fn set_bitrange(bitset: &mut [u64], start: usize, end: usize) {
    let lo_word = start >> 6;
    let hi_word = end >> 6;
    let lo_bit = start & 63;
    let hi_bit = end & 63;
    if lo_word == hi_word {
        bitset[lo_word] |= (!0u64 >> (63 - hi_bit)) & (!0u64 << lo_bit);
    } else {
        bitset[lo_word] |= !0u64 << lo_bit;
        for word in bitset.iter_mut().take(hi_word).skip(lo_word + 1) {
            *word = !0u64;
        }
        bitset[hi_word] |= !0u64 >> (63 - hi_bit);
    }
}

/// Weights of the four texels around a position `t` past the second of
/// them, as `cubic` in `resolve.wgsl`
fn cubic(t: f32) -> [f32; 4] {
    const BLUR: f32 = 0.85;
    let t2 = t * t;
    let catmull_rom = [
        t * (-0.5 + t * (1.0 - 0.5 * t)),
        1.0 + t2 * (-2.5 + 1.5 * t),
        t * (0.5 + t * (2.0 - 1.5 * t)),
        t2 * (-0.5 + 0.5 * t),
    ];
    let s = 1.0 - t;
    let b_spline = [
        s * s * s / 6.0,
        (4.0 + t2 * (-6.0 + 3.0 * t)) / 6.0,
        (4.0 + s * s * (-6.0 + 3.0 * s)) / 6.0,
        t2 * t / 6.0,
    ];
    // As WGSL's mix, for the same rounding
    [0, 1, 2, 3].map(|i| catmull_rom[i] * (1.0 - BLUR) + b_spline[i] * BLUR)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Hemisphere, units::HemisphereLength};

    fn coarse(index: &SpatialIndex, rect: Aabb) -> Vec<R16> {
        let mut out = LocationBitset::new();
        index.query(&[rect], &mut out);
        out.drain().collect()
    }

    fn exact(index: &SpatialIndex, rect: Aabb) -> Vec<R16> {
        let mut out = LocationBitset::new();
        index.query_exact(&[rect], &mut out);
        out.drain().collect()
    }

    fn world_from_halves(west: Vec<u16>, east: Vec<u16>, hemisphere_width: u32) -> World {
        let west = west.into_iter().map(R16::new).collect::<Vec<_>>();
        let east = east.into_iter().map(R16::new).collect::<Vec<_>>();

        World::builder(
            Hemisphere::new(west, HemisphereLength::new(hemisphere_width)),
            Hemisphere::new(east, HemisphereLength::new(hemisphere_width)),
        )
        .build()
    }

    fn world_from_grid(grid: Vec<u16>, world_width: u16) -> World {
        assert!(world_width.is_multiple_of(2));
        let hemisphere_width = world_width / 2;
        let height = grid.len() / world_width as usize;
        let mut west = Vec::with_capacity(hemisphere_width as usize * height);
        let mut east = Vec::with_capacity(hemisphere_width as usize * height);

        for row in grid.chunks_exact(world_width as usize) {
            west.extend(
                row[..hemisphere_width as usize]
                    .iter()
                    .copied()
                    .map(R16::new),
            );
            east.extend(
                row[hemisphere_width as usize..]
                    .iter()
                    .copied()
                    .map(R16::new),
            );
        }

        World::builder(
            Hemisphere::new(west, HemisphereLength::new(hemisphere_width as u32)),
            Hemisphere::new(east, HemisphereLength::new(hemisphere_width as u32)),
        )
        .build()
    }

    /// Small worlds with a location that wraps around the map, one across
    /// the hemisphere seam, one with a hole, single pixels at tile and
    /// hemisphere corners, stripes of many locations in a tile, an id that is
    /// not on the map (8), and a world smaller than a tile.
    fn sample_worlds() -> Vec<World> {
        let (width, height) = (160, 70);
        let mut grid = vec![1; width * height];
        for y in 0..height {
            for x in 0..width {
                let id = match (x, y) {
                    (0..5 | 155.., 0..10) => 0,
                    (70..90, 20..40) => 2,
                    (20..30, 40..50) => 4,
                    (10..50, 30..) => 3,
                    (100..140, 50..60) => 9 + ((x / 3 + y) % 4) as u16,
                    _ => continue,
                };
                grid[y * width + x] = id;
            }
        }
        for (x, y, id) in [
            (79, 0, 5),
            (80, 69, 6),
            (159, 69, 7),
            (63, 63, 13),
            (64, 64, 14),
        ] {
            grid[y * width + x] = id;
        }

        vec![
            world_from_grid(grid, width as u16),
            world_from_halves(vec![0, 1, 2, 3], vec![4, 5, 6, 7], 2),
            // Wider than a byte, as real maps are
            world_from_grid(
                (0..2 * 600).map(|i| (i % 600 / 3 % 5) as u16).collect(),
                600,
            ),
        ]
    }

    #[test]
    fn test_aabb_size() {
        use std::mem::size_of;

        assert_eq!(size_of::<Aabb>(), 8);
        assert_eq!(size_of::<WorldPoint<u16>>(), 4);
        assert_eq!(size_of::<Span>(), 6);
    }

    #[test]
    fn test_aabb_new() {
        let aabb = Aabb::new(WorldPoint::new(10, 20), WorldPoint::new(30, 40));
        assert_eq!(aabb.min(), WorldPoint::new(10, 20));
        assert_eq!(aabb.max(), WorldPoint::new(30, 40));
    }

    #[test]
    fn test_aabb_intersects() {
        let aabb1 = Aabb::new(WorldPoint::new(10, 10), WorldPoint::new(20, 20));
        let aabb2 = Aabb::new(WorldPoint::new(15, 15), WorldPoint::new(25, 25));
        let aabb3 = Aabb::new(WorldPoint::new(30, 30), WorldPoint::new(40, 40));

        assert!(aabb1.intersects(&aabb2));
        assert!(aabb2.intersects(&aabb1));

        assert!(!aabb1.intersects(&aabb3));
        assert!(!aabb3.intersects(&aabb1));

        let aabb4 = Aabb::new(WorldPoint::new(20, 20), WorldPoint::new(30, 30));
        assert!(aabb1.intersects(&aabb4));
    }

    #[test]
    fn test_aabb_display() {
        let aabb = Aabb::new(WorldPoint::new(10, 20), WorldPoint::new(100, 80));
        assert_eq!(format!("{}", aabb), "[(10,20)-(100,80)]");
    }

    #[test]
    fn test_spatial_index_construction() {
        let world = world_from_halves(vec![0, 1, 2, 3], vec![4, 5, 6, 7], 2);
        let index = world.build_spatial_index();

        assert_eq!(index.len(), 8);

        assert_eq!(index.point_of(R16::new(0)), Some(WorldPoint::new(0, 0)));
        assert_eq!(index.point_of(R16::new(1)), Some(WorldPoint::new(1, 0)));
        assert_eq!(index.point_of(R16::new(4)), Some(WorldPoint::new(2, 0)));
    }

    #[test]
    fn point_of_is_near_the_middle_of_the_location() {
        // Location 0 fills the west half of 3 rows, x = 0..=7.
        let row = [[0; 8], [1; 8]].concat();
        let world = world_from_grid(row.repeat(3), 16);
        let index = world.build_spatial_index();
        assert_eq!(index.point_of(R16::new(0)), Some(WorldPoint::new(3, 1)));
    }

    #[test]
    fn test_aabb_index_query() {
        let world = world_from_halves(
            vec![0; TILE_SIZE as usize],
            vec![1; TILE_SIZE as usize],
            TILE_SIZE as u32,
        );
        let index = world.build_spatial_index();

        let query = Aabb::new(WorldPoint::new(0, 0), WorldPoint::new(TILE_SIZE - 1, 0));
        let results = coarse(&index, query);

        assert!(results.contains(&R16::new(0)));

        assert!(!results.contains(&R16::new(1)));
    }

    #[test]
    fn wrapping_location_not_matched_in_middle() {
        let width = TILE_SIZE * 4;
        let height = TILE_SIZE;
        let mut grid = vec![1; width as usize * height as usize];
        grid[0] = 0;
        grid[width as usize - 1] = 0;
        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);

        let mid = Aabb::new(
            WorldPoint::new(TILE_SIZE * 2, 0),
            WorldPoint::new(TILE_SIZE * 2, 0),
        );
        let results = coarse(&index, mid);

        assert!(!results.contains(&R16::new(0)));
    }

    #[test]
    fn wrapping_location_matched_at_either_edge() {
        let width = TILE_SIZE * 4;
        let height = TILE_SIZE;
        let mut grid = vec![1; width as usize * height as usize];
        grid[0] = 0;
        grid[width as usize - 1] = 0;
        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);

        let left = Aabb::new(WorldPoint::new(0, 0), WorldPoint::new(0, 0));
        assert!(coarse(&index, left).contains(&R16::new(0)));

        let right_x = world.size().width as u16 - 1;
        let right = Aabb::new(WorldPoint::new(right_x, 0), WorldPoint::new(right_x, 0));
        assert!(coarse(&index, right).contains(&R16::new(0)));
    }

    #[test]
    fn concave_location_does_not_match_interior_gap_tile() {
        let width = TILE_SIZE * 4;
        let height = TILE_SIZE * 3;
        let mut grid = vec![1; width as usize * height as usize];

        for y in 0..height {
            for x in 0..(TILE_SIZE * 2) {
                let is_left_arm = x < TILE_SIZE;
                let is_top_arm = y < TILE_SIZE;
                let is_bottom_arm = y >= TILE_SIZE * 2;
                if is_left_arm || is_top_arm || is_bottom_arm {
                    grid[y as usize * width as usize + x as usize] = 0;
                }
            }
        }

        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);

        let interior = Aabb::new(
            WorldPoint::new(TILE_SIZE + 1, TILE_SIZE + 1),
            WorldPoint::new(TILE_SIZE + 1, TILE_SIZE + 1),
        );
        assert!(!coarse(&index, interior).contains(&R16::new(0)));

        let on_arm = Aabb::new(
            WorldPoint::new(0, TILE_SIZE + 1),
            WorldPoint::new(0, TILE_SIZE + 1),
        );
        assert!(coarse(&index, on_arm).contains(&R16::new(0)));
    }

    #[test]
    fn location_spanning_tile_boundary_matched_from_either_tile() {
        let width = TILE_SIZE * 2;
        let height = TILE_SIZE;
        let mut grid = vec![1; width as usize * height as usize];
        grid[(TILE_SIZE - 1) as usize] = 0;
        grid[TILE_SIZE as usize] = 0;
        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);

        let left = Aabb::new(
            WorldPoint::new(TILE_SIZE - 1, 0),
            WorldPoint::new(TILE_SIZE - 1, 0),
        );
        assert!(coarse(&index, left).contains(&R16::new(0)));

        let right = Aabb::new(WorldPoint::new(TILE_SIZE, 0), WorldPoint::new(TILE_SIZE, 0));
        assert!(coarse(&index, right).contains(&R16::new(0)));
    }

    #[test]
    fn point_query_returns_locations_at_that_pixel() {
        let width = TILE_SIZE * 2;
        let height = TILE_SIZE;
        let mut grid = vec![1; width as usize * height as usize];
        grid[5] = 0;
        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);

        let point = Aabb::new(WorldPoint::new(5, 0), WorldPoint::new(5, 0));
        assert!(coarse(&index, point).contains(&R16::new(0)));
    }

    #[test]
    fn query_exact_excludes_locations_in_tile_but_outside_rect() {
        let width = TILE_SIZE * 2;
        let height = TILE_SIZE;
        let mut grid = vec![1; width as usize * height as usize];

        for y in 0..32 {
            for x in 0..32 {
                grid[y * width as usize + x] = 0;
            }
        }

        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);
        let query = Aabb::new(WorldPoint::new(40, 40), WorldPoint::new(60, 60));

        assert!(coarse(&index, query).contains(&R16::new(0)));
        assert!(!exact(&index, query).contains(&R16::new(0)));
    }

    #[test]
    fn query_exact_includes_locations_with_overlapping_pixels() {
        let width = TILE_SIZE * 2;
        let height = TILE_SIZE;
        let mut grid = vec![1; width as usize * height as usize];

        for y in 10..=20 {
            for x in 10..=20 {
                grid[y * width as usize + x] = 0;
            }
        }

        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);
        let query = Aabb::new(WorldPoint::new(10, 10), WorldPoint::new(20, 20));

        assert!(exact(&index, query).contains(&R16::new(0)));
    }

    #[test]
    fn query_exact_handles_concave_locations() {
        let width = TILE_SIZE * 2;
        let height = TILE_SIZE;
        let mut grid = vec![1; width as usize * height as usize];

        for y in 0..48 {
            for x in 0..48 {
                let is_left_arm = x < 16;
                let is_top_arm = y < 16;
                let is_bottom_arm = y >= 32;
                if is_left_arm || is_top_arm || is_bottom_arm {
                    grid[y * width as usize + x] = 0;
                }
            }
        }

        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);
        let interior = Aabb::new(WorldPoint::new(24, 24), WorldPoint::new(28, 28));

        assert!(coarse(&index, interior).contains(&R16::new(0)));
        assert!(!exact(&index, interior).contains(&R16::new(0)));
    }

    #[test]
    fn query_exact_handles_wrapping_location() {
        let width = TILE_SIZE * 4;
        let height = TILE_SIZE;
        let mut grid = vec![1; width as usize * height as usize];
        grid[0] = 0;
        grid[width as usize - 1] = 0;
        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);

        let mid = Aabb::new(
            WorldPoint::new(TILE_SIZE * 2, 0),
            WorldPoint::new(TILE_SIZE * 2, 0),
        );
        assert!(!exact(&index, mid).contains(&R16::new(0)));

        let left = Aabb::new(WorldPoint::new(0, 0), WorldPoint::new(0, 0));
        assert!(exact(&index, left).contains(&R16::new(0)));

        let right = Aabb::new(WorldPoint::new(width - 1, 0), WorldPoint::new(width - 1, 0));
        assert!(exact(&index, right).contains(&R16::new(0)));
    }

    #[test]
    fn spans_are_sorted_by_y_x_start() {
        let width = TILE_SIZE * 2;
        let height = 4;
        let mut grid = vec![1; width as usize * height as usize];
        grid[0] = 0;
        grid[TILE_SIZE as usize] = 0;
        grid[width as usize] = 0;
        grid[width as usize + TILE_SIZE as usize] = 0;

        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);
        let lo = index.span_offsets[0] as usize;
        let hi = index.span_offsets[1] as usize;

        for window in index.spans[lo..hi].windows(2) {
            assert!((window[0].y, window[0].x_start) < (window[1].y, window[1].x_start));
        }
    }

    #[test]
    fn query_results_are_sorted_and_deduplicated() {
        let width = TILE_SIZE * 4;
        let height = TILE_SIZE * 2;
        let mut grid = vec![3; width as usize * height as usize];

        for y in 0..height {
            for x in 0..width {
                let value = if x < TILE_SIZE * 2 { 1 } else { 2 };
                grid[y as usize * width as usize + x as usize] = value;
            }
        }

        for y in 0..height {
            grid[y as usize * width as usize] = 0;
        }

        let world = world_from_grid(grid, width);
        let index = SpatialIndex::from_world(&world);

        let big = Aabb::new(
            WorldPoint::new(0, 0),
            WorldPoint::new(width - 1, height - 1),
        );
        let results = coarse(&index, big);

        let mut sorted = results.clone();
        sorted.sort();
        assert_eq!(results, sorted, "results must be ascending");

        let mut deduped = results.clone();
        deduped.dedup();
        assert_eq!(results, deduped, "results must be deduplicated");
    }

    #[test]
    fn empty_query_outside_world_returns_nothing() {
        let world = world_from_halves(vec![0; TILE_SIZE as usize], vec![1; TILE_SIZE as usize], 64);
        let index = SpatialIndex::from_world(&world);

        let query = Aabb::new(
            WorldPoint::new(TILE_SIZE * 2, 0),
            WorldPoint::new(TILE_SIZE * 2, 0),
        );

        assert_eq!(coarse(&index, query), Vec::<R16>::new());
    }

    #[test]
    fn location_bitset_supports_preview_membership() {
        let mut bitset = LocationBitset::new();
        let first = R16::new(0);
        let last_in_word = R16::new(63);
        let next_word = R16::new(64);

        bitset.set(first);
        bitset.set(last_in_word);
        bitset.set(next_word);

        assert!(bitset.contains(first));
        assert!(bitset.contains(last_in_word));
        assert!(bitset.contains(next_word));
        assert!(!bitset.contains(R16::new(65)));
        assert_eq!(bitset.count(), 3);

        bitset.clear();

        assert!(!bitset.contains(first));
        assert_eq!(bitset.count(), 0);
    }

    #[test]
    fn index_takes_worlds_up_to_u16_size() {
        let tallest = world_from_halves(vec![0; 65535], vec![1; 65535], 1);
        assert_eq!(tallest.build_spatial_index().len(), 2);
        let widest = world_from_halves(vec![0; 32767], vec![1; 32767], 32767);
        assert_eq!(widest.build_spatial_index().len(), 2);

        let too_wide = world_from_halves(vec![0; 32768], vec![1; 32768], 32768);
        let built = std::panic::catch_unwind(|| too_wide.build_spatial_index());
        assert!(built.is_err());
    }

    #[test]
    fn location_at_agrees_with_world_at() {
        for world in sample_worlds() {
            let index = world.build_spatial_index();
            let size = world.size();
            let (width, height) = (size.width as i32, size.height as i32);
            for y in -3..height + 3 {
                for x in -width - 3..2 * width + 3 {
                    for offset in [0.0, 0.5, 0.999] {
                        let point = WorldPoint::new(x as f32 + offset, y as f32 + offset);
                        assert_eq!(index.location_at(point), world.at(point), "at {point}");
                    }
                }
            }
        }
    }

    /// Feed the builder `world` in bands of `rows` rows.
    fn build_in_bands(world: &World, rows: u32) -> SpatialIndex {
        let mut builder = SpatialIndexBuilder::new(world.west().size());
        for band in world.as_rows().bands(rows) {
            builder.push(band);
        }
        builder.finish()
    }

    #[test]
    fn index_is_the_same_in_any_bands() {
        let tallest = world_from_halves(vec![0; 65535], vec![1; 65535], 1);
        for world in sample_worlds().iter().chain([&tallest]) {
            let whole = world.build_spatial_index();
            for band in [1, 3, 64, 65] {
                assert_eq!(build_in_bands(world, band), whole, "bands of {band}");
            }
        }
    }

    #[test]
    fn builder_takes_exactly_the_rows_of_the_world_in_order() {
        let world = world_from_halves(vec![0, 1, 2, 3], vec![4, 5, 6, 7], 2);
        let [top, bottom] = world.as_rows().bands(1).collect::<Vec<_>>()[..] else {
            panic!("two rows");
        };
        let size = world.west().size();

        let mut builder = SpatialIndexBuilder::new(size);
        builder.push(top);
        assert!(std::panic::catch_unwind(|| builder.finish()).is_err());

        let mut builder = SpatialIndexBuilder::new(size);
        let out_of_order = std::panic::catch_unwind(move || builder.push(bottom));
        assert!(out_of_order.is_err());

        let mut builder = SpatialIndexBuilder::new(size);
        builder.push(world.as_rows());
        let extra = std::panic::catch_unwind(move || builder.push(top));
        assert!(extra.is_err());

        let rows = world.as_rows();
        let partial_row = std::panic::catch_unwind(|| {
            WorldRows::new(0, &rows.west()[..3], &rows.east()[..3], rows.width())
        });
        assert!(partial_row.is_err());
    }

    #[test]
    fn point_of_belongs_to_the_location() {
        for world in sample_worlds() {
            let index = world.build_spatial_index();
            let mut on_map = LocationBitset::new();
            for &loc in world.rows().flatten() {
                on_map.set(loc);
            }

            for (loc, point) in index.points().enumerate() {
                let loc = R16::new(loc as u16);
                assert_eq!(point.is_some(), on_map.contains(loc), "{loc:?}");
                if let Some(point) = point {
                    let point = WorldPoint::new(point.x as f32, point.y as f32);
                    assert_eq!(world.at(point), loc, "{loc:?} at {point}");
                }
            }
        }
    }
}
