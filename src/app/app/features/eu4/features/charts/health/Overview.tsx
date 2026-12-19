import { useCallback, useEffect, useMemo } from "react";
import ChevronDownIcon from "@heroicons/react/20/solid/ChevronDownIcon";
import { Alert } from "@/components/Alert";
import { Select } from "@/components/Select";
import { ToggleGroup } from "@/components/ToggleGroup";
import { Tooltip } from "@/components/Tooltip";
import { useVisualizationDispatch } from "@/components/viz";
import { createCsv } from "@/lib/csv";
import type { CountryHealth } from "@/wasm/wasm_eu4";
import { Flag } from "../../../components/avatars";
import { useAnalysisWorker } from "../../../worker";
import {
  useChartDrawer,
  useEu4Actions,
  useEu4Meta,
  useHealthView,
  useTagFilter,
} from "../../../store";
import type { HealthView } from "../../../store";
import { VizHeader } from "../ChartDrawerTitle";
import { LENS_FACETS, facetOf, lobby, regiments, sortRows, warships } from "./facets";
import type { FacetKey } from "./facets";
import { HealthList } from "./HealthList";
import { HealthTable } from "./HealthTable";

const NO_ROWS: CountryHealth[] = [];

type CsvValue = string | number | undefined;
/** Text in quotes, as a name may hold a comma */
const quoted = (text: string | undefined) => text && `"${text.replaceAll('"', '""')}"`;
const leader = (prefix: string, of: (x: CountryHealth) => CountryHealth["bestGeneral"]) => [
  [`${prefix}_name`, (x: CountryHealth) => quoted(of(x)?.name)] as const,
  ...(["fire", "shock", "maneuver", "siege"] as const).map(
    (key) => [`${prefix}_${key}`, (x: CountryHealth) => of(x)?.[key]] as const,
  ),
];

/** The raw values, a column each */
const CSV_COLUMNS: (readonly [string, (x: CountryHealth) => CsvValue])[] = [
  ["tag", (x) => x.tag],
  ["name", (x) => quoted(x.name)],
  ["great_power_score", (x) => x.greatPowerScore],
  ["income", (x) => x.income],
  ["treasury", (x) => x.treasury],
  ["loans", (x) => x.loans],
  ["monthly_income", (x) => x.monthlyIncome],
  ["monthly_balance", (x) => x.monthlyBalance],
  ["development", (x) => x.development],
  ["inflation", (x) => x.inflation],
  ["corruption", (x) => x.corruption],
  ["army_thousands", (x) => x.army],
  ["manpower", (x) => x.manpower],
  ["net_manpower", (x) => x.netManpower],
  ["max_manpower", (x) => x.maxManpower],
  ["land_morale", (x) => x.landMorale?.total],
  ["discipline", (x) => x.discipline?.total],
  ["infantry_combat_ability", (x) => x.infantryCombatAbility?.total],
  ["cavalry_combat_ability", (x) => x.cavalryCombatAbility?.total],
  ["artillery_combat_ability", (x) => x.artilleryCombatAbility?.total],
  ["land_force_limit", (x) => x.landForceLimit?.total],
  ["regiments", regiments],
  ["professionalism", (x) => x.professionalism],
  ["army_tradition", (x) => x.armyTradition],
  ...leader("general", (x) => x.bestGeneral),
  ["warships", warships],
  ["transports", (x) => x.ships.transport],
  ["naval_morale", (x) => x.navalMorale],
  ["navy_tradition", (x) => x.navyTradition],
  ...leader("admiral", (x) => x.bestAdmiral),
  ["adm_tech", (x) => x.technology.adm],
  ["dip_tech", (x) => x.technology.dip],
  ["mil_tech", (x) => x.technology.mil],
  ["ideas_unlocked", (x) => x.ideasUnlocked],
  ["stability", (x) => x.stability],
  ["war_exhaustion", (x) => x.warExhaustion],
  ["overextension", (x) => x.overextension],
  ["wars", (x) => x.wars.length],
];

