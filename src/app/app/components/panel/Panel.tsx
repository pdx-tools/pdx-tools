import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { RadioGroup, Tabs } from "radix-ui";
import { focusRing, focusRingInset } from "@/components/game/focusRing";
import { formatPlateDate } from "@/lib/gameDate";
import { ExactValue } from "./ExactValue";
import { change, exactFigure, figure, NOT_RECORDED } from "./forms";
import type { Form } from "./forms";
import { Help } from "./Help";
import { usePanelHost } from "./host";
import { useArrival, useTab } from "./nav";

/** A figure of the panel's own numbers face, with its full value behind it. */
export function Value({
  value,
  form,
  signed,
}: {
  value: number | null;
  form: Form;
  /** A change, with its sign */
  signed?: boolean;
}) {
  if (value === null)
    return (
      <span className="text-ink-2" aria-label="not recorded">
        {NOT_RECORDED}
      </span>
    );
  return (
    <ExactValue exact={exactFigure(value, form)}>
      {(signed ? change : figure)(value, form)}
    </ExactValue>
  );
}

/** A place among the subject's kind; null for a figure of 0 */
export type Rank = { rank: number; of: number } | null;

export interface Total {
  label: string;
  value: number | null;
  form: Form;
  /** A change, with its sign */
  signed?: true;
  rank?: Rank;
}

/** A tab's button; a word in semibold would move its neighbors, so each keeps room for it. */
function TabWord({ children }: { children: string }) {
  return (
    <span className="grid">
      <span className="col-start-1 row-start-1">{children}</span>
      <span aria-hidden className="invisible col-start-1 row-start-1 font-semibold">
        {children}
      </span>
    </span>
  );
}

/** Every figure is of the save's date. While the map shows another, the panel says so, where that moves nothing. */
function Stamp() {
  const { figuresDate } = usePanelHost();
  return (
    // It stays mounted, so that it is announced.
    <span role="status" className="ml-auto shrink-0 pl-3 text-ink-2">
      {figuresDate && (
        <>
          at <span className="font-game-num tabular-nums">{formatPlateDate(figuresDate)}</span>
        </>
      )}
    </span>
  );
}

const body = "px-4 pt-3 pb-5 [&>*+*]:mt-[22px]";

/**
 * A panel under the inset's path: a subject, what it is and up to three totals,
 * then its sections, or its tabs. The totals are of the whole subject and stay
 * when a drag narrows what is under them.
 */
export function Panel({
  name,
  count,
  emblem,
  scope,
  about,
  totals = [],
  totalsNote,
  tabs,
  tab: givenTab,
  onTab,
  help,
  children,
}: {
  /** Absent where the inset has it in place of a path */
  name?: ReactNode;
  /** How many the panel is of, in a few words beside its name */
  count?: string;
  emblem?: ReactNode;
  /** A part of it can lead to a tab. */
  scope?: ReactNode | ((openTab: (id: string) => void) => ReactNode);
  /** Under its head: the one thing in it that was searched for */
  about?: ReactNode;
  totals?: Total[];
  /** Quiet, after the totals: the date that they are of, where the map shows another */
  totalsNote?: string;
  tabs?: { id: string; label: string; body: ReactNode }[];
  /** The open tab, where the game keeps it because more than a press on a tab opens one */
  tab?: string;
  onTab?: (id: string) => void;
  help?: ReactNode;
  children?: ReactNode;
}) {
  const page = useArrival<HTMLElement>();
  // The first rank names its whole, and the next ones only another.
  const ranked = totals.find(({ rank }) => rank)?.rank;
  const [lastTab, setLastTab] = useTab(tabs?.map(({ id }) => id) ?? []);
  const tab = givenTab ?? lastTab;
  const setTab = onTab ?? setLastTab;
  return (
    <article ref={page} className="@container/panel text-[13px] leading-[18px] text-ink">
      {name && (
        <header className="px-4 pb-2.5">
          <div className="flex items-center gap-3">
            {emblem}
            <div className="min-w-0 flex-1">
              <div className="flex items-center">
                <h1
                  tabIndex={-1}
                  className={cx(
                    "min-w-0 truncate text-[22px] leading-[26px] font-semibold tracking-[-0.01em]",
                    focusRing,
                  )}
                >
                  {name}
                </h1>
                {help && <Help of={typeof name === "string" ? name : "this panel"}>{help}</Help>}
                {count && <span className="ml-2 shrink-0 self-end pb-0.5 text-ink-2">{count}</span>}
                <Stamp />
              </div>
              {scope && (
                <p className="min-h-[18px] text-balance text-ink-2 pointer-coarse:has-[button]:leading-7">
                  {typeof scope === "function" ? scope(setTab) : scope}
                </p>
              )}
            </div>
          </div>
          {about && <p className="mt-2 text-ink-2">{about}</p>}
          {totals.length > 0 && (
            <ul className="mt-1.5 flex flex-wrap gap-x-4 leading-[22px] text-ink-2 @max-[420px]/panel:gap-x-3.5 @max-[420px]/panel:font-game-num">
              {totals.map(({ label, value, form, signed, rank }) => (
                <li key={label}>
                  <b className="mr-px font-game-num text-[16px] font-semibold text-ink tabular-nums">
                    <Value value={value} form={form} signed={signed} />
                  </b>{" "}
                  {label}
                  {rank && (
                    <>
                      , rank{" "}
                      <span className="font-game-num tabular-nums">
                        {figure(rank.rank, "rank")}
                      </span>
                      <span
                        className={
                          rank !== ranked && rank.of === ranked?.of ? "sr-only" : undefined
                        }
                      >
                        {" "}
                        of{" "}
                        <span className="font-game-num tabular-nums">
                          {figure(rank.of, "rank")}
                        </span>
                      </span>
                    </>
                  )}
                </li>
              ))}
              {totalsNote && <li>{totalsNote}</li>}
            </ul>
          )}
        </header>
      )}
      {tabs ? (
        <PanelTabs tabs={tabs} value={tab} onChange={setTab} />
      ) : (
        <div className={cx("border-t border-rule", body)}>{children}</div>
      )}
    </article>
  );
}

