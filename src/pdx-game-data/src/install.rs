//! Read the files of a game installation

use crate::ProvinceId;
use anyhow::{Context, ensure};
use jomini::{Utf8Encoding, text::syntax};
use pdx_map::{Hemisphere, R16, Rgb, World, WorldLength};
use serde::{
    Deserialize, Deserializer,
    de::{self, MapAccess, SeqAccess, Visitor},
};
use std::collections::HashMap;
use std::fmt;
use std::marker::PhantomData;

/// The files of a game installation, by their path relative to its root
pub trait GameFileSource {
    fn read_file(&self, path: &str) -> anyhow::Result<Vec<u8>>;
    fn file_exists(&self, path: &str) -> bool;

    /// The files under a directory whose names end with one of `ends_with`,
    /// in the order of their paths. Where two files define the same thing,
    /// the parser keeps what the later file has.
    fn walk_directory(&self, path: &str, ends_with: &[&str]) -> anyhow::Result<Vec<String>>;

    /// The script files of a directory, in the order of their paths: its
    /// `.txt` files, except those that document the directory for modders,
    /// like `readme.txt` and `_documentation.txt`
    fn scripts(&self, dir: &str) -> anyhow::Result<Vec<String>> {
        let mut files = self.walk_directory(dir, &[".txt"])?;
        files.retain(|path| {
            let name = path.rsplit('/').next().unwrap_or(path).to_ascii_lowercase();
            let stem = name.trim_end_matches(".txt");
            !(stem == "readme" || stem.ends_with("_readme") || stem == "_documentation")
        });
        Ok(files)
    }
}

/// Read a UTF-8 script file
pub fn read_script<T, S>(fs: &S, path: &str) -> anyhow::Result<T>
where
    T: de::DeserializeOwned,
    S: GameFileSource + ?Sized,
{
    parse_script(&fs.read_file(path)?).with_context(|| format!("unable to parse {path}"))
}

/// Read each script file of a directory, in the order of their paths
pub fn read_scripts<T, S>(fs: &S, dir: &str) -> anyhow::Result<Vec<T>>
where
    T: de::DeserializeOwned,
    S: GameFileSource + ?Sized,
{
    let paths = fs.scripts(dir)?;
    ensure!(!paths.is_empty(), "{dir} has no script files");
    paths.iter().map(|path| read_script(fs, path)).collect()
}

pub fn parse_script<'a, T: Deserialize<'a>>(data: &'a [u8]) -> Result<T, syntax::de::Error> {
    syntax::parse(data).deserialize(Utf8Encoding::new())
}

/// The fields of a script object in file order, duplicates included
#[derive(Debug)]
pub struct Fields<V>(pub Vec<(String, V)>);

impl<'de, V: Deserialize<'de>> Deserialize<'de> for Fields<V> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct FieldsVisitor<V>(PhantomData<V>);

        impl<'de, V: Deserialize<'de>> Visitor<'de> for FieldsVisitor<V> {
            type Value = Fields<V>;

            fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
                formatter.write_str("an object")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut fields = Vec::new();
                while let Some(field) = map.next_entry()? {
                    fields.push(field);
                }
                Ok(Fields(fields))
            }
        }

        deserializer.deserialize_map(FieldsVisitor(PhantomData))
    }
}

/// A color in one of the forms `{ 201 56 93 }`, `rgb { 201 56 93 }`,
/// `hsv { 0.1 0.15 0.4 }`, and `hsv360 { 36 15 40 }`
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScriptColor(pub Rgb);

impl<'de> Deserialize<'de> for ScriptColor {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct ColorVisitor;

        impl<'de> Visitor<'de> for ColorVisitor {
            type Value = ScriptColor;

            fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
                formatter.write_str("an rgb, hsv, or hsv360 color")
            }

            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                let missing = || de::Error::custom("a color needs three numbers");
                let head: String = seq.next_element()?.ok_or_else(missing)?;
                if let Ok(red) = head.parse() {
                    let green = seq.next_element()?.ok_or_else(missing)?;
                    let blue = seq.next_element()?.ok_or_else(missing)?;
                    return Ok(ScriptColor(rgb(red, green, blue)));
                }

                let (a, b, c) = seq.next_element()?.ok_or_else(missing)?;
                match head.to_ascii_lowercase().as_str() {
                    "rgb" => Ok(ScriptColor(rgb(a, b, c))),
                    "hsv" => Ok(ScriptColor(hsv(a, b, c))),
                    "hsv360" => Ok(ScriptColor(hsv(a / 360.0, b / 100.0, c / 100.0))),
                    kind => Err(de::Error::custom(format!("unknown color kind {kind}"))),
                }
            }
        }

        deserializer.deserialize_seq(ColorVisitor)
    }
}

fn rgb(r: f64, g: f64, b: f64) -> Rgb {
    // The conversion to an integer saturates
    Rgb::new(r.round() as u8, g.round() as u8, b.round() as u8)
}

/// Hue, saturation, and value from 0 to 1
fn hsv(h: f64, s: f64, v: f64) -> Rgb {
    let channel = |offset: f64| {
        let k = (offset + h * 6.0).rem_euclid(6.0);
        255.0 * (v - v * s * k.min(4.0 - k).clamp(0.0, 1.0))
    };
    rgb(channel(5.0), channel(3.0), channel(1.0))
}

/// The English text of a game by key
#[derive(Debug, Default)]
pub struct Localization {
    entries: HashMap<String, String>,
}

impl Localization {
    /// Read the files under `dir` that end with `_l_english.yml`
    pub fn read<S: GameFileSource + ?Sized>(fs: &S, dir: &str) -> anyhow::Result<Self> {
        let mut result = Self::default();
        for path in fs.walk_directory(dir, &["_l_english.yml"])? {
            let text = String::from_utf8(fs.read_file(&path)?)
                .with_context(|| format!("{path} is not UTF-8"))?;
            result.add_file(&text);
        }
        ensure!(!result.entries.is_empty(), "{dir} has no English text");
        Ok(result)
    }

    pub fn add_file(&mut self, text: &str) {
        let entries = text.lines().filter_map(|line| {
            // ` STATE_1:0 "Corsica" # comment`. A text can hold quotes.
            let (key, rest) = line.split_once(':')?;
            let (_, value) = rest.split_once('"')?;
            let (value, _) = value
                .split_once("\" #")
                .or_else(|| value.rsplit_once('"'))?;
            let key = key.trim();
            (!key.starts_with('#')).then(|| (key.to_owned(), value.to_owned()))
        });
        self.entries.extend(entries);
    }

    pub fn keys(&self) -> impl Iterator<Item = &str> {
        self.entries.keys().map(String::as_str)
    }

    /// The text of a key as a name, with each `$KEY$` in it replaced by the
    /// text of that key.
    ///
    /// `None` when the key has no text, or a text with a variable or with
    /// script that only the running game can evaluate.
    pub fn name(&self, key: &str) -> Option<String> {
        self.name_keeping(key, &[])
    }

    /// The [`name`](Self::name) of a key, with the variables in `keep` left
    /// as they are, such as in `$ADJECTIVE$ Peasant Revolt`.
    pub fn name_keeping(&self, key: &str, keep: &[&str]) -> Option<String> {
        self.expand(key, keep, 0)
    }

    fn expand(&self, key: &str, keep: &[&str], depth: usize) -> Option<String> {
        // A text that refers to itself never ends
        if depth > 8 {
            return None;
        }
        let mut result = String::new();
        for (index, part) in self.entries.get(key)?.split('$').enumerate() {
            if index % 2 == 0 {
                if part.contains(['[', '#', '@']) {
                    return None;
                }
                result.push_str(part);
            } else if keep.contains(&part) {
                result.push('$');
                result.push_str(part);
                result.push('$');
            } else {
                result.push_str(&self.expand(part, keep, depth + 1)?);
            }
        }
        Some(result)
    }
}

