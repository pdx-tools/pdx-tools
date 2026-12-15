import { useEffect, useId, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { create } from "zustand";
import { cx } from "class-variance-authority";
import PencilSquareIcon from "@heroicons/react/16/solid/PencilSquareIcon";
import { Button } from "@/components/Button";
import { Popover } from "@/components/Popover";
import type { StatBreakdown } from "@/wasm/wasm_eu4";
import { useEu4Worker } from "../../worker";
import type { Eu4Worker } from "../../worker";
import { AdjustmentRow } from "./AdjustmentRow";
import type { Adjustment } from "./AdjustmentRow";
import { StatLedger, StatTotalText } from "./StatLedger";
import type { StatTotal } from "./StatLedger";

const OPEN_DELAY_MS = 300;
const CLOSE_DELAY_MS = 150;

/** The breakdown that shows. Only one does, and one that is pinned stays until closed. */
const useShown = create<{ id?: string; pinned: boolean }>()(() => ({ pinned: false }));

const close = (id: string) => {
  if (useShown.getState().id === id) {
    useShown.setState({ id: undefined, pinned: false });
  }
};

type StatPopoverProps = StatTotal & {
  stat: string;
  subject: string;
  /** Reads the breakdown of the total. Must be stable, as a new function reads again. */
  load: (worker: Eu4Worker) => Promise<StatBreakdown>;
  /** When given, the user can adjust the stat */
  adjustment?: Adjustment;
  /** The id of what names the value, where a table does not */
  labelId?: string;
};

/** What the user has a stat be instead of its total */
const replacementOf = (adjustment?: Adjustment) =>
  adjustment?.effect === "replace" ? adjustment.value : undefined;

/** A value that shows what it is made of, on hover until the pointer leaves or on click */
export function StatPopover({
  stat,
  subject,
  load,
  adjustment,
  labelId,
  ...total
}: StatPopoverProps) {
  const id = useId();
  const replacement = replacementOf(adjustment);
  const open = useShown((x) => x.id === id);
  const pinned = useShown((x) => x.id === id && x.pinned);
  const [attempt, setAttempt] = useState(0);
  const returnsFocus = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      close(id);
    },
    [id],
  );

  const show = (pinned: boolean) => {
    clearTimeout(timer.current);
    returnsFocus.current = pinned;
    useShown.setState({ id, pinned });
  };

  const hide = () => {
    clearTimeout(timer.current);
    close(id);
  };

  const onApplyToAll = () => {
    returnsFocus.current = false;
    hide();
    adjustment?.onApplyToAll?.();
  };

  const onHover = (e: PointerEvent, delay: number, action: () => void) => {
    if (e.pointerType === "mouse") {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => !useShown.getState().pinned && action(), delay);
    }
  };
  const onPointerLeave = (e: PointerEvent) => onHover(e, CLOSE_DELAY_MS, hide);

  return (
    <Popover open={open} onOpenChange={hide}>
      <Popover.Trigger
        id={`${id}-trigger`}
        aria-labelledby={labelId && `${labelId} ${id}-trigger`}
        onPointerEnter={(e) => onHover(e, OPEN_DELAY_MS, () => show(false))}
        onPointerLeave={onPointerLeave}
        onClick={(e) => {
          // A click on what hover opened pins it instead
          e.preventDefault();
          if (pinned) {
            hide();
          } else {
            show(true);
          }
        }}
        className="relative cursor-pointer rounded-sm px-0.5 whitespace-nowrap tabular-nums underline decoration-gray-600 decoration-dotted decoration-1 underline-offset-4 after:absolute after:-inset-x-2 after:-inset-y-0.5 after:content-[''] hover:decoration-current hover:decoration-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 aria-expanded:bg-sky-100 aria-expanded:decoration-current aria-expanded:decoration-solid dark:decoration-slate-400 dark:focus-visible:outline-sky-400 dark:aria-expanded:bg-sky-900/60 pointer-coarse:after:-inset-x-4 pointer-coarse:after:-inset-y-3"
      >
        {adjustment?.value !== undefined ? (
          <>
            <PencilSquareIcon className="absolute top-1/2 right-full mr-1 h-3.5 w-3.5 -translate-y-1/2 text-sky-700 dark:text-sky-400" />
            <span className="sr-only">Adjusted </span>
          </>
        ) : null}
        <StatTotalText {...(replacement === undefined ? total : { total: replacement })} />
      </Popover.Trigger>
      <Popover.Content
        side="bottom"
        align="end"
        collisionPadding={16}
        onPointerEnter={() => clearTimeout(timer.current)}
        onPointerLeave={onPointerLeave}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => {
          if (!returnsFocus.current) {
            e.preventDefault();
          }
        }}
        aria-labelledby={`${id}-title`}
        // A breakdown that outgrows its skeleton moves above the trigger when
        // less than 40% of the window is left below, instead of scrolling
        className="flex max-h-[max(40dvh,var(--radix-popover-content-available-height))] w-max max-w-[min(26rem,calc(100vw-32px))] min-w-[min(18rem,calc(100vw-32px))] flex-col overflow-hidden rounded-md border border-solid border-gray-400/50 bg-white text-left text-sm text-gray-900 shadow-lg dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:shadow-black/50"
      >
        <Breakdown
          key={attempt}
          titleId={`${id}-title`}
          stat={stat}
          subject={subject}
          load={load}
          adjustment={adjustment?.onApplyToAll ? { ...adjustment, onApplyToAll } : adjustment}
          pinned={pinned}
          onRetry={() => {
            show(true);
            setAttempt(attempt + 1);
          }}
          {...total}
        />
      </Popover.Content>
    </Popover>
  );
}