function PanelTabs({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: string; label: string; body: ReactNode }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <Tabs.Root value={value} onValueChange={onChange}>
      <Tabs.List className="flex [scrollbar-width:none] gap-[18px] overflow-x-auto overflow-y-hidden border-b border-rule px-4 @max-[420px]/panel:gap-[13px] @max-[420px]/panel:font-game-num">
        {tabs.map(({ id, label }) => (
          <Tabs.Trigger
            key={id}
            value={id}
            // Radix focuses a pressed tab from script. Before any other press of the page the
            // browser takes that for the keyboard, and would show the ring.
            onMouseDown={(event) => {
              if (event.button === 0) event.currentTarget.focus({ focusVisible: false });
            }}
            className={cx(
              // The focus ring keeps off the letters.
              "group -mx-1 h-8 shrink-0 px-1 whitespace-nowrap text-ink-2 hover:text-ink pointer-coarse:h-11",
              "data-[state=active]:font-semibold data-[state=active]:text-ink",
              focusRingInset,
            )}
          >
            <span className="flex h-full items-center group-data-[state=active]:shadow-[inset_0_-2px_var(--ink)]">
              <TabWord>{label}</TabWord>
            </span>
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {tabs.map(({ id, body: content }) => (
        <Tabs.Content key={id} value={id} className={cx(body, focusRingInset)}>
          {content}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}

export interface SectionChoice {
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
}

/** The words that a reader chooses one of, in the line of a title */
export function Choice({ title, options, value, onChange }: SectionChoice & { title: string }) {
  return (
    <RadioGroup.Root
      aria-label={title}
      value={value}
      onValueChange={onChange}
      className="flex flex-wrap gap-x-3.5"
    >
      {options.map((option) => (
        <RadioGroup.Item
          key={option}
          value={option}
          className={cx(
            "group h-8 text-ink-2 hover:text-ink data-[state=checked]:font-semibold data-[state=checked]:text-ink pointer-coarse:h-11",
            focusRing,
          )}
        >
          <span className="block border-b-[1.5px] border-transparent leading-5 group-data-[state=checked]:border-ink">
            <TabWord>{option}</TabWord>
          </span>
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}

/**
 * A part with a heading of its own. A table needs none: its first column's head
 * is its title. A choice changes the measure of the same rows.
 */
export function Section({
  title,
  unit,
  help,
  choice,
  action,
  wide = false,
  children,
}: {
  title?: string;
  /** What the figures are in, at the heading's right */
  unit?: string;
  help?: ReactNode;
  choice?: SectionChoice;
  /** Quiet controls beside the heading, such as CSV export */
  action?: ReactNode;
  /** Several plots side by side use the whole width. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={cx("min-w-0", !wide && "@min-[920px]/panel:max-w-[620px]")}>
      {title && (
        <div className="mb-0.5 flex min-h-6 flex-wrap items-center justify-between gap-x-3 @min-[920px]/inset:min-h-8">
          <h2 className="flex items-center text-[14px] leading-5 font-semibold">
            {title}
            {help && <Help of={title}>{help}</Help>}
          </h2>
          {(unit || choice || action) && (
            <div className="flex flex-wrap items-center gap-x-3">
              {unit && <span className="text-ink-2">{unit}</span>}
              {choice && <Choice title={title} {...choice} />}
              {action}
            </div>
          )}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * Two halves from a panel of 920 px, under each other below it. Each half then
 * measures itself, so it looks like a regular panel. Under 420 px a chart comes
 * after the table that shares its rows, unless it `leads`.
 */
export function Columns({ children }: { children: ReactNode }) {
  return (
    <div
      data-half
      className={cx(
        "grid grid-cols-1 items-start gap-x-8 gap-y-[22px] *:min-w-0 @min-[920px]/inset:*:@container/panel",
        "@min-[920px]/inset:grid-cols-2 @min-[920px]/inset:has-[>[data-wide]]:grid-cols-[minmax(0,1fr)_minmax(420px,44%)]",
        "@min-[920px]/inset:*:only:col-span-2 @min-[920px]/inset:has-[>[data-stack='']]:grid-rows-[auto_1fr]",
        "@min-[920px]/inset:has-[>[data-stack=led]]:grid-rows-[auto_auto_1fr]",
        "@max-[420px]/inset:[&>[data-chart]:not([data-chart=leads])]:order-1",
      )}
    >
      {children}
    </div>
  );
}

/**
 * Any number of parts of about one kind, in two columns where `Columns` has two
 * halves. Each column fills by itself, so that a short part leaves no hole.
 */
export function Stacks({ children }: { children: ReactNode }) {
  return (
    <div
      data-half
      className={cx(
        "grid gap-y-[22px] *:min-w-0",
        "@min-[920px]/inset:block @min-[920px]/inset:columns-2 @min-[920px]/inset:gap-x-8",
        "@min-[920px]/inset:*:@container/panel @min-[920px]/inset:*:mb-[22px] @min-[920px]/inset:*:break-inside-avoid",
      )}
    >
      {children}
    </div>
  );
}

/**
 * A chart, its table and what follows, or any four parts of unlike height. Side by
 * side, `under` fills the room under the chart and `after` that under the table; in one column `after` comes
 * first. Under 420 px both follow the chart, so that it stays next to its table.
 * `lead` is a chart that comes before the table at every width.
 */
export function ChartAndTable({
  lead,
  chart,
  table,
  after,
  under,
}: {
  lead?: ReactNode;
  chart: ReactNode;
  table: ReactNode;
  after?: ReactNode;
  under?: ReactNode;
}) {
  const last = "min-w-0 empty:hidden @max-[420px]/inset:order-2";
  return (
    <Columns>
      {lead || chart}
      <div
        data-stack={lead ? "led" : ""}
        className={cx(
          "contents @min-[920px]/inset:grid @min-[920px]/inset:content-start @min-[920px]/inset:gap-y-[22px]",
          lead
            ? "@min-[920px]/inset:col-start-2 @min-[920px]/inset:row-span-3 @min-[920px]/inset:row-start-1"
            : "@min-[920px]/inset:row-span-2",
        )}
      >
        {table}
        <div className={last}>{after}</div>
      </div>
      {lead && chart}
      <div className={last}>{under}</div>
    </Columns>
  );
}

/** One line in place of a table: what the save does not record, or that there is none */
export function Say({ children }: { children: ReactNode }) {
  return <p className="max-w-[60ch] py-1.5 text-ink-2">{children}</p>;
}

const WAITING = ["46%", "34%", "52%", "40%", "30%"];

/** A table while its rows are read: its title, if it has one, and rows of their height, without a pulse */
export function Waiting({ title, rows = 10 }: { title?: string; rows?: number }) {
  return (
    <section aria-busy className="min-w-0">
      <div className="flex h-8 items-center border-b border-rule text-[14px] font-semibold pointer-coarse:h-11">
        {title}
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          aria-hidden
          className="flex h-8 items-center justify-between border-b border-hair pointer-coarse:h-11"
        >
          <span className="h-2 bg-paper-4" style={{ width: WAITING[i % WAITING.length] }} />
          <span className="h-2 w-9 bg-paper-4" />
        </div>
      ))}
    </section>
  );
}
