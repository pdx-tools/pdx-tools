use clap::Args;
use eu4app::{
    Assume, CountryStat, Eu4Workspace, GroupDef, LAND_MORALE, LineSource, Stat, StatBase,
    StatBetter, StatDef, StatOp,
};
use eu4game::modifiers::MODIFIER_VALUE_SCALE;
use eu4game::shared::{Eu4Parser, playthrough_id};
use eu4save::{CountryTag, Eu4Date, ProvinceId, models::Country};
use rayon::prelude::*;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    process::ExitCode,
};
use walkdir::WalkDir;

/// Checks resolved modifiers against what saves record of them: the morale
/// of regiments, the number of each kind of envoy, the regiments of
/// countries of the AI against their force limit, and what countries paid to
/// develop a province between two saves of a playthrough
#[derive(Args)]
pub struct ModifierOraclesArgs {
    /// Files and directories of EU4 saves
    #[clap(action = clap::ArgAction::Append)]
    files: Vec<PathBuf>,

    /// Check every nth file
    #[clap(long, default_value_t = 1)]
    every: usize,

    /// Print the breakdown of each mismatch
    #[clap(long)]
    explain: bool,
}

/// What an oracle resolves
enum OracleStat {
    /// A stat of the modifiers of the country alone
    Modifiers(StatDef),
    /// A stat as the app shows it
    Country(CountryStat),
}

struct Oracle {
    check: &'static str,
    stat: OracleStat,
    tolerance: f64,
    /// What the save records of a country at peace, or not
    recorded: fn(&Country, bool) -> Option<f64>,
    /// The fraction of the value that the save records while it is reduced,
    /// like morale below full maintenance, which lasts for a while after
    reduced: Option<f64>,
    /// The save records no more than the value, like the regiments of a
    /// country below its force limit
    ceiling: bool,
}

const fn group(op: StatOp, keys: &'static [&'static str]) -> GroupDef {
    GroupDef {
        label: "Sources",
        op,
        keys,
        negated: &[],
        min: None,
        max: None,
    }
}

const fn envoys(groups: &'static [GroupDef]) -> StatDef {
    StatDef {
        label: "Envoys",
        better: StatBetter::Higher,
        digits: 0,
        base: StatBase::Constant(0),
        groups,
        min: None,
        max: None,
        floor: false,
        percent: false,
    }
}

const ORACLES: [Oracle; 6] = [
    Oracle {
        check: "land_morale",
        stat: OracleStat::Modifiers(LAND_MORALE),
        // The last of three decimals of the modifiers, times the base
        tolerance: 0.0065,
        recorded: full_morale,
        reduced: Some(0.75),
        ceiling: false,
    },
    Oracle {
        check: "land_force_limit",
        stat: OracleStat::Country(CountryStat::LandForceLimit),
        tolerance: 0.0,
        recorded: regiments_of_ai,
        reduced: None,
        ceiling: true,
    },
    Oracle {
        check: "diplomats",
        stat: OracleStat::Modifiers(envoys(&[group(StatOp::Count, &["diplomats"])])),
        tolerance: 0.0,
        recorded: |x, _| Some(x.diplomats.envoys.len() as f64),
        reduced: None,
        ceiling: false,
    },
    Oracle {
        check: "merchants",
        stat: OracleStat::Modifiers(envoys(&[group(StatOp::Count, &["merchants"])])),
        tolerance: 0.0,
        recorded: |x, _| Some(x.merchants.envoys.len() as f64),
        reduced: None,
        ceiling: false,
    },
    Oracle {
        check: "colonists",
        stat: OracleStat::Modifiers(envoys(&[group(StatOp::Count, &["colonists"])])),
        tolerance: 0.0,
        recorded: |x, _| Some(x.colonists.envoys.len() as f64),
        reduced: None,
        ceiling: false,
    },
    Oracle {
        check: "missionaries",
        stat: OracleStat::Modifiers(envoys(&[group(StatOp::Count, &["missionaries"])])),
        tolerance: 0.0,
        recorded: |x, _| Some(x.missionaries.envoys.len() as f64),
        reduced: None,
        ceiling: false,
    },
];

