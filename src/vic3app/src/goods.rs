//! Which goods of the game files the numbers of a save mean

use crate::GameData;
use std::collections::BTreeSet;
use vic3save::models::Gamestate;

/// Goods that the game files have and an older save can lack, the newest first: Copper is of 1.15,
/// and Merchant Marine of 1.9.
const ADDED: [&str; 2] = ["Copper", "Merchant Marine"];

/// Buildings that make one good only, in all versions
const MAKERS: [(&str, &str); 25] = [
    ("building_munition_plant", "Ammunition"),
    ("building_arms_industry", "Small Arms"),
    ("building_artillery_foundr", "Artillery"),
    ("building_fishing_wharf", "Fish"),
    ("building_cotton_plantation", "Fabric"),
    ("building_paper_mill", "Paper"),
    ("building_silk_plantation", "Silk"),
    ("building_dye_plantation", "Dye"),
    ("building_sulfur_mine", "Sulfur"),
    ("building_coal_mine", "Coal"),
    ("building_iron_mine", "Iron"),
    ("building_lead_mine", "Lead"),
    ("building_copper_mine", "Copper"),
    ("building_motor_industr", "Engines"),
    ("building_steel_mill", "Steel"),
    ("building_tooling_workshop", "Tools"),
    ("building_banana_plantation", "Fruit"),
    ("building_vineyard", "Wine"),
    ("building_tea_plantation", "Tea"),
    ("building_coffee_plantation", "Coffee"),
    ("building_sugar_plantation", "Sugar"),
    ("building_tobacco_plantation", "Tobacco"),
    ("building_opium_plantation", "Opium"),
    ("building_gold_mine", "Gold"),
    ("building_arts_academy", "Fine Art"),
];

/// By the number of a good in the save, its place in the goods of the game files.
///
/// A save numbers the goods in the order of its own version and mods, and does not store their
/// names. Buildings that make a single good ([`MAKERS`]) show which good some of the numbers mean.
/// If these agree with the list of the game files, or with that list without the newest goods
/// ([`ADDED`]), that list gives all goods. If not, a number has a good only if the known numbers on
/// both sides of it moved by the same amount, and `None` otherwise. If a mod swaps two goods between
/// the same known numbers, the result is wrong.
pub(crate) fn places_of_goods(save: &Gamestate<'_>, game: &GameData) -> Vec<Option<usize>> {
    let made = MAKERS.map(|(maker, _)| {
        let makers = save.buildings.values();
        let makers = makers.filter(|x| x.kind.starts_with(maker));
        let goods = makers.flat_map(|x| x.output_goods.iter());
        goods
            .map(|(good, _)| good.value() as usize)
            .collect::<BTreeSet<_>>()
    });
    // A mod can let many kinds of buildings make one more good.
    let is_own = |good: &usize| made.iter().filter(|x| x.contains(good)).count() == 1;
    // The number in the save and the place in the files
    let mut anchors: Vec<_> = MAKERS
        .into_iter()
        .zip(&made)
        .filter_map(|((_, name), made)| {
            let mut own = made.iter().copied().filter(is_own);
            let (Some(number), None) = (own.next(), own.next()) else {
                return None;
            };
            let place = game.goods.iter().position(|x| x.name == name)?;
            Some((number, place))
        })
        .collect();
    anchors.sort_unstable();

    let buildings = || save.buildings.values();
    let numbers = buildings().flat_map(|x| x.input_goods.iter().chain(x.output_goods.iter()));
    let count = numbers
        .map(|(good, _)| good.value() as usize + 1)
        .max()
        .unwrap_or(0);
    // The start of a game can have none of the makers.
    let is_known = !anchors.is_empty() || buildings().all(|x| game.sector(x.kind).is_some());
    let fits = |list: &Vec<usize>| {
        is_known && (anchors.iter()).all(|(number, place)| list.get(*number) == Some(place))
    };
    let lists = (0..=ADDED.len()).map(|newest| {
        let is_older = |x: &usize| !ADDED[..newest].contains(&&*game.goods[*x].name);
        (0..game.goods.len()).filter(is_older).collect::<Vec<_>>()
    });
    if let Some(list) = lists.into_iter().find(fits) {
        return (0..count).map(|x| list.get(x).copied()).collect();
    }

    let moved = |(number, place): &(usize, usize)| *place as isize - *number as isize;
    let place = |number: usize| {
        // Nothing is before the first good, and what a mod adds is most often after the last.
        let before = anchors.iter().rfind(|(x, _)| *x <= number);
        let before = before.map_or(0, moved);
        let next = anchors.iter().find(|(x, _)| *x >= number);
        let place = number.checked_add_signed(before)?;
        let is_between = before == next.map_or(before, moved);
        (!anchors.is_empty() && is_between && place < game.goods.len()).then_some(place)
    };
    (0..count).map(place).collect()
}
