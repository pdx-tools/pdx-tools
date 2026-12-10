use super::condition::combine;
use super::{
    Assume, Certainty, Clamped, DEVELOPMENT_COST, Group, Line, LineSource, MODIFIER_VALUE_SCALE,
    Stat, Truth, development_scaled,
};
use eu4game::modifiers::ConditionOp;

const ONE: i32 = MODIFIER_VALUE_SCALE;

#[test]
fn connectives_are_three_valued() {
    use Truth::{False as F, True as T, Unknown as U};
    let cases = [
        (ConditionOp::And, &[T, U][..], U),
        (ConditionOp::And, &[F, U], F),
        (ConditionOp::And, &[T, T], T),
        (ConditionOp::Or, &[F, U], U),
        (ConditionOp::Or, &[T, U], T),
        (ConditionOp::Or, &[F, F], F),
        (ConditionOp::Not, &[F, U], U),
        (ConditionOp::Not, &[T, U], F),
        (ConditionOp::Not, &[F, F], T),
    ];
    for (op, values, expected) in cases {
        assert_eq!(combine(op, values), expected, "{op:?} {values:?}");
    }
}

/// What the game charged. The first is from the tooltip of the game, whose
/// lines add up in one group; the others are what countries paid between
/// two saves of a playthrough.
#[test]
fn development_cost_is_what_the_game_charged() {
    // Reform, Maliki scholars, renaissance, farmlands, world trade center,
    // prosperity, development, infrastructure, golden era, corruption, and
    // innovativeness
    let tooltip = [
        -500, -1000, -500, -500, -1000, -1000, 1800, -1500, -1000, 120, -10,
    ];
    for (base, modifiers, paid) in [
        (0, tooltip.into_iter().sum(), 24),
        // The groups multiply, and the cost is rounded down only at the end
        (-3000, 3240, 46),
        (-500, -1340, 41),
        (-500, 2460, 59),
    ] {
        let cost = DEVELOPMENT_COST.evaluate(50 * ONE, [base, modifiers]);
        assert_eq!(cost.total.value / ONE, paid, "{base}, {modifiers}");
    }
}

/// Ten levels of development cost 3% each from development 10, two such
/// for each from 20, and so on: the first 30 levels of a spreadsheet
#[test]
fn development_scales_the_cost() {
    #[rustfmt::skip]
    let costs = [50, 50, 50, 50, 50, 50, 50, 51, 53, 54, 56, 57, 59, 60, 62, 63, 65, 68, 71, 74, 77, 80, 83, 86, 89, 92, 95, 99];
    let actual = (3..=30).map(|dev| {
        let level = development_scaled(dev) * 3 / 100;
        DEVELOPMENT_COST.evaluate(50 * ONE, [0, level]).total.value / ONE
    });
    assert_eq!(actual.collect::<Vec<_>>(), costs);
}

fn development_cost(lines: &[(i32, Certainty)]) -> Stat {
    let mut groups: Vec<_> = DEVELOPMENT_COST
        .groups
        .iter()
        .map(|&def| Group { def, lines: vec![] })
        .collect();
    groups[1].lines = lines
        .iter()
        .map(|&(value, certainty)| Line {
            source: LineSource::Engine("Line"),
            value,
            certainty,
        })
        .collect();
    Stat {
        def: DEVELOPMENT_COST,
        base: 50 * ONE,
        groups,
    }
}

#[test]
fn caps_bind_on_the_group_and_the_total() {
    use Certainty::Certain;
    let cheap = development_cost(&[(-2 * ONE, Certain)]).evaluate(Assume::Certain);
    let nine_tenths = Clamped {
        value: -9000,
        uncapped: -2 * ONE,
    };
    assert_eq!(cheap.sums[1], nine_tenths);
    assert_eq!(
        (cheap.total.value, cheap.total.is_capped()),
        (5 * ONE, false)
    );

    let dear = development_cost(&[(30 * ONE, Certain)]).evaluate(Assume::Certain);
    let total = Clamped {
        value: 999 * ONE,
        uncapped: 1550 * ONE,
    };
    assert_eq!(dear.total, total);

    // Two discounts of more than everything are not a cost
    let free = DEVELOPMENT_COST.evaluate(50 * ONE, [-2 * ONE, -2 * ONE]);
    assert_eq!(free.total.value, 0);
}

#[test]
fn uncertain_lines_widen_the_range_but_not_the_total() {
    use Certainty::{Certain, Uncertain};
    // Opposite uncertain lines never apply together at either end
    let stat = development_cost(&[(1000, Certain), (-2000, Uncertain), (3000, Uncertain)]);
    assert_eq!(stat.evaluate(Assume::Certain).total.value, 55 * ONE);
    assert_eq!(stat.range(), Some((45 * ONE, 70 * ONE)));

    // A line that rounding or a cap hides is no range
    assert_eq!(
        development_cost(&[(0, Certain), (100, Uncertain)]).range(),
        None
    );
    assert_eq!(
        development_cost(&[(-9500, Certain), (-2000, Uncertain)]).range(),
        None
    );
}

/// Saves number these, so a name that the game data has and the lists do
/// not is a misspelled or missing one
#[cfg(feature = "embedded")]
#[test]
fn numbered_names_are_those_of_the_game_data() {
    use super::{INSTITUTIONS, ISOLATIONISM, ORTHODOX_ICONS, TRADE_GOODS};
    use eu4game::{game::Game, modifiers::ModifierSourceKind as Kind};
    for minor in 29..=37 {
        let data = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/game/eu4");
        let data = std::path::Path::new(data).join(format!("1.{minor}"));
        if !data.exists() {
            eprintln!("skipped: no EU4 1.{minor} game data");
            continue;
        }
        let game = Game::from_flatbuffer(eu4game_data::game_data(minor));
        let Some(catalog) = game.modifiers() else {
            continue;
        };
        let lists = [
            (Kind::Institution, &INSTITUTIONS[..]),
            (Kind::Isolationism, &ISOLATIONISM),
            (Kind::OrthodoxIcon, &ORTHODOX_ICONS),
            (Kind::TradeGood, &TRADE_GOODS),
        ];
        for (kind, names) in lists {
            let unlisted: Vec<_> = catalog
                .sources(kind)
                .map(|row| row.name())
                .filter(|name| !names.contains(name))
                .collect();
            assert_eq!(unlisted, [""; 0], "1.{minor} {kind:?}");
        }
    }
}