/// The regiments of a country of the AI at peace with its maintenance in
/// full and no mercenaries, which recruits up to its force limit when it
/// can afford to
fn regiments_of_ai(country: &Country, at_peace: bool) -> Option<f64> {
    let armies = &country.armies;
    let mercenaries = armies.iter().any(|x| x.mercenary_company.is_some());
    if country.human || !at_peace || country.land_maintenance < 1.0 || mercenaries {
        return None;
    }
    let regiments = armies.iter().map(|x| x.regiments.len()).sum::<usize>();
    (regiments > 0).then_some(regiments as f64)
}

/// The morale that the regiments of a country recover to: the highest,
/// when regiments of several armies and most of all regiments have it.
/// Regiments are below it at war and at less than full maintenance, and
/// mercenary companies have their own.
fn full_morale(country: &Country, at_peace: bool) -> Option<f64> {
    if !at_peace || country.land_maintenance < 1.0 {
        return None;
    }
    let armies: Vec<_> = country
        .armies
        .iter()
        .filter(|x| x.mercenary_company.is_none())
        .collect();
    let regiments = || armies.iter().flat_map(|x| &x.regiments);
    let max = regiments().map(|x| x.morale).fold(0.0, f32::max);
    let at_max = regiments().filter(|x| x.morale == max).count();
    let armies_at_max = armies
        .iter()
        .filter(|x| x.regiments.iter().any(|x| x.morale == max))
        .count();
    (max > 0.0 && armies_at_max >= 2 && at_max * 2 > regiments().count()).then_some(f64::from(max))
}

/// `adm_spent_indexed` and alike: what a country has spent on development
const SPENT_ON_DEVELOPMENT: i32 = 7;

/// Saves further apart than this say too little of what was in effect when
/// a country developed a province
const MAX_DAYS_APART: i32 = 800;

/// The cost to develop a province
#[derive(Debug, Clone, Copy)]
struct Price {
    certain: i32,
    lowest: i32,
    highest: i32,
}

#[derive(Debug)]
struct ProvinceSnapshot {
    owner: CountryTag,
    name: String,
    /// Base tax, production, and manpower
    development: [i32; 3],
    expansions: i32,
    /// The sources of the modifiers of the development cost
    sources: Vec<LineSource>,
    price: Price,
    /// The cost when the province had one development less
    price_before: Price,
}

/// A save of a playthrough
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
struct PlaythroughSave {
    playthrough: String,
    version: u16,
    date: Eu4Date,
    path: PathBuf,
}

/// What a save has of the development of provinces
#[derive(Debug)]
struct Snapshot {
    /// Administrative, diplomatic, and military points spent on development
    spent: HashMap<CountryTag, [i32; 3]>,
    provinces: HashMap<ProvinceId, ProvinceSnapshot>,
}

/// A province that a country paid for one more development of
struct Click<'a> {
    tag: CountryTag,
    province: ProvinceId,
    before: &'a ProvinceSnapshot,
    after: &'a ProvinceSnapshot,
    paid: i32,
}