/** The lobby's standouts at 800px, every facet when expanded */
export const Overview = () => {
  const filter = useTagFilter();
  const { data, error } = useAnalysisWorker(
    useCallback((worker) => worker.eu4GetHealth(filter).then((x) => x.data), [filter]),
  );
  const rows = data ?? NO_ROWS;
  const view = useHealthView();
  const { setHealth } = useEu4Actions();
  const { expanded } = useChartDrawer();
  const player = useEu4Meta().player;
  // The pin is the nation picked, else the save's player; with neither shown, nothing is
  const pin = rows.find((x) => x.tag === view.pin) ?? rows.find((x) => x.tag === player);
  const pinned = view.ref === "pin" && pin !== undefined;
  const l = useMemo(() => lobby(rows, pinned ? pin.tag : null), [rows, pinned, pin]);
  // A detail facet orders the grid only: folded, the list falls back to great power score
  const lens = facetOf(
    expanded || LENS_FACETS.some((f) => f.key === view.facet) ? view.facet : "greatPower",
  );
  const sorted = useMemo(() => sortRows(l, lens, view.dir), [l, lens, view.dir]);
  // Stable, as the grid's columns are built from it
  const onLens = useCallback(
    (facet: FacetKey) =>
      setHealth(
        facet === lens.key
          ? { facet, dir: view.dir === "best" ? "trouble" : "best" }
          : { facet, dir: "best" },
      ),
    [setHealth, lens.key, view.dir],
  );

  const visualizationDispatch = useVisualizationDispatch();
  useEffect(() => {
    visualizationDispatch({
      type: "update-csv-data",
      getCsvData: async () => {
        const csv = rows.map((x) =>
          Object.fromEntries(CSV_COLUMNS.map(([key, value]) => [key, value(x) ?? ""])),
        );
        return createCsv(
          csv,
          CSV_COLUMNS.map(([key]) => key),
        );
      },
    });
  }, [rows, visualizationDispatch]);

  return (
    <Tooltip.Provider delayDuration={300} skipDelayDuration={0} disableHoverableContent>
      <Alert.Error msg={error} />
      <VizHeader>
        <Reference rows={rows} pin={pin} pinned={pinned} setHealth={setHealth} />
      </VizHeader>
      {expanded ? (
        <HealthTable rows={sorted} lobby={l} lens={lens} dir={view.dir} onLens={onLens} />
      ) : (
        <HealthList rows={sorted} lobby={l} lens={lens} dir={view.dir} onLens={onLens} />
      )}
    </Tooltip.Provider>
  );
};

/** "vs [Median | Scotland] ▾": what the rows are measured against, and the nation pinned */
function Reference({
  rows,
  pin,
  pinned,
  setHealth,
}: {
  rows: readonly CountryHealth[];
  pin: CountryHealth | undefined;
  pinned: boolean;
  setHealth: (view: Partial<HealthView>) => void;
}) {
  const byName = useMemo(() => rows.toSorted((a, b) => a.name.localeCompare(b.name)), [rows]);
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-sm text-gray-500 dark:text-slate-400">vs</span>
      <div className="flex items-center rounded-md bg-gray-100 p-[3px] dark:bg-slate-800">
        <ToggleGroup
          type="single"
          aria-label="Measured against"
          value={pinned ? "pin" : "median"}
          onValueChange={(ref) => ref && setHealth({ ref: ref as HealthView["ref"] })}
          className="flex items-center"
        >
          <ToggleGroup.Item variant="segment" value="median">
            Median
          </ToggleGroup.Item>
          {pin && (
            <ToggleGroup.Item variant="segment" value="pin" className="flex items-center gap-1.5">
              <Flag tag={pin.tag} name={pin.name}>
                <Flag.Image size="micro" />
              </Flag>
              <span className="max-w-32 truncate">{pin.name}</span>
            </ToggleGroup.Item>
          )}
        </ToggleGroup>
        <Select
          value={pinned ? pin?.tag : ""}
          onValueChange={(tag) => setHealth({ pin: tag, ref: "pin" })}
        >
          <Select.Trigger
            aria-label="Pin a nation"
            className="h-7 items-center border-0 px-1.5 text-gray-500 hover:text-gray-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ChevronDownIcon className="h-4 w-4" />
          </Select.Trigger>
          <Select.Content className="max-h-96">
            {byName.map((x) => (
              <Select.Item key={x.tag} value={x.tag}>
                {x.name}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </div>
    </div>
  );
}
