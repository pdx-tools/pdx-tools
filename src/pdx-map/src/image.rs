use crate::renderer::GUARD_BAND;

/// One vertical strip of a wide image: its left edge and its width in the
/// image, both in pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Strip {
    pub x: u32,
    pub width: u32,
}

/// How to render an image that is too wide for one render target, so that
/// borders continue across the seams between strips.
///
/// Every strip renders on a target [`render_width`](Self::render_width)
/// wide, which leaves room for the full guard band. Each strip keeps the
/// first [`Strip::width`] columns of its render; only the last strip can be
/// narrower than the render.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StripPlan {
    render_width: u32,
    strips: Vec<Strip>,
}

impl StripPlan {
    /// Plan the fewest strips for an image `width` pixels wide, on a GPU
    /// with textures up to `max_texture` pixels wide. An image narrow enough
    /// is one strip.
    pub fn new(width: u32, max_texture: u32) -> Self {
        let count = width.div_ceil(max_texture - 2 * GUARD_BAND).max(1);
        let render_width = width.div_ceil(count);
        let strips = (0..count)
            .map(|i| {
                let x = i * render_width;
                Strip {
                    x,
                    width: render_width.min(width - x),
                }
            })
            .collect();
        Self {
            render_width,
            strips,
        }
    }

    /// Width of the render target that every strip renders on
    pub fn render_width(&self) -> u32 {
        self.render_width
    }

    pub fn strips(&self) -> &[Strip] {
        &self.strips
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_plans_use_the_fewest_strips_that_keep_the_guard_band() {
        let strips = |width| {
            let plan = StripPlan::new(width, 8192);
            let strips: Vec<_> = plan.strips().iter().map(|s| (s.x, s.width)).collect();
            (plan.render_width(), strips)
        };

        // EU4 fits in one strip
        assert_eq!(strips(5632), (5632, vec![(0, 5632)]));

        // EU5 needs three; the last one is two pixels narrower
        assert_eq!(
            strips(16384),
            (5462, vec![(0, 5462), (5462, 5462), (10924, 5460)])
        );

        // The guard band is on each side
        let widest = 8192 - 2 * GUARD_BAND;
        assert_eq!(strips(widest), (widest, vec![(0, widest)]));
        let half = widest / 2;
        assert_eq!(
            strips(widest + 1),
            (half + 1, vec![(0, half + 1), (half + 1, half)])
        );
    }
}