impl Snapshot {
    fn read(path: &Path) -> anyhow::Result<Self> {
        let out = Eu4Parser::new().parse(&std::fs::read(path)?)?;
        let ws = Eu4Workspace::embedded(out.save, out.encoding);
        let resolver = ws.modifiers();
        let save = ws.query().save();
        let spent = |x: &[(i32, i32)]| {
            let spent = x.iter().find(|(kind, _)| *kind == SPENT_ON_DEVELOPMENT);
            spent.map_or(0, |(_, points)| *points)
        };
        let provinces = save.game.provinces.iter().filter_map(|(&id, province)| {
            let cost = resolver.development_cost(id)?;
            let development = [
                province.base_tax,
                province.base_production,
                province.base_manpower,
            ]
            .map(|x| x as i32);
            let total: i32 = development.iter().sum();
            let expansions = province.expand_infrastructure;
            let price = |development| {
                let [certain, lowest, highest] = [Assume::Certain, Assume::Lowest, Assume::Highest]
                    .map(|assume| cost.cost_at(development, expansions, assume));
                Price {
                    certain,
                    lowest,
                    highest,
                }
            };
            let lines = cost.stat().groups.iter().flat_map(|x| &x.lines);
            let mut sources: Vec<_> = lines.map(|x| x.source).collect();
            sources.sort_unstable();
            Some((
                id,
                ProvinceSnapshot {
                    owner: province.owner?,
                    name: province.name.clone(),
                    development,
                    expansions,
                    sources,
                    price: price(total),
                    price_before: price(total - 1),
                },
            ))
        });
        Ok(Self {
            spent: save
                .game
                .countries
                .iter()
                .map(|(tag, x)| {
                    let points = [
                        &x.adm_spent_indexed,
                        &x.dip_spent_indexed,
                        &x.mil_spent_indexed,
                    ];
                    (*tag, points.map(|x| spent(x)))
                })
                .filter(|(_, spent)| *spent != [0; 3])
                .collect(),
            provinces: provinces.collect(),
        })
    }

    /// What countries certainly paid for one development until a later save:
    /// when they spent points on development and only one of their provinces
    /// grew by what the points buy.
    fn clicks<'a>(&'a self, later: &'a Snapshot) -> Vec<Click<'a>> {
        let mut grown: HashMap<_, Vec<_>> = HashMap::new();
        for (&province, after) in &later.provinces {
            let Some(before) = self.provinces.get(&province) else {
                // It may have been developed by its owner of now
                let none = (province, None);
                grown.entry(after.owner).or_default().push(none);
                continue;
            };
            if before.development != after.development {
                let some = (province, Some((before, after)));
                grown.entry(after.owner).or_default().push(some);
            }
        }

        let mut clicks = Vec::new();
        for (&tag, spent) in &later.spent {
            let spent_before = self.spent.get(&tag).copied().unwrap_or_default();
            for power in 0..3 {
                let paid = spent[power] - spent_before[power];
                let grew = |x: &&(ProvinceId, Option<(&ProvinceSnapshot, &ProvinceSnapshot)>)| {
                    x.1.is_some_and(|(x, y)| x.development[power] != y.development[power])
                };
                let mut provinces = grown.get(&tag).into_iter().flatten().filter(grew);
                let (Some(&(province, Some((before, after)))), None) =
                    (provinces.next(), provinces.next())
                else {
                    continue;
                };
                let mut expected = before.development;
                expected[power] += 1;
                if paid > 0
                    && expected == after.development
                    && before.owner == after.owner
                    && before.expansions == after.expansions
                    && before.sources == after.sources
                {
                    clicks.push(Click {
                        tag,
                        province,
                        before,
                        after,
                        paid,
                    });
                }
            }
        }
        clicks
    }
}

/// Checks what countries paid to develop provinces between consecutive
/// saves of each playthrough. The saves are read again, as a corpus of them
/// is too large for memory.
fn check_clicks(mut saves: Vec<PlaythroughSave>, explain: bool) -> Report {
    saves.sort_unstable();
    saves
        .par_windows(2)
        .filter(|pair| {
            let (a, b) = (&pair[0], &pair[1]);
            a.playthrough == b.playthrough
                && a.version == b.version
                && (1..MAX_DAYS_APART).contains(&a.date.days_until(&b.date))
        })
        .map(|pair| {
            check_pair(&pair[0], &pair[1], explain).unwrap_or_else(|e| {
                eprintln!("skipped {}: {e:#}", pair[1].path.display());
                Report::default()
            })
        })
        .reduce(Report::default, Report::merge)
}

