import type { ComponentProps } from "react";
import type { CountryHealth } from "@/wasm/wasm_eu4";
import type { GameIconSprite } from "../../../components/icons";

type FacetGroup = "Economy" | "Army" | "Navy" | "State";

/** How far a value is from the reference: −3 (much worse) … +3 (much better), 0 is unremarkable */
export type Class = -3 | -2 | -1 | 0 | 1 | 2 | 3;

/** A threshold of the score and the class at or past it */
type Anchor = readonly [threshold: number, cls: Class];

type FacetBase = {
  key: string;
  label: string;
  /** The label of a chip, which has no column header */
  short: string;
  icon?: ComponentProps<typeof GameIconSprite>["src"];
  group: FacetGroup;
  better: "higher" | "lower";
  /** What the facet classifies by, and sorts and ranks by unless `order` says otherwise; null is a value the country lacks */
  score: (row: CountryHealth, lobby: LobbyIncome) => number | null;
  /** What the facet sorts and ranks by where its cell prints something other than its score */
  order?: (row: CountryHealth) => number;
  /** A score as text; `dense` where space is short */
  format: (score: number, dense?: boolean) => string;
  /** The row's value as text, where it is not its score */
  text?: (row: CountryHealth, score: number) => string;
  /** The class a chip needs: 2 unless a single step decides a battle */
  cut?: 1;
  /** Only trouble reads ("down") or only strength ("up") */
  oneSided?: "down" | "up";
  /** A whole-number facet, whose median is rounded so that one step always shows */
  int?: true;
  /** In the expanded grid and the breakdowns only */
  detailOnly?: true;
  /** A chip only: not a column nor a lens */
  chipOnly?: true;
  /** A lens and a column only: as a chip, it would repeat another */
  noChip?: true;
  /** At −2 or worse, a chip that sorts first and is never hidden behind "n more" */
  alarm?: true;
};

export type Facet =
  /** Classes by its ratio to the reference: the steps are ratios */
  | (FacetBase & { kind: "ratio"; steps: readonly [number, number, number] })
  /** Classes by its units from the reference */
  | (FacetBase & { kind: "units"; steps: readonly [number, number, number] })
  /** Classes on the game's own fixed anchors, whatever the reference */
  | (FacetBase & {
      kind: "anchors";
      anchors: { bad?: readonly Anchor[]; good?: readonly Anchor[] };
      /** The anchor where the reference would be */
      reference: string;
    })
  /** A state that is neither good nor bad: a quiet chip */
  | (FacetBase & { kind: "state" });

export type FacetKey = (typeof FACETS)[number]["key"];

type LobbyIncome = { medianIncome: number };

export const DASH = "–";
const MINUS = "−";

