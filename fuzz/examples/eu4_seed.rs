//! Shrinks an EU4 save into a small plaintext seed for the fuzz targets.
//!
//! The save is melted to plaintext, and then most countries, provinces, and
//! long lists are dropped, so that the seed parses and analyzes in
//! milliseconds while it still exercises most of the save model.
//!
//! ```sh
//! cargo run --release --example eu4_seed -- in.eu4 out.eu4 [countries] [provinces] [list]
//! ```

use eu4save::{Eu4File, MeltOptions};
use jomini::text::syntax::{self, Block, Item, Root, TextEdit, Value, apply_edits};
use pdx_tokens::Eu4FlatTokens;
use pdx_tools_fuzz::text::is_list_key;
use std::collections::{HashMap, HashSet};

struct Limits {
    countries: usize,
    provinces: usize,
    /// The most elements kept in any nested list or object.
    list: usize,
    /// The most top level fields with the same key, like `previous_war`.
    repeated: usize,
}

struct Pruner<'a> {
    limits: Limits,
    /// The keys of the kept countries and provinces.
    kept: HashSet<&'a [u8]>,
    /// The ids of the kept provinces, in order.
    provinces: Vec<u64>,
    edits: Vec<TextEdit>,
}

fn block<'t, 'a>(item: Item<'t, 'a>) -> Option<Block<'t, 'a>> {
    match item.as_field().map_or(item.as_value(), |x| x.value())? {
        Value::Block(block) => Some(block),
        Value::HeaderedBlock(block) => Some(block.block()),
        _ => None,
    }
}

fn key<'a>(item: Item<'_, 'a>) -> &'a [u8] {
    item.as_field().map_or(b"", |x| x.key().as_bytes())
}

impl<'a> Pruner<'a> {
    /// Picks the countries and provinces to keep, so that the seed stays
    /// consistent and the analysis gets past its first lookup:
    ///
    /// - The provinces are the first ones by id, as ids are expected to be
    ///   dense.
    /// - The countries own or control a kept province, or are the player, the
    ///   rebels, pirates, and natives, or are first in the save.
    fn new(root: Root<'_, 'a>, limits: Limits) -> Self {
        let get = |name: &[u8]| root.get(name).and_then(|x| x.value());
        let blocks = |name: &[u8]| get(name).and_then(|x| x.as_block()).into_iter();
        let provinces: Vec<_> = blocks(b"provinces")
            .flat_map(|x| x.fields())
            .take(limits.provinces)
            .collect();

        let player = get(b"player").and_then(|x| x.as_scalar());
        let mut kept: HashSet<&[u8]> = [b"REB".as_slice(), b"PIR", b"NAT"].into();
        kept.extend(player.map(|x| x.as_bytes()));
        kept.extend(
            blocks(b"countries")
                .flat_map(|x| x.fields())
                .take(limits.countries)
                .map(|x| x.key().as_bytes()),
        );
        for province in provinces.iter().filter_map(|x| x.value()?.as_block()) {
            kept.extend(
                [b"owner".as_slice(), b"controller"]
                    .iter()
                    .filter_map(|name| Some(province.get(name)?.value()?.as_scalar()?.as_bytes())),
            );
        }

        // Province keys are negative ids, like `-150`.
        let mut ids: Vec<u64> = provinces
            .iter()
            .filter_map(|x| x.key().as_scalar().to_i64().ok())
            .map(i64::unsigned_abs)
            .collect();
        ids.sort_unstable();
        kept.extend(provinces.iter().map(|x| x.key().as_bytes()));
        Pruner {
            limits,
            kept,
            provinces: ids,
            edits: Vec::new(),
        }
    }

    fn delete(&mut self, item: Item) {
        self.edits.push(TextEdit::new(item.text_range(), ""));
    }

