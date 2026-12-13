import { useCallback, useId, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import type { CountryDetails } from "../../types/models";
import { useEu4Worker } from "../../worker";
import type { Eu4Worker } from "../../worker";
import { Alert } from "@/components/Alert";
import { formatFloat, formatInt } from "@/lib/format";
import type { InstitutionCost, StatBreakdown } from "@/wasm/wasm_eu4";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Table } from "@/components/Table";
import { DataTable } from "@/components/DataTable";
import { useThrottle } from "@/hooks/useThrottle";
import { Divider } from "@/components/Divider";
import { Tooltip } from "@/components/Tooltip";
import { Link } from "@/components/Link";
import { Badge } from "@/components/Badge";
import { calculateInstitutionSteps, consolidateSteps } from "./institutionSteps";
import { check } from "@/lib/isPresent";
import {
  useDevelopmentCostAdjustments,
  useEu4Actions,
  useEu4Meta,
  useExpandInfrastructureCosts,
} from "../../store";
import { AdjustmentInput } from "../../components/stat-breakdown/AdjustmentInput";
import { RemoveButton } from "../../components/stat-breakdown/AdjustmentRow";
import { StatPopover } from "../../components/stat-breakdown/StatPopover";
import styles from "./CountryInstitution.module.css";
import { useProvinceOnMap } from "../../hooks/useProvinceOnMap";

const COUNTRY_ADJUSTMENT_ID = "country-development-cost-adjustment";

type InstitutionRow = InstitutionCost & {
  tag: string;
  /** The adjustments that the costs include */
  adjustments: { country: number; province: number | undefined };
};

function DevelopmentCost({ row }: { row: InstitutionRow }) {
  const id = row.province_id;
  const { country, province } = row.adjustments;
  const { adjustCountryDevelopmentCost, adjustProvinceDevelopmentCost } = useEu4Actions();
  const { countries, provinces } = useDevelopmentCostAdjustments();
  const adjustment = provinces.get(id);

  const applyToAll = () => {
    flushSync(() => {
      adjustCountryDevelopmentCost(row.tag, adjustment ?? 0);
      // A 0 still settles the cost of the province
      if (adjustment !== 0) {
        adjustProvinceDevelopmentCost(id, undefined);
      }
    });
    document.getElementById(COUNTRY_ADJUSTMENT_ID)?.focus();
  };

  return (
    <StatPopover
      stat="Development cost"
      subject={row.name}
      total={row.total}
      range={row.range}
      load={useCallback(
        async (worker) =>
          check(
            await worker.eu4GetProvinceDevelopmentCost(id, country, province),
            "Unknown province",
          ),
        [id, country, province],
      )}
      adjustment={{
        effect: "add",
        value: adjustment,
        onChange: (value) => adjustProvinceDevelopmentCost(id, value),
        onApplyToAll: countries.has(row.tag) ? undefined : applyToAll,
      }}
    />
  );
}

function ExpandInfrastructureCost({ tag, breakdown }: { tag: string; breakdown: StatBreakdown }) {
  const labelId = useId();
  const cost = useExpandInfrastructureCosts().get(tag);
  const { setExpandInfrastructureCost } = useEu4Actions();

  return (
    <div className="flex max-w-96 items-center justify-between gap-4">
      <span id={labelId}>Expand infrastructure mana cost:</span>
      <span className="w-20 shrink-0">
        <StatPopover
          stat={breakdown.stat}
          subject={breakdown.subject}
          total={breakdown.total}
          range={breakdown.range}
          load={useCallback(async () => breakdown, [breakdown])}
          labelId={labelId}
          adjustment={{
            effect: "replace",
            value: cost,
            onChange: (value) => setExpandInfrastructureCost(tag, value),
          }}
        />
      </span>
    </div>
  );
}