export function compact(n: number) {
  const a = Math.abs(n);
  const sign = n < 0 && Math.round(a) !== 0 ? MINUS : "";
  if (a >= 1e6) return sign + (a / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M";
  if (a >= 1e4) return sign + Math.round(a / 1e3) + "k";
  if (a >= 1e3) return sign + (a / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
  return sign + Math.round(a);
}

const percent = (x: number) => `${Math.round(x * 100)}%`;
const signed = (x: number) => (x > 0 ? "+" : x < 0 ? MINUS : "") + Math.abs(x);
const fixed = (digits: number) => (x: number) => x.toFixed(digits);
const whole = (x: number) => String(Math.round(x));
export const oneDecimalPercent = (x: number, dense?: boolean) =>
  `${dense ? Math.round(x) : x.toFixed(1)}%`;

/** Heavy ships, light ships and galleys: transports are left out */
export const warships = ({ ships }: CountryHealth) => ships.heavy + ships.light + ships.galley;

/** Every regiment, as all count against the force limit, mercenaries too */
export const regiments = ({ regiments: x }: CountryHealth) =>
  x.infantry + x.cavalry + x.artillery + x.mercenary;

/** Treasury less loans */
const netTreasury = (row: CountryHealth) => row.treasury - row.loans;

/**
 * Months of income in the treasury. Debt is measured against the nation's
 * own income; savings against at least the lobby's median income, so a
 * near-dead nation on a hoard isn't the best saver.
 */
export function treasuryMonths(row: CountryHealth, medianIncome: number) {
  const net = netTreasury(row);
  return net / Math.max(1, row.income, net < 0 ? 0 : medianIncome);
}

/**
 * The share of max manpower left once the regiments reinforce. A deficit is
 * the men owed (in thousands, below 0), as its cell prints: every deficit is
 * already the worst class, so only their order depends on it.
 */
const manpowerScore = (row: CountryHealth) => {
  if (row.maxManpower <= 0) return null;
  return row.netManpower < 0 ? row.netManpower : Math.min(1, row.netManpower / row.maxManpower);
};

const pips = (leader: CountryHealth["bestGeneral"]) =>
  leader ? leader.fire + leader.shock + leader.maneuver + leader.siege : null;

const RATIO = [1.5, 2.5, 4] as const;
const MORALE = [1.06, 1.12, 1.2] as const;
/**
 * Regiments of the force limit: an alarm, then a worse one. Players often go
 * a little over at war: of the players in unmodded saves of the corpus, 16%
 * are over at all, 5.3% by a quarter and 2.4% by half.
 */
const FL_OVER = 1.25;
const FL_FAR_OVER = 1.5;

// Grouped as the expanded grid shows them: detail facets sit beside their parents.
export const FACETS = [
  {
    key: "greatPower",
    label: "Great power score",
    short: "GP score",
    icon: "power_projection",
    group: "Economy",
    better: "higher",
    kind: "ratio",
    steps: RATIO,
    // Mostly development, which has its own chip
    noChip: true,
    score: (r) => r.greatPowerScore,
    format: compact,
  },
  {
    key: "income",
    label: "Income",
    short: "Income",
    icon: "profit",
    group: "Economy",
    better: "higher",
    kind: "ratio",
    steps: RATIO,
    score: (r) => r.income,
    format: compact,
  },
  {
    key: "treasury",
    label: "Treasury − loans",
    short: "Treasury",
    icon: "gold",
    group: "Economy",
    better: "higher",
    kind: "anchors",
    alarm: true,
    anchors: {
      bad: [
        [-6, -1],
        [-24, -2],
        [-60, -3],
      ],
      good: [
        [12, 1],
        [36, 2],
        [120, 3],
      ],
    },
    reference: "0 mo",
    score: (r, lobby) => treasuryMonths(r, lobby.medianIncome),
    format: (months) => `${compact(months)} mo`,
    text: (r) => compact(netTreasury(r)),
    order: netTreasury,
  },
  {
    key: "development",
    label: "Autonomy adjusted development",
    short: "Dev",
    icon: "autonomy_development",
    group: "Economy",
    better: "higher",
    kind: "ratio",
    steps: RATIO,
    score: (r) => r.development,
    format: compact,
  },
  {
    key: "inflation",
    label: "Inflation",
    short: "Infl.",
    icon: "inflation",
    group: "Economy",
    better: "lower",
    kind: "anchors",
    anchors: {
      bad: [
        [5, -1],
        [10, -2],
        [20, -3],
      ],
    },
    reference: "<5%",
    score: (r) => r.inflation,
    format: oneDecimalPercent,
  },
  {
    key: "corruption",
    label: "Corruption",
    short: "Corr.",
    icon: "corruption",
    group: "Economy",
    better: "lower",
    kind: "anchors",
    // As rare per step as inflation's: AI great powers often sit at 1
    anchors: {
      bad: [
        [2, -1],
        [3, -2],
        [10, -3],
      ],
    },
    reference: "<2",
    score: (r) => r.corruption,
    format: (x, dense) => (dense ? whole(x) : x.toFixed(1)),
  },
  {
    key: "balance",
    label: "Monthly balance",
    short: "Balance",
    group: "Economy",
    better: "higher",
    kind: "anchors",
    chipOnly: true,
    alarm: true,
    // A deficit of a tenth of the income it is drawn from is past breakeven noise
    anchors: {
      bad: [
        [-0.1, -2],
        [-0.5, -3],
      ],
    },
    reference: "≥0",
    score: (r) => r.monthlyBalance / Math.max(1, r.monthlyIncome),
    format: percent,
    text: (r) => compact(r.monthlyBalance),
    order: (r) => r.monthlyBalance,
  },
  {
    key: "army",
    label: "Army (men)",
    short: "Army",
    icon: "infantry",
    group: "Army",
    better: "higher",
    kind: "ratio",
    steps: RATIO,
    score: (r) => r.army,
    // In thousands of men
    format: (s) => compact(s * 1000),
  },
  {
    key: "manpower",
    label: "Manpower after reinforcing",
    short: "Manpower",
    icon: "manpower",
    group: "Army",
    better: "higher",
    kind: "anchors",
    oneSided: "down",
    alarm: true,
    anchors: {
      bad: [
        [0.5, -1],
        [0.25, -2],
        [0.1, -3],
      ],
    },
    reference: "≥50%",
    score: manpowerScore,
    format: percent,
    // A deficit is men owed, never a negative share
    text: (r, score) => (score < 0 ? compact(r.netManpower * 1000) : percent(score)),
  },
  {
    key: "maxManpower",
    label: "Max manpower",
    short: "Max MP",
    icon: "max_manpower",
    group: "Army",
    better: "higher",
    kind: "ratio",
    steps: RATIO,
    detailOnly: true,
    score: (r) => r.maxManpower,
    format: (x) => compact(x * 1000),
  },
  {
    key: "morale",
    label: "Land morale",
    short: "Morale",
    icon: "land_morale",
    group: "Army",
    better: "higher",
    kind: "ratio",
    steps: MORALE,
    cut: 1,
    score: (r) => r.landMorale?.total ?? null,
    format: fixed(2),
  },
  {
    key: "discipline",
    label: "Discipline",
    short: "Disc.",
    icon: "discipline",
    group: "Army",
    better: "higher",
    kind: "units",
    steps: [5, 10, 15],
    cut: 1,
    score: (r) => r.discipline?.total ?? null,
    format: oneDecimalPercent,
  },
  {
    key: "infantryCombatAbility",
    label: "Infantry combat ability",
    short: "Inf. CA",
    icon: "infantry_power",
    group: "Army",
    better: "higher",
    kind: "units",
    steps: [10, 20, 30],
    score: (r) => r.infantryCombatAbility?.total ?? null,
    format: oneDecimalPercent,
  },
  {
    key: "cavalryCombatAbility",
    label: "Cavalry combat ability",
    short: "Cav. CA",
    icon: "cavalry_power",
    group: "Army",
    better: "higher",
    kind: "units",
    steps: [10, 20, 30],
    // Few regiments are cavalry: a chip would speak for an arm that hardly fights
    detailOnly: true,
    score: (r) => r.cavalryCombatAbility?.total ?? null,
    format: oneDecimalPercent,
  },
  {
    key: "professionalism",
    label: "Professionalism",
    short: "Prof.",
    icon: "professionalism",
    group: "Army",
    better: "higher",
    kind: "units",
    steps: [15, 30, 45],
    score: (r) => r.professionalism * 100,
    format: (x) => `${Math.round(x)}%`,
  },
  {
    key: "general",
    label: "Best general (pips)",
    short: "General",
    icon: "general",
    group: "Army",
    better: "higher",
    kind: "units",
    steps: [2, 4, 6],
    int: true,
    score: (r) => pips(r.bestGeneral),
    format: whole,
  },
  {
    key: "tradition",
    label: "Army tradition",
    short: "Trad.",
    icon: "army_tradition",
    group: "Army",
    better: "higher",
    kind: "units",
    steps: [15, 30, 45],
    detailOnly: true,
    score: (r) => r.armyTradition,
    format: whole,
  },
  {
    key: "forceLimit",
    label: "Regiments of the force limit",
    short: "FL",
    icon: "land_force_limit",
    group: "Army",
    better: "lower",
    kind: "anchors",
    chipOnly: true,
    alarm: true,
    anchors: {
      bad: [
        [FL_OVER, -2],
        [FL_FAR_OVER, -3],
      ],
    },
    reference: "≤100%",
    score: (r) => {
      // Where the save leaves the limit uncertain, the most it can be: no false alarm
      const limit = r.landForceLimit?.range?.[1] ?? r.landForceLimit?.total;
      return limit && limit > 0 ? regiments(r) / limit : null;
    },
    format: percent,
  },
  {
    key: "navy",
    label: "Warships",
    short: "Navy",
    icon: "heavy_ship",
    group: "Navy",
    better: "higher",
    kind: "ratio",
    steps: RATIO,
    // A small navy is a choice, not a trouble; none is no value at all
    oneSided: "up",
    score: (r) => warships(r) || null,
    format: compact,
  },
  {
    key: "admiral",
    label: "Best admiral (pips)",
    short: "Admiral",
    icon: "admiral",
    group: "Navy",
    better: "higher",
    kind: "units",
    steps: [2, 4, 6],
    int: true,
    detailOnly: true,
    score: (r) => pips(r.bestAdmiral),
    format: whole,
  },
  {
    key: "navalMorale",
    label: "Naval morale",
    short: "N. morale",
    icon: "naval_morale",
    group: "Navy",
    better: "higher",
    kind: "ratio",
    steps: MORALE,
    detailOnly: true,
    score: (r) => (warships(r) > 0 ? (r.navalMorale ?? null) : null),
    format: fixed(2),
  },
  {
    key: "tech",
    label: "Military tech",
    short: "Mil tech",
    icon: "powers_military_tech",
    group: "State",
    better: "higher",
    kind: "units",
    steps: [1, 2, 3],
    int: true,
    cut: 1,
    score: (r) => r.technology.mil,
    format: whole,
  },
  {
    key: "techAdm",
    label: "Administrative tech",
    short: "Adm",
    icon: "powers_administrative_tech",
    group: "State",
    better: "higher",
    kind: "units",
    steps: [1, 2, 3],
    int: true,
    detailOnly: true,
    score: (r) => r.technology.adm,
    format: whole,
  },
  {
    key: "techDip",
    label: "Diplomatic tech",
    short: "Dip",
    icon: "powers_diplomatic_tech",
    group: "State",
    better: "higher",
    kind: "units",
    steps: [1, 2, 3],
    int: true,
    detailOnly: true,
    score: (r) => r.technology.dip,
    format: whole,
  },
  {
    key: "ideas",
    label: "Ideas unlocked",
    short: "Ideas",
    icon: "idea_groups",
    group: "State",
    better: "higher",
    kind: "units",
    steps: [4, 8, 12],
    int: true,
    score: (r) => r.ideasUnlocked,
    format: whole,
  },
  {
    key: "stability",
    label: "Stability",
    short: "Stab.",
    icon: "stability",
    group: "State",
    better: "higher",
    kind: "anchors",
    int: true,
    oneSided: "down",
    alarm: true,
    // +1 to +3 is normal play: only a shortfall reads
    anchors: {
      bad: [
        [0, -1],
        [-1, -2],
        [-2, -3],
      ],
    },
    reference: "≥+1",
    score: (r) => r.stability,
    format: signed,
  },
  {
    key: "overextension",
    label: "Overextension",
    short: "OE",
    group: "State",
    better: "lower",
    kind: "anchors",
    chipOnly: true,
    alarm: true,
    anchors: {
      bad: [
        [0.5, -2],
        [1, -3],
      ],
    },
    reference: "<50%",
    score: (r) => r.overextension,
    format: percent,
  },
  {
    key: "warExhaustion",
    label: "War exhaustion",
    short: "WE",
    group: "State",
    better: "lower",
    kind: "anchors",
    chipOnly: true,
    alarm: true,
    anchors: {
      bad: [
        [10, -2],
        [15, -3],
      ],
    },
    reference: "<10",
    score: (r) => r.warExhaustion,
    format: fixed(1),
  },
  {
    key: "atWar",
    label: "At war",
    short: "At war",
    group: "State",
    better: "lower",
    kind: "state",
    chipOnly: true,
    score: (r) => r.wars.length,
    format: whole,
  },
] as const satisfies readonly Facet[];

const ALL: readonly Facet[] = FACETS;
export const facetOf = (key: FacetKey): Facet => ALL.find((f) => f.key === key)!;

/** The lens strip and the columns at 800 */
export const LENS_FACETS = ALL.filter((f) => !f.detailOnly && !f.chipOnly);
/** The columns of the expanded grid */
export const GRID_FACETS = ALL.filter((f) => !f.chipOnly);
/** What may show as a chip */
const CHIP_FACETS = ALL.filter((f) => !f.detailOnly && !f.noChip);

export type Lobby = LobbyIncome & {
  rows: readonly CountryHealth[];
  /** The median score of each facet over the rows, whole for whole-number facets */
  medians: ReadonlyMap<string, number | null>;
  /** The pinned nation, when it is the reference */
  pin: CountryHealth | undefined;
};

function median(xs: number[]) {
  const s = xs.toSorted((a, b) => a - b);
  if (s.length === 0) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The rows on screen, and the pinned nation when it is the reference */
export function lobby(rows: readonly CountryHealth[], pinTag?: string | null): Lobby {
  const medianIncome = median(rows.map((r) => r.income)) ?? 0;
  const medians = new Map<string, number | null>();
  for (const f of ALL) {
    const scores = rows.map((r) => f.score(r, { medianIncome })).filter((x) => x !== null);
    const m = median(scores);
    medians.set(f.key, f.int && m !== null ? Math.round(m) : m);
  }
  return { rows, medianIncome, medians, pin: rows.find((r) => r.tag === pinTag) };
}

/**
 * What a facet is measured against: the pinned nation's score, or the median
 * when nothing is pinned or the pinned nation has none (or none to divide by). Anchored facets have
 * no moving reference.
 */
export function reference(lobby: Lobby, f: Facet): { value: number | null; pinned: boolean } {
  if (f.kind === "anchors" || f.kind === "state") return { value: null, pinned: false };
  const pinned = lobby.pin && f.score(lobby.pin, lobby);
  // A ratio to nothing says nothing: a pinned nation without an army is measured by the median
  if (pinned != null && (f.kind !== "ratio" || pinned > 0)) return { value: pinned, pinned: true };
  return { value: lobby.medians.get(f.key) ?? null, pinned: false };
}

/** Covers the rounding of the save's 32-bit floats: 70% − 40% is a step of 30 */
const EPSILON = 1e-4;
const passed = (x: number, steps: readonly number[]) =>
  steps.filter((t) => x >= t - EPSILON).length;

/** The class of a row's facet; null when it has no value */
export function classify(row: CountryHealth, f: Facet, lobby: Lobby): Class | null {
  const s = f.score(row, lobby);
  if (s === null || !Number.isFinite(s)) return null;
  const dir = f.better === "higher" ? 1 : -1;
  let c = 0;
  switch (f.kind) {
    case "ratio": {
      const ref = reference(lobby, f).value;
      if (ref === null || !(ref > 0)) break;
      if (s <= 0) {
        c = -3 * dir;
        break;
      }
      const r = s / ref;
      c = dir * (r >= 1 ? passed(r, f.steps) : -passed(1 / r, f.steps));
      break;
    }
    case "units": {
      const ref = reference(lobby, f).value;
      if (ref === null) break;
      const d = s - ref;
      c = dir * Math.sign(d) * passed(Math.abs(d), f.steps);
      break;
    }
    case "anchors": {
      const at = (t: number, sign: number) => sign * dir * (s - t) >= 0;
      for (const [t, cls] of f.anchors.good ?? []) if (at(t, 1)) c = cls;
      for (const [t, cls] of f.anchors.bad ?? []) if (at(t, -1)) c = cls;
      break;
    }
  }
  if (f.oneSided === "down") c = Math.min(0, c);
  if (f.oneSided === "up") c = Math.max(0, c);
  return Math.max(-3, Math.min(3, c)) as Class;
}

/** A row's facet as text: "–" when it has no value */
export function cellText(row: CountryHealth, f: Facet, lobby: Lobby, dense?: boolean) {
  const s = f.score(row, lobby);
  if (s === null) return DASH;
  return f.text ? f.text(row, s) : f.format(s, dense);
}

/** The reference of a facet as text: the median, the pinned value, or the game's anchor */
export function referenceText(lobby: Lobby, f: Facet, dense?: boolean) {
  if (f.kind === "anchors") return f.reference;
  const { value } = reference(lobby, f);
  return value === null ? DASH : f.format(value, dense);
}

export type Direction = "best" | "trouble";

/**
 * What a row sorts and ranks by: the number its cell prints, and the text,
 * as rows that print alike are tied however their unrounded values differ
 */
function printed(row: CountryHealth, f: Facet, lobby: Lobby) {
  const s = f.score(row, lobby);
  if (s === null) return null;
  return { key: f.order ? f.order(row) : s, text: f.text ? f.text(row, s) : f.format(s) };
}

type Printed = NonNullable<ReturnType<typeof printed>>;

/** Above 0 when `a` prints a better number than `b`; 0 when they print alike */
const compare = (f: Facet, a: Printed, b: Printed) =>
  a.text === b.text ? 0 : (f.better === "higher" ? 1 : -1) * (a.key - b.key);

/** Orders rows by the number a facet prints: best-first or trouble-first, with no value last */
export function sortRows(lobby: Lobby, f: Facet, direction: Direction) {
  const sign = direction === "best" ? 1 : -1;
  const keyed = lobby.rows.map((row) => ({ row, p: printed(row, f, lobby) }));
  keyed.sort((a, b) => {
    if (a.p === null || b.p === null) return a.p === null ? (b.p === null ? 0 : 1) : -1;
    return sign * compare(f, b.p, a.p) || b.row.income - a.row.income;
  });
  return keyed.map((x) => x.row);
}

/** 1 + the nations that print a better number; tied when another prints the same */
export function rank(row: CountryHealth, f: Facet, lobby: Lobby) {
  const p = printed(row, f, lobby);
  if (p === null) return null;
  const all = lobby.rows.map((r) => printed(r, f, lobby)).filter((x) => x !== null);
  const better = all.filter((x) => compare(f, x, p) > 0).length;
  const tied = all.filter((x) => x.text === p.text).length > 1;
  return { rank: better + 1, of: all.length, tied };
}

export type Chip = { facet: Facet; cls: Class };

const CAP_BAD = 4;
const CAP_GOOD = 3;

/**
 * What stands out about a row, besides the lens: troubles worst-first, then
 * strengths with the strongest last. Alarms are never held back behind "n
 * more". Quiet chips are states: at war, and no general where the reference
 * has one.
 */
export function standouts(row: CountryHealth, lobby: Lobby, lens: Facet) {
  // In a lobby of a few, every step counts
  const few = lobby.rows.length <= 4;
  const chips: Chip[] = [];
  for (const facet of CHIP_FACETS) {
    if (facet === lens || facet.kind === "state") continue;
    const cls = classify(row, facet, lobby);
    if (cls === null) continue;
    const relative = facet.kind === "ratio" || facet.kind === "units";
    const cut = facet.cut ?? (relative && few ? 1 : 2);
    if (Math.abs(cls) >= cut) chips.push({ facet, cls });
  }

  const alarm = (x: Chip) => (x.facet.alarm && x.cls <= -2 ? 0 : 1);
  const bad = chips.filter((x) => x.cls < 0).sort((a, b) => alarm(a) - alarm(b) || a.cls - b.cls);
  const alarms = bad.filter((x) => alarm(x) === 0).length;
  const shownBad = Math.max(CAP_BAD, alarms);
  const good = chips.filter((x) => x.cls > 0).sort((a, b) => a.cls - b.cls);
  const hiddenGood = Math.max(0, good.length - CAP_GOOD);

  const quiet: Chip[] = [];
  const general = facetOf("general");
  if (
    lens !== general &&
    general.score(row, lobby) === null &&
    reference(lobby, general).value !== null
  ) {
    quiet.push({ facet: general, cls: 0 });
  }
  const atWar = facetOf("atWar");
  if (row.wars.length > 0) quiet.push({ facet: atWar, cls: 0 });

  return {
    bad: bad.slice(0, shownBad),
    restBad: bad.slice(shownBad),
    good: good.slice(hiddenGood),
    restGood: good.slice(0, hiddenGood),
    quiet,
  };
}