/// Build the map from an image of province colors, rows from top to bottom,
/// with each province at its [location](ProvinceId::location)
pub fn build_world(
    image: &[u8],
    width: u32,
    province: impl Fn(Rgb) -> Option<ProvinceId>,
) -> anyhow::Result<World> {
    ensure!(
        width > 0 && width.is_multiple_of(2),
        "a map cannot be {width} pixels wide"
    );
    let width = WorldLength::new(width);
    let (world, palette) = World::from_rgb8(image, width);

    let mut locations = vec![R16::new(0); palette.len()];
    for (color, index) in palette.iter() {
        let id =
            province(*color).with_context(|| format!("the map color {color:x} has no province"))?;
        locations[usize::from(index.value())] = id.location();
    }
    let mut sorted = locations.clone();
    sorted.sort_unstable();
    ensure!(
        sorted.iter().zip(0..).all(|(x, index)| x.value() == index),
        "the provinces of the map are not numbered from one without a gap"
    );

    let hemisphere = width.hemisphere();
    let (west, east) = world.into_hemispheres();
    let renumber = |half: Hemisphere<R16>| {
        let mut pixels = half.into_data();
        for pixel in &mut pixels {
            *pixel = locations[usize::from(pixel.value())];
        }
        Hemisphere::new(pixels, hemisphere)
    };
    Ok(World::builder(renumber(west), renumber(east)).build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_each_form_of_a_color() {
        let data = b"
            a = { 201 56 93 }
            b = rgb { 201 56 93 }
            c = HSV { 0.1 0.15 0.4 }
            d = hsv360 { 240 100 100 }";
        let colors: Fields<ScriptColor> = parse_script(data).unwrap();
        let colors: Vec<_> = colors.0.into_iter().map(|(_, color)| color.0).collect();
        let red = Rgb::new(201, 56, 93);
        assert_eq!(
            colors,
            [red, red, Rgb::new(102, 96, 87), Rgb::new(0, 0, 255)]
        );
        parse_script::<Fields<ScriptColor>>(b"a = hex { 0xff0000 }").unwrap_err();
    }

    #[test]
    fn names_take_the_text_they_refer_to() {
        let mut localization = Localization::default();
        localization.add_file(
            r#"l_english:
 RSI: "Italian Social Republic" # "Salò"
 ITA_rsi:0 "$RSI$"
 # GER: "Commented"
 revolt: "$ADJECTIVE$ Peasant Revolt"
 loop: "$loop$"
 COG: "[BEL.GetAdjective] Congo""#,
        );
        let name = |key| localization.name(key);
        assert_eq!(name("ITA_rsi").as_deref(), Some("Italian Social Republic"));
        assert_eq!(name("revolt"), None);
        assert_eq!(
            localization
                .name_keeping("revolt", &["ADJECTIVE"])
                .as_deref(),
            Some("$ADJECTIVE$ Peasant Revolt")
        );
        assert_eq!(name("loop"), None);
        assert_eq!(name("COG"), None);
        assert_eq!(name("GER"), None);
    }

    #[test]
    fn a_province_is_at_the_location_of_its_number() {
        let image = [[9, 0, 0], [1, 0, 0], [5, 0, 0], [1, 0, 0]].concat();
        let ids = |color: Rgb| match color.r() {
            1 => ProvinceId::new(1),
            5 => ProvinceId::new(2),
            _ => ProvinceId::new(3),
        };
        let world = build_world(&image, 2, ids).unwrap();
        let rows = world.rows().map(|row| row.map(|x| x.value()).collect());
        assert_eq!(rows.collect::<Vec<Vec<_>>>(), [[2, 0], [1, 0]]);

        build_world(&image, 2, |color| ProvinceId::new(color.r().into())).unwrap_err();
    }
}