fn check_pair(a: &PlaythroughSave, b: &PlaythroughSave, explain: bool) -> anyhow::Result<Report> {
    let mut report = Report::default();
    let (before, after) = (Snapshot::read(&a.path)?, Snapshot::read(&b.path)?);
    for click in before.clicks(&after) {
        let (x, y) = (click.before.price, click.after.price_before);
        let paid = click.paid;
        let certain = x.certain.min(y.certain)..=x.certain.max(y.certain);
        let above = paid > x.highest.max(y.highest);
        let out_of_range = above || paid < x.lowest.min(y.lowest);
        let tally = Tally {
            total: 1,
            differ: usize::from(!certain.contains(&paid)),
            out_of_range: usize::from(out_of_range),
            above: usize::from(above),
        };
        report
            .checks
            .entry(("development_cost", a.version))
            .or_default()
            .add(tally);
        if explain && out_of_range {
            println!(
                "{}\t{}\t{}\t{} ({})\tpaid {paid}\tresolved {x:?}, then {y:?}",
                a.path.display(),
                b.path.display(),
                click.tag,
                click.before.name,
                click.province,
            );
        }
    }
    Ok(report)
}

/// How many countries an oracle checked
#[derive(Debug, Default, Clone, Copy)]
struct Tally {
    total: usize,
    /// Differ from the certain contributions
    differ: usize,
    /// Differ from what any of the uncertain contributions allow
    out_of_range: usize,
    /// Those above the range, which for morale is always a missing modifier
    /// as regiments may be below it for a while
    above: usize,
}

impl Tally {
    fn add(&mut self, other: Tally) {
        self.total += other.total;
        self.differ += other.differ;
        self.out_of_range += other.out_of_range;
        self.above += other.above;
    }
}

