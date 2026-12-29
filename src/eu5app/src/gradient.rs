use pdx_map::GpuColor;
use serde::{Deserialize, Serialize};

use crate::color::{Hsv, UnitRgb};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum GradientScale {
    Linear,
    Log,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum GradientPalette {
    Eu5,
    /// Losses in the first half and gains in the second, as far as each other from the zero
    /// between them.
    Change,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct GradientConfig {
    pub scale: GradientScale,
    pub palette: GradientPalette,
    pub min_value: f64,
    pub mid_value: f64,
    pub max_value: f64,
}

/// Hue in degrees, then saturation and value from 0 to 1
type HsvStop = (f32, f32, f32);

/// From EU5 game\loading_screen\common\defines\graphic\00_graphics.txt
const EU5_STOPS: [HsvStop; 6] = [
    (0.0, 0.85, 0.015),  // MAP_COLOR_MIN - near black
    (0.0, 0.85, 0.34),   // MAP_COLOR_LOW - dark red
    (46.8, 0.95, 0.75),  // MAP_COLOR_MID - golden yellow
    (111.6, 0.90, 0.60), // MAP_COLOR_HIGH - muted green
    (111.6, 1.00, 1.00), // MAP_COLOR_MAX - bright green
    (176.4, 1.00, 1.00), // MAP_COLOR_TOP - cyan
];

/// From no change to the largest loss. Red against blue holds for the color blind too, and both
/// get darker from one pale start, so that a small change of either sign is pale.
const LOSS_STOPS: [HsvStop; 4] = [
    (25.0, 0.06, 0.93),
    (24.0, 0.52, 0.93),
    (12.0, 0.80, 0.75),
    (354.0, 0.88, 0.50),
];

/// From no change to the largest gain
const GAIN_STOPS: [HsvStop; 4] = [
    (190.0, 0.06, 0.93),
    (190.0, 0.42, 0.80),
    (199.0, 0.78, 0.58),
    (208.0, 0.88, 0.42),
];

/// The color at `position`, from 0 to 1, on stops that are evenly spaced
fn color_at(stops: &[HsvStop], position: f32) -> GpuColor {
    let scaled = position.clamp(0.0, 1.0) * (stops.len() - 1) as f32;
    let segment = (scaled as usize).min(stops.len() - 2);
    let local_t = scaled - segment as f32;

    let (h0, s0, v0) = stops[segment];
    let (h1, s1, v1) = stops[segment + 1];

    let mut hue_delta = h1 - h0;
    if hue_delta > 180.0 {
        hue_delta -= 360.0;
    }
    if hue_delta < -180.0 {
        hue_delta += 360.0;
    }
    let h = ((h0 + hue_delta * local_t) + 360.0) % 360.0;
    let s = s0 + (s1 - s0) * local_t;
    let v = v0 + (v1 - v0) * local_t;

    let rgb: UnitRgb = Hsv { h, s, v }.into();
    let (r, g, b) = rgb.into();
    GpuColor::from_rgb(r, g, b)
}

/// Interpolates the EU5 6-stop HSV gradient.
pub fn interpolate_eu5_gradient(value: f64, max_value: f64, scale: GradientScale) -> GpuColor {
    if max_value == 0.0 {
        return color_at(&EU5_STOPS, 0.0);
    }

    let normalized = match scale {
        GradientScale::Linear => value / max_value,
        GradientScale::Log => value.ln_1p() / max_value.ln_1p(),
    };
    color_at(&EU5_STOPS, normalized as f32)
}

/// The color of a change of `share`, from -1 for the largest loss to 1 for the largest gain.
fn change_color(share: f64) -> GpuColor {
    let stops = if share < 0.0 {
        &LOSS_STOPS
    } else {
        &GAIN_STOPS
    };
    color_at(stops, share.abs() as f32)
}

/// The color of a change on a scale that ends at a loss and a gain of `largest`.
pub fn interpolate_change(value: f64, largest: f64) -> GpuColor {
    change_color(value / largest)
}

/// Mirrors the population color path's `ln_1p((value/1000)) / ln_1p(max/1000)`
/// normalization: returns the value in original units that lands at the
/// half-way point of the gradient. Only valid for the population log scale.
fn population_log_midpoint(max: f64) -> f64 {
    ((max / 1000.0).ln_1p() * 0.5).exp_m1() * 1000.0
}

/// Build a sequential EU5-palette config. The midpoint is derived from the
/// scale so callers cannot pass an inconsistent value:
/// - Linear → arithmetic mean of `min` and `max`
/// - Log    → population log midpoint (assumes the /1000 softening that the
///   population coloring path applies)
pub fn sequential(scale: GradientScale, min_value: f64, max_value: f64) -> GradientConfig {
    let mid_value = match scale {
        GradientScale::Linear => (min_value + max_value) / 2.0,
        GradientScale::Log => population_log_midpoint(max_value),
    };
    GradientConfig {
        scale,
        palette: GradientPalette::Eu5,
        min_value,
        mid_value,
        max_value,
    }
}

/// The config of [`interpolate_change`]
pub fn change(largest: f64) -> GradientConfig {
    GradientConfig {
        scale: GradientScale::Linear,
        palette: GradientPalette::Change,
        min_value: -largest,
        mid_value: 0.0,
        max_value: largest,
    }
}

/// Sample a palette as `(offset, rgb)` pairs suitable for rendering as a CSS
/// gradient, where equal lengths are equal values. The palette is sampled densely
/// so that sRGB interpolation between adjacent stops closely approximates the
/// shader's HSV interpolation.
pub fn palette_stops(palette: GradientPalette) -> Vec<(f64, (u8, u8, u8))> {
    const SAMPLES: u32 = 65;
    (0..SAMPLES)
        .map(|i| f64::from(i) / f64::from(SAMPLES - 1))
        .map(|offset| {
            let color = match palette {
                GradientPalette::Eu5 => color_at(&EU5_STOPS, offset as f32),
                GradientPalette::Change => change_color(offset * 2.0 - 1.0),
            };
            (offset, color.rgb())
        })
        .collect()
}

/// The legend state produced by a map mode coloring pass.
#[derive(Clone, Copy, Debug)]
pub enum MapLegend {
    /// Color encodes identity
    Qualitative,

    /// Color encodes a numeric value
    Quantitative(GradientConfig),
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rgb(color: GpuColor) -> (u8, u8, u8) {
        color.rgb()
    }

    #[test]
    fn eu5_gradient_hits_expected_stops() {
        let expected = [
            (0.0, (4, 1, 1)),
            (0.2, (87, 13, 13)),
            (0.4, (191, 151, 10)),
            (0.6, (35, 153, 15)),
            (0.8, (36, 255, 0)),
            (1.0, (0, 255, 240)),
        ];

        for (value, expected_rgb) in expected {
            assert_eq!(
                rgb(interpolate_eu5_gradient(value, 1.0, GradientScale::Linear)),
                expected_rgb
            );
        }
    }

    #[test]
    fn eu5_gradient_clamps_to_domain() {
        assert_eq!(
            rgb(interpolate_eu5_gradient(-1.0, 1.0, GradientScale::Linear)),
            rgb(interpolate_eu5_gradient(0.0, 1.0, GradientScale::Linear))
        );
        assert_eq!(
            rgb(interpolate_eu5_gradient(2.0, 1.0, GradientScale::Linear)),
            rgb(interpolate_eu5_gradient(1.0, 1.0, GradientScale::Linear))
        );
    }

    #[test]
    fn eu5_gradient_zero_domain_uses_minimum_stop() {
        assert_eq!(
            rgb(interpolate_eu5_gradient(10.0, 0.0, GradientScale::Linear)),
            (4, 1, 1)
        );
    }

    #[test]
    fn sequential_linear_uses_arithmetic_midpoint() {
        let config = sequential(GradientScale::Linear, 0.0, 10.0);
        assert_eq!(config.palette, GradientPalette::Eu5);
        assert_eq!(config.min_value, 0.0);
        assert_eq!(config.mid_value, 5.0);
        assert_eq!(config.max_value, 10.0);
    }
}