function InstructionSteps({ row }: { row: InstitutionCost }) {
  const steps = useMemo(() => consolidateSteps(calculateInstitutionSteps(row)), [row]);

  return (
    <div className="space-y-1 text-xs">
      {steps.map((step, index) => {
        switch (step.type) {
          case "edict":
            return (
              <div key={step.type}>
                <abbr
                  title={`${step.change === "enact" ? "Enact" : "Swap to"} Encourage Development`}
                  className="cursor-help no-underline"
                >
                  {step.change === "enact" ? "Enact edict" : "Swap edict"}
                </abbr>
              </div>
            );
          case "develop":
            return (
              <div key={`dev-${index}`}>
                Dev {step.from}
                {step.to !== step.from ? ` → ${step.to}` : ""}
                {step.followedBy.map((f) =>
                  f.type == "expand" ? (
                    <abbr
                      key={f.type}
                      title="Then expand infrastructure"
                      className="cursor-help text-purple-600 no-underline dark:text-purple-400"
                    >
                      {" "}
                      (expand){(f.times ?? 1) > 1 ? ` (${f.times}x)` : ""}
                    </abbr>
                  ) : (
                    <abbr
                      key={f.type}
                      title="Then exploit development"
                      className="cursor-help text-amber-600 no-underline dark:text-amber-400"
                    >
                      {" "}
                      (exploit)
                    </abbr>
                  ),
                )}
              </div>
            );
        }
      })}
    </div>
  );
}

const columnHelper = createColumnHelper<InstitutionRow>();
const columns = [
  columnHelper.accessor("name", {
    header: ({ column }) => <Table.ColumnHeader column={column} title="Province" />,
    enableColumnFilter: true,
    cell: ({ row }) => (
      <div className="font-medium">
        {row.original.name} <span className="text-gray-500">({row.original.province_id})</span>
      </div>
    ),
  }),

  columnHelper.accessor("current_institution_progress", {
    enableColumnFilter: false,
    header: ({ column }) => <Table.ColumnHeader column={column} title="Progress" />,
    cell: (info) => (
      <div className="text-right">
        <div className="relative pt-1">
          <div className="h-1.5 w-full rounded-full bg-gray-200 dark:bg-gray-700">
            <div
              className="h-1.5 rounded-full bg-blue-500"
              style={{ width: `${Math.min(100, info.getValue())}%` }}
            ></div>
          </div>
          <div className="mt-1 text-xs font-medium">{formatFloat(info.getValue(), 2)}%</div>
        </div>
      </div>
    ),
  }),

  columnHelper.accessor("total", {
    enableColumnFilter: false,
    header: ({ column }) => (
      <Table.ColumnHeader column={column} className={styles["header"]} title="Dev cost" />
    ),
    cell: ({ row }) => (
      <div className="text-right">
        <DevelopmentCost row={row.original} />
      </div>
    ),
  }),

  columnHelper.accessor("mana_cost", {
    enableColumnFilter: false,
    header: ({ column }) => (
      <Table.ColumnHeader column={column} className={styles["header"]} title="Mana cost" />
    ),
    cell: (info) => <div className="text-right">{formatInt(info.getValue())}</div>,
  }),

  columnHelper.display({
    id: "instructions",
    header: ({ column }) => (
      <Tooltip>
        <Tooltip.Trigger asChild>
          <Table.ColumnHeader column={column} title="Instructions" />
        </Tooltip.Trigger>
        <Tooltip.Content className="max-w-72">
          Step-by-step instructions to achieve the optimal mana cost
        </Tooltip.Content>
      </Tooltip>
    ),
    cell: ({ row }) => <InstructionSteps row={row.original} />,
    size: 250, // Make this column wider to accommodate instructions
  }),
];