#[derive(Debug, Default)]
struct Report {
    files: usize,
    /// Saves that are left out as mods change what modifiers do
    modded: usize,
    /// By check and version
    checks: BTreeMap<(&'static str, u16), Tally>,
    /// By check and source, of the countries that have the source
    sources: HashMap<(&'static str, String), Tally>,
}

impl Report {
    fn merge(mut self, other: Report) -> Report {
        self.files += other.files;
        self.modded += other.modded;
        for (key, tally) in other.checks {
            self.checks.entry(key).or_default().add(tally);
        }
        for (key, tally) in other.sources {
            self.sources.entry(key).or_default().add(tally);
        }
        self
    }

    fn print(self) {
        let percent = |x: usize, total: usize| 100.0 * x as f64 / total as f64;
        println!(
            "checked {} saves, left out {} modded",
            self.files, self.modded
        );
        println!(
            "check\tversion\tchecked\tdiffer\tdiffer%\tout of range\tout of range%\tabove range"
        );
        for ((check, version), x) in &self.checks {
            println!(
                "{check}\t1.{version}\t{}\t{}\t{:.2}\t{}\t{:.2}\t{}",
                x.total,
                x.differ,
                percent(x.differ, x.total),
                x.out_of_range,
                percent(x.out_of_range, x.total),
                x.above,
            );
        }

        println!("\ncheck\tsource\tcountries\tout of range\tout of range%");
        let mut sources: Vec<_> = self.sources.into_iter().collect();
        sources.sort_by(|(a, x), (b, y)| (y.out_of_range, a).cmp(&(x.out_of_range, b)));
        for ((check, source), x) in sources.into_iter().take(60) {
            let rate = percent(x.out_of_range, x.total);
            println!(
                "{check}\t{source}\t{}\t{}\t{rate:.2}",
                x.total, x.out_of_range
            );
        }
    }
}

impl ModifierOraclesArgs {
    pub fn run(&self) -> anyhow::Result<ExitCode> {
        let files: Vec<PathBuf> = self
            .files
            .iter()
            .flat_map(|fp| WalkDir::new(fp).into_iter().filter_map(|e| e.ok()))
            .filter(|e| e.file_type().is_file())
            .map(|e| e.into_path())
            .step_by(self.every.max(1))
            .collect();

        let checked: Vec<(Report, Option<PlaythroughSave>)> = files
            .par_iter()
            .map(|path| {
                self.check_file(path).unwrap_or_else(|e| {
                    eprintln!("skipped {}: {e:#}", path.display());
                    Default::default()
                })
            })
            .collect();
        let (reports, saves): (Vec<_>, Vec<_>) = checked.into_iter().unzip();
        let clicks = check_clicks(saves.into_iter().flatten().collect(), self.explain);
        reports.into_iter().fold(clicks, Report::merge).print();
        Ok(ExitCode::SUCCESS)
    }

    fn check_file(&self, path: &Path) -> anyhow::Result<(Report, Option<PlaythroughSave>)> {
        let out = Eu4Parser::new().parse(&std::fs::read(path)?)?;
        let meta = &out.save.meta;
        if !meta.mod_enabled.is_empty() || !meta.mods_enabled_names.is_empty() {
            let report = Report {
                modded: 1,
                ..Report::default()
            };
            return Ok((report, None));
        }
        let version = meta.savegame_version.second;
        anyhow::ensure!((29..=37).contains(&version), "unsupported 1.{version}");
        let ws = Eu4Workspace::embedded(out.save, out.encoding);
        let resolver = ws.modifiers();
        let catalog = resolver.catalog();
        let game = &ws.query().save().game;
        let at_war: HashSet<_> = game
            .active_wars
            .iter()
            .flat_map(|war| war.participants.iter().map(|x| x.tag))
            .collect();

        let mut report = Report {
            files: 1,
            ..Report::default()
        };
        for (tag, country) in &game.countries {
            if country.num_of_cities == 0 {
                continue;
            }
            let Some(modifiers) = resolver.country_modifiers(*tag) else {
                continue;
            };
            for oracle in &ORACLES {
                let Some(recorded) = (oracle.recorded)(country, !at_war.contains(tag)) else {
                    continue;
                };
                let check = oracle.check;
                let stat = match oracle.stat {
                    OracleStat::Modifiers(def) => Stat::new(def, catalog, modifiers),
                    OracleStat::Country(stat) => match resolver.country_stat(*tag, stat) {
                        Some(stat) => stat,
                        None => continue,
                    },
                };
                let [total, mut lo, hi] = [Assume::Certain, Assume::Lowest, Assume::Highest]
                    .map(|x| f64::from(stat.evaluate(x).total.value))
                    .map(|x| x / f64::from(MODIFIER_VALUE_SCALE));
                if oracle.ceiling {
                    lo = 0.0;
                }
                let tolerance = oracle.tolerance;
                if oracle
                    .reduced
                    .is_some_and(|x| (recorded - x * total).abs() <= tolerance)
                {
                    continue;
                }
                let differ = (recorded - total).abs() > tolerance;
                let above = recorded > hi + tolerance;
                let out_of_range = recorded < lo - tolerance || above;
                let tally = Tally {
                    total: 1,
                    differ: usize::from(differ),
                    out_of_range: usize::from(out_of_range),
                    above: usize::from(above),
                };

                let mut sources = HashSet::new();
                for line in stat.groups.iter().flat_map(|x| &x.lines) {
                    let LineSource::Row(id, _) = line.source else {
                        continue;
                    };
                    let row = catalog.row_by_id(id);
                    let kind = row.kind().variant_name();
                    sources.insert(format!("{kind}:{}", row.name()));
                }
                for source in sources {
                    report
                        .sources
                        .entry((check, source))
                        .or_default()
                        .add(tally);
                }
                report
                    .checks
                    .entry((check, version))
                    .or_default()
                    .add(tally);

                if self.explain && out_of_range {
                    println!(
                        "{}\t{tag}\t{check}\trecorded {recorded:.3}\tresolved {total:.3} ({lo:.3} to {hi:.3})",
                        path.display()
                    );
                    for group in stat.breakdown(&resolver, tag.as_str()).groups {
                        println!("  {}", group.label);
                        for line in &group.lines {
                            let uncertain = if line.uncertain { " (uncertain)" } else { "" };
                            println!("    {:.4} {}{uncertain}", line.value, line.name);
                        }
                    }
                }
            }
        }
        let save = PlaythroughSave {
            playthrough: playthrough_id(ws.query()),
            version,
            date: ws.meta().date,
            path: path.to_path_buf(),
        };
        Ok((report, Some(save)))
    }
}