/** What a stat is made of, to read in a passive tooltip: no adjustment, no pin */
export function StatBreakdownCard(props: Omit<StatPopoverProps, "labelId" | "adjustment">) {
  const titleId = useId();
  return <Breakdown titleId={titleId} pinned={false} onRetry={() => {}} {...props} />;
}

function Breakdown({
  titleId,
  stat,
  subject,
  load,
  adjustment,
  pinned,
  onRetry,
  ...loading
}: Omit<StatPopoverProps, "labelId"> & { titleId: string; pinned: boolean; onRetry: () => void }) {
  const { data, error } = useEu4Worker(load);
  const { total, range, digits, percent } = (!error && data) || loading;
  const replacement = replacementOf(adjustment);
  const ref = useRef<HTMLDivElement>(null);

  // Stays editable while it animates closed
  const [editable, setEditable] = useState(pinned);
  if (pinned && !editable) {
    setEditable(true);
  }

  const row =
    adjustment && (editable || replacement !== undefined) ? (
      <AdjustmentRow {...adjustment} editable={editable} />
    ) : undefined;

  // Pinning moves focus in, to where arrow keys scroll
  useEffect(() => {
    if (pinned) {
      ref.current?.focus({ preventScroll: true });
    }
  }, [pinned]);

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-baseline justify-between gap-x-6 border-b border-solid border-gray-200 px-3 py-2 dark:border-slate-700">
        <h2 id={titleId} className="flex-1 text-sm font-semibold text-gray-900 dark:text-slate-100">
          {stat} <span className="font-normal text-gray-500 dark:text-slate-400">· {subject}</span>
        </h2>
        <span className="ml-auto text-base font-semibold whitespace-nowrap text-gray-900 tabular-nums dark:text-slate-100">
          {replacement === undefined ? (
            <StatTotalText total={total} range={range} digits={digits} percent={percent} />
          ) : (
            <>
              <s className="mr-2 font-normal text-gray-500 dark:text-slate-400">
                <span className="sr-only">Calculated </span>
                <StatTotalText total={total} range={range} digits={digits} percent={percent} />
              </s>
              <span className="sr-only">Adjusted </span>
              <StatTotalText total={replacement} />
            </>
          )}
        </span>
      </div>
      <div
        ref={ref}
        tabIndex={-1}
        className="[scrollbar-width:thin] [scrollbar-color:var(--color-gray-400)_transparent] overflow-y-auto px-3 pt-1 pb-2 outline-none dark:[scrollbar-color:var(--color-slate-500)_transparent]"
      >
        {error ? (
          <LoadError error={error} onRetry={onRetry} />
        ) : data ? (
          <StatLedger
            breakdown={data}
            adjustment={adjustment?.effect === "add" ? row : undefined}
            replacement={adjustment?.effect === "replace" ? row : undefined}
          />
        ) : (
          <Skeleton />
        )}
      </div>
    </>
  );
}

function LoadError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="py-2" role="alert">
      <p className="text-rose-700 dark:text-rose-400">The breakdown failed to load.</p>
      <p className="mt-0.5 text-xs text-gray-500 dark:text-slate-400">{error}</p>
      <Button shape="none" className="mt-2 rounded-md px-3 py-1" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse motion-reduce:animate-none" aria-busy="true">
      <span className="sr-only">Loading breakdown</span>
      {["w-28", "w-52", "w-44", "w-36", "w-48"].map((width) => (
        <div key={width} className="flex items-center justify-between gap-6 py-1.5">
          <div className={cx("h-3 rounded bg-gray-200 dark:bg-slate-700", width)} />
          <div className="h-3 w-9 rounded bg-gray-200 dark:bg-slate-700" />
        </div>
      ))}
    </div>
  );
}