export const CountryInstitution = ({ details }: { details: CountryDetails }) => {
  const { tag } = details;
  const expandCost = useExpandInfrastructureCosts().get(tag);
  const [edict, setEdict] = useState(true);
  const { countries, provinces } = useDevelopmentCostAdjustments();
  const { adjustCountryDevelopmentCost } = useEu4Actions();
  const onMap = useProvinceOnMap();
  const countryAdjustment = countries.get(tag) ?? 0;
  const meta = useEu4Meta();
  // What reorders the rows. Adjusting a province leaves its row in place.
  const order = useMemo(
    () => ({ meta, tag, countryAdjustment, expandCost, edict }),
    [meta, tag, countryAdjustment, expandCost, edict],
  );
  const institutionPush = useThrottle(
    useCallback(
      async (worker: Eu4Worker) => {
        const { tag, countryAdjustment, expandCost, edict } = order;
        const push = await worker.eu4GetCountryInstitutionPush(
          tag,
          countryAdjustment,
          expandCost,
          edict,
          provinces,
        );
        const rows = push.dev_push.map((x): InstitutionRow => {
          const province = provinces.get(x.province_id);
          return { ...x, tag, adjustments: { country: countryAdjustment, province } };
        });
        return { ...push, rows, order };
      },
      [order, provinces],
    ),
    150,
  );

  const { data, error } = useEu4Worker(institutionPush);

  if (error) {
    return <Alert.Error msg={error} />;
  }

  if (data === undefined) {
    return null;
  }

  return (
    <div>
      <Badge
        variant={data.institutions_embraced == data.institutions_available ? "green" : "default"}
      >
        {data.institutions_embraced == data.institutions_available
          ? "All"
          : `${formatInt(data.institutions_embraced)}/${formatInt(data.institutions_available)}`}{" "}
        institutions embraced
      </Badge>
      <Divider paddingClassNames="pt-5">
        Dev Push Institution (
        <Link target="_blank" href="/docs/eu4-guides/optimize-dev-push-institution/">
          guide
        </Link>
        )
      </Divider>
      {data.expand_infrastructure_cost ? (
        <>
          {/* Apart enough for the touch area of a cost */}
          <div className="space-y-1 pt-5 pointer-coarse:space-y-3.5">
            <ExpandInfrastructureCost
              key={tag}
              tag={tag}
              breakdown={data.expand_infrastructure_cost}
            />
            {data.edict_available ? (
              <label className="flex max-w-96 items-center justify-between gap-4">
                Encourage Development edict:
                <span className="flex w-20 shrink-0 items-center">
                  <input
                    type="checkbox"
                    className="size-4 accent-sky-600"
                    checked={edict}
                    onChange={(e) => setEdict(e.currentTarget.checked)}
                  />
                </span>
              </label>
            ) : null}
            {countries.has(tag) ? (
              <div className="flex max-w-104 items-center justify-between gap-4">
                <label htmlFor={COUNTRY_ADJUSTMENT_ID}>Country-wide dev cost adjustment:</label>
                <span className="flex w-28 shrink-0 items-center gap-1">
                  <AdjustmentInput
                    key={tag}
                    id={COUNTRY_ADJUSTMENT_ID}
                    className="w-14"
                    placeholder="0"
                    value={countryAdjustment || undefined}
                    // Stays while it has no number
                    onChange={(value) => adjustCountryDevelopmentCost(tag, value ?? 0)}
                  />
                  %
                  <RemoveButton
                    aria-label="Remove country-wide adjustment"
                    onClick={(e) => {
                      e.currentTarget.closest<HTMLElement>("[role=tabpanel]")?.focus();
                      adjustCountryDevelopmentCost(tag, undefined);
                    }}
                  />
                </span>
              </div>
            ) : null}
          </div>

          <DataTable
            className="pt-6"
            data={data.rows}
            columns={columns}
            getRowId={(row) => String(row.province_id)}
            onRow={{
              hover: (row) => onMap.hover(row?.province_id ?? null),
              focus: (row) => onMap.focus(row?.province_id ?? null),
              press: (row) => onMap.go(row.province_id),
            }}
            orderKey={data.order}
            pagination={true}
            autoResetPageIndex={false}
            enableColumnFilters={true}
          />
        </>
      ) : (
        <p className="pt-5">Development costs are not available for this version of EU4.</p>
      )}
    </div>
  );
};