    /// Keeps the first few elements of each list in the items, and moves
    /// battles at provinces that the seed no longer has to provinces that it
    /// kept. A real save only has battles at its own provinces, and moving
    /// them keeps the battles in the seed.
    fn prune_nested<'t, 's>(&mut self, items: impl Iterator<Item = Item<'t, 's>>) {
        let mut seen: HashMap<&[u8], usize> = HashMap::new();
        for item in items {
            let class = match key(item) {
                [b'0'..=b'9' | b'-', ..] => b"[num]",
                key if is_list_key(key) => b"[tag]",
                key => key,
            };
            let count = seen.entry(class).or_default();
            *count += 1;
            if *count > self.limits.list {
                self.delete(item);
                continue;
            }

            let location = item
                .as_field()
                .filter(|x| x.key_is(b"battle"))
                .and_then(|x| x.value()?.as_block()?.get(b"location")?.value());
            if let Some(location) = location
                && let Some(id) = location.to_u64()
                && self.provinces.binary_search(&id).is_err()
                && let Some(to) = self
                    .provinces
                    .get(id as usize % self.provinces.len().max(1))
            {
                self.edits
                    .push(TextEdit::new(location.text_range(), to.to_string()));
            }

            if let Some(block) = block(item) {
                self.prune_nested(block.items());
            }
        }
    }

    fn prune(&mut self, root: Root) {
        let mut seen: HashMap<&[u8], usize> = HashMap::new();
        for item in root.items() {
            let Some(field) = item.as_field() else {
                continue;
            };
            let name = field.key().as_bytes();
            let count = seen.entry(name).or_default();
            *count += 1;
            if *count > self.limits.repeated {
                self.delete(item);
                continue;
            }

            let Some(children) = field.value().and_then(|x| x.as_block()) else {
                continue;
            };
            match name {
                b"countries" | b"provinces" => {
                    for child in children.items() {
                        if !self.kept.contains(key(child)) {
                            self.delete(child);
                        } else if let Some(block) = block(child) {
                            self.prune_nested(block.items());
                        }
                    }
                }
                // The meta fields at the top of a save are small, and the
                // analysis needs all of them.
                b"savegame_version" | b"dlc_enabled" | b"gameplaysettings" => {}
                // Sections keyed by area or advisor are lists too.
                b"map_area_data" | b"active_advisors" => {
                    for child in children.items().skip(self.limits.list) {
                        self.delete(child);
                    }
                    self.prune_nested(children.items().take(self.limits.list));
                }
                _ => self.prune_nested(children.items()),
            }
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let [_, input, output, rest @ ..] = args.as_slice() else {
        eprintln!("usage: eu4_seed <in> <out> [countries] [provinces] [list]");
        std::process::exit(2);
    };
    let arg = |i: usize, default: usize| rest.get(i).map_or(default, |x| x.parse().unwrap());
    let limits = Limits {
        countries: arg(0, 8),
        provinces: arg(1, 40),
        list: arg(2, 12),
        repeated: 3,
    };

    let data = std::fs::read(input).expect("read save");
    let tokens = Eu4FlatTokens::new();
    let file = Eu4File::from_slice(&data).expect("an EU4 save");
    let mut melted = Vec::new();
    file.melt(MeltOptions::new(), tokens.resolver(), &mut melted)
        .expect("melt save");

    let parse = syntax::parse(&melted);
    let mut pruner = Pruner::new(parse.ast(), limits);
    pruner.prune(parse.ast());
    let pruned = apply_edits(&melted, &pruner.edits).expect("edits of one parse");
    let out = syntax::format(&pruned);
    std::fs::write(output, &out).expect("write seed");
    eprintln!("{} -> {} bytes", melted.len(), out.len());

    // A seed that does not parse never reaches the analysis.
    match applib::parser::parse_save_data(&out) {
        Ok(applib::parser::ParseResult::Parsed(_)) => {}
        Ok(applib::parser::ParseResult::InvalidPatch(_)) => eprintln!("warning: unsupported patch"),
        Err(e) => eprintln!("warning: seed does not parse: {e}"),
    }
}
