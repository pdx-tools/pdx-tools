//! A structure-aware mutator for plaintext saves, built on the syntax tree
//! of `jomini::text::syntax`.

use jomini::{
    Scalar,
    text::syntax::{self, Item, ScalarToken, TextEdit, TextRange, Value, apply_edits},
};
use std::collections::HashMap;

/// The shape of a scalar value. A replacement keeps the shape, so that a
/// typed field still deserializes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Shape {
    Int,
    Float,
    Date,
    Bool,
    Quoted,
    Word,
}

fn shape(token: ScalarToken) -> Shape {
    let scalar = token.as_scalar();
    let text = token.text();
    let mut parts = text
        .strip_prefix(b"-")
        .unwrap_or(text)
        .split(|&b| b == b'.');
    let is_date = parts.clone().count() == 3
        && parts.all(|x| !x.is_empty() && x.iter().all(u8::is_ascii_digit));
    if token.is_quoted() {
        Shape::Quoted
    } else if scalar.to_bool().is_ok() {
        Shape::Bool
    } else if scalar.to_i64().is_ok() {
        Shape::Int
    } else if is_date {
        Shape::Date
    } else if scalar.to_f64().is_ok() {
        Shape::Float
    } else {
        Shape::Word
    }
}

/// Values of each shape that tend to find edge cases in code that consumes
/// save data.
fn interesting(shape: Shape) -> &'static str {
    match shape {
        Shape::Int => {
            "0 1 -1 2 255 256 32767 -32768 65535 65536 2147483647 -2147483648 4294967295 9223372036854775807"
        }
        Shape::Float => "0.000 -0.001 0.500 1.500 -1.000 -99999.999 999999999.999",
        Shape::Date => "1.1.1 1444.11.11 1444.12.31 1821.1.1 -1.1.1 0.0.0 32767.12.31 1444.2.30",
        Shape::Bool => "yes no",
        Shape::Quoted => r#""" "---" "REB" "NAT" "PIR" "ENG""#,
        Shape::Word => "--- REB NAT PIR ENG none",
    }
}

/// A small, fast PRNG (xorshift64*) for the mutator. The seed comes from
/// libFuzzer.
#[derive(Debug)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u32) -> Self {
        Rng(u64::from(seed).wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }

    pub fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) % n.max(1) as u64) as usize
    }

    fn pick<'a, T>(&mut self, items: &'a [T]) -> Option<&'a T> {
        items.get(self.below(items.len()))
    }
}

/// Whether a key names an element of a list rather than a field of a
/// struct: an id or a date, like the keys of `provinces` and `history`, or
/// a country tag.
pub fn is_list_key(key: &[u8]) -> bool {
    match key {
        [b'0'..=b'9' | b'-', ..] => true,
        [a, b, c] => {
            a.is_ascii_uppercase()
                && [b, c]
                    .iter()
                    .all(|x| x.is_ascii_uppercase() || x.is_ascii_digit())
        }
        _ => false,
    }
}

/// The places in a text that a mutation can change without changing what
/// a struct field of the save expects.
#[derive(Debug, Default)]
struct Sites {
    /// Scalar values, and not keys.
    values: Vec<(TextRange, Shape)>,
    /// Elements of lists: array elements, fields with list keys, and fields
    /// whose key repeats in their block.
    elements: Vec<TextRange>,
    /// Blocks that hold nothing but list elements.
    lists: Vec<TextRange>,
}

/// Collects the sites of the items and their children. Returns whether
/// the items are a non-empty list.
fn collect_sites<'t, 'a>(items: impl Iterator<Item = Item<'t, 'a>>, sites: &mut Sites) -> bool {
    let items: Vec<_> = items.collect();
    let mut counts: HashMap<&[u8], usize> = HashMap::new();
    for field in items.iter().filter_map(Item::as_field) {
        *counts.entry(field.key().as_bytes()).or_default() += 1;
    }

    let mut is_list = !items.is_empty();
    for item in &items {
        let is_element = item.as_field().is_none_or(|field| {
            let key = field.key().as_bytes();
            is_list_key(key) || counts[key] > 1
        });
        if is_element {
            sites.elements.push(item.text_range());
        }
        is_list &= is_element;

        match item.as_field().map_or(item.as_value(), |x| x.value()) {
            Some(Value::Scalar(token)) => sites.values.push((token.text_range(), shape(token))),
            Some(Value::HeaderedBlock(block)) => {
                collect_sites(block.block().items(), sites);
            }
            Some(value @ Value::Block(block)) => {
                let is_list = collect_sites(block.items(), sites);
                if is_list {
                    sites.lists.push(value.text_range());
                }
            }
            _ => {}
        }
    }
    is_list
}

