use pdx_map::Rgb;
use serde::Serialize;

/// The least relative luminance that tells a side from land without a side on
/// the dark map
const LEAST_LUMINANCE: f32 = 0.075;
/// The most from which the shades of an open war start. The Japanese sides are
/// lighter in the game.
const MOST_LUMINANCE: f32 = 0.25;

/// A color of the game in both themes, as "#rrggbb"
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ThemeColor {
    pub light: String,
    pub dark: String,
}

impl From<Rgb> for ThemeColor {
    fn from(color: Rgb) -> Self {
        Self {
            light: format!("#{color:x}"),
            dark: format!("#{:x}", lift(color)),
        }
    }
}

/// The same hue with enough light for dark paper
pub(crate) fn lift(color: Rgb) -> Rgb {
    let luminance = luminance(color);
    match luminance < LEAST_LUMINANCE {
        true => scale(color, LEAST_LUMINANCE / luminance.max(0.004)),
        false => color,
    }
}

/// The same hue, dark enough that a pale shade of it differs from it and from
/// light paper
pub(crate) fn deepen(color: Rgb) -> Rgb {
    let luminance = luminance(color);
    match luminance > MOST_LUMINANCE {
        true => scale(color, MOST_LUMINANCE / luminance),
        false => color,
    }
}

fn linear(color: Rgb) -> [f32; 3] {
    [color.r(), color.g(), color.b()].map(|x| {
        let x = f32::from(x) / 255.0;
        match x <= 0.04045 {
            true => x / 12.92,
            false => ((x + 0.055) / 1.055).powf(2.4),
        }
    })
}

pub(crate) fn luminance(color: Rgb) -> f32 {
    let [r, g, b] = linear(color);
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

fn scale(color: Rgb, factor: f32) -> Rgb {
    let [r, g, b] = linear(color).map(|x| {
        let x = (x * factor).min(1.0);
        let x = match x <= 0.0031308 {
            true => x * 12.92,
            false => 1.055 * x.powf(1.0 / 2.4) - 0.055,
        };
        (x * 255.0).round() as u8
    });
    Rgb::new(r, g, b)
}