/// Applies one structural mutation to the text and returns the new data,
/// or `None` when the text has nothing to mutate.
///
/// The mutations try to keep the save deserializing, so that they reach the
/// code that consumes the parsed save. Keys are never changed. A value is
/// replaced only by a value of the same shape (number, date, bool, and so
/// on). Fields are deleted or duplicated only within lists, and only lists
/// are emptied:
///
/// - replace a value with an interesting value of its shape, a variation
///   of an integer (±1, negated, doubled, halved), or another value of its
///   shape from the input,
/// - delete or duplicate a list element,
/// - empty a list.
///
/// Most single mutations of a seed still parse, but a chain of them drifts:
/// values that must agree with each other, like a known country tag, can
/// still be replaced, and some lists have a fixed length.
pub fn mutate(data: &[u8], rng: &mut Rng) -> Option<Vec<u8>> {
    let parse = syntax::parse(data);
    let mut sites = Sites::default();
    collect_sites(parse.ast().items(), &mut sites);
    let text = |range: TextRange| &data[range.to_range()];

    for _ in 0..8 {
        let edit = match rng.below(10) {
            0..=4 => {
                let Some(&(range, shape)) = rng.pick(&sites.values) else {
                    continue;
                };
                let with = match Scalar::new(text(range)).to_i64() {
                    Ok(x) if shape == Shape::Int && rng.below(3) == 0 => {
                        let nudges = [
                            x.wrapping_add(1),
                            x.wrapping_sub(1),
                            x.wrapping_neg(),
                            x.wrapping_mul(2),
                            x / 2,
                        ];
                        nudges[rng.below(nudges.len())].to_string()
                    }
                    _ => {
                        let options: Vec<_> = interesting(shape).split(' ').collect();
                        rng.pick(&options)?.to_string()
                    }
                };
                TextEdit::new(range, with)
            }
            5 | 6 => {
                let Some(&(range, shape)) = rng.pick(&sites.values) else {
                    continue;
                };
                let other = (0..8)
                    .filter_map(|_| rng.pick(&sites.values))
                    .find(|x| x.1 == shape);
                let Some(&(other, _)) = other else {
                    continue;
                };
                TextEdit::new(range, text(other))
            }
            7 => {
                let Some(&range) = rng.pick(&sites.elements) else {
                    continue;
                };
                TextEdit::new(range, "")
            }
            8 => {
                let Some(&range) = rng.pick(&sites.elements) else {
                    continue;
                };
                TextEdit::new(TextRange::empty(range.end()), [b"\n", text(range)].concat())
            }
            _ => {
                let Some(&range) = rng.pick(&sites.lists) else {
                    continue;
                };
                TextEdit::new(range, "{}")
            }
        };
        return apply_edits(data, &[edit]).ok();
    }

    None
}

/// A libFuzzer custom mutator for text inputs: mostly structural
/// mutations, with some byte-level mutations from libFuzzer mixed in.
pub fn mutate_in_place(
    data: &mut [u8],
    size: usize,
    max_size: usize,
    seed: u32,
    fallback: impl FnOnce(&mut [u8], usize, usize) -> usize,
) -> usize {
    let mut rng = Rng::new(seed);
    if rng.below(5) != 0 {
        let rounds = 1 + rng.below(3);
        let mut current = data[..size].to_vec();
        let mut changed = false;
        for _ in 0..rounds {
            match mutate(&current, &mut rng) {
                Some(next) if next.len() <= max_size => {
                    current = next;
                    changed = true;
                }
                _ => break,
            }
        }
        if changed {
            data[..current.len()].copy_from_slice(&current);
            return current.len();
        }
    }
    fallback(data, size, max_size)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mutations_keep_syntax_struct_fields_and_value_shapes() {
        let src = b"a=1\nb={ 1 2 3 }\nc={ d=\"x y\" e=1444.11.11 f=yes g=rgb { 1 2 3 } }\n";
        let mut rng = Rng::new(11);
        for _ in 0..1000 {
            let Some(out) = mutate(src, &mut rng) else {
                continue;
            };
            let parse = syntax::parse(&out);
            let text = String::from_utf8_lossy(&out);
            assert!(parse.errors().is_empty(), "{text}");

            let root = parse.ast();
            let keys: Vec<_> = root.fields().map(|x| x.key().as_bytes()).collect();
            assert_eq!(keys, [b"a", b"b", b"c"], "{text}");

            let c = root.get(b"c").and_then(|x| x.value()?.as_block()).unwrap();
            let shapes: Vec<_> = c
                .fields()
                .filter_map(|x| x.value()?.as_scalar_token())
                .map(shape)
                .collect();
            assert_eq!(shapes, [Shape::Quoted, Shape::Date, Shape::Bool], "{text}");
        }
    }
}
