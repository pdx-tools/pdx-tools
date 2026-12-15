import { Fragment, memo, useCallback, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import type { CountryDetails } from "../../types/models";
import { useEu4Worker } from "../../worker";
import type {
  CountryHistoryEvent,
  CountryHistoryYear,
  LeaderKind,
  LocalizedTag,
  ProvinceConquer,
} from "@/wasm/wasm_eu4";
import { Alert } from "@/components/Alert";
import { Card } from "@/components/Card";
import { Flag, PersonalityAvatar } from "../../components/avatars";
import {
  AdminManaFocusedIcon,
  AdminManaIcon,
  AdmiralIcon,
  CapitalIcon,
  ConquistadorIcon,
  CultureIcon,
  DecisionIcon,
  DiplomaticManaFocusedIcon,
  DiplomaticManaIcon,
  ExplorerIcon,
  GeneralIcon,
  HeirIcon,
  MilitaryManaFocusedIcon,
  MilitaryManaIcon,
  ModifierIcon,
  PeaceIcon,
  PolicyIcon,
  QueenIcon,
  ReligionIcon,
  RulerIcon,
  WarIcon,
} from "../../components/icons";
import { AdvisorImage } from "../../components/AdvisorImage";
import { LeaderStats } from "../../components/LeaderStats";
import { expandLosses } from "../../utils/losses";
import { formatInt, sentenceCasing } from "@/lib/format";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCountryWar, useEu4Actions, useEu4Meta, useSelectedDate } from "../../store";
import MapIcon from "@heroicons/react/24/outline/MapIcon";
import EyeSlashIcon from "@heroicons/react/24/outline/EyeSlashIcon";
import FunnelIcon from "@heroicons/react/16/solid/FunnelIcon";
import { IconButton } from "@/components/IconButton";
import { cx } from "class-variance-authority";
import { Button } from "@/components/Button";
import { create } from "zustand";
import { RulerName } from "./RulerName";
import { ProvinceLink } from "../../components/ProvinceLink";
import { Tooltip } from "@/components/Tooltip";
import ChevronRightIcon from "@heroicons/react/24/outline/ChevronRightIcon";
import { mapLink, useProvinceOnMap } from "../../hooks/useProvinceOnMap";

const CountryHistoryCard = ({
  country,
  evt,
}: {
  country: LocalizedTag;
  evt: CountryHistoryEvent;
}) => {
  switch (evt.event.kind) {
    case "annexed":
      return <Card className="flex items-center gap-4 p-4">Annexed</Card>;
    case "appeared":
      return <Card className="flex items-center gap-4 p-4">Appeared</Card>;
    case "initial":
      return (
        <Card className="flex items-center gap-4 p-4">
          <Flag tag={evt.event.tag} name={evt.event.name}>
            <Flag.Image size="small" />
            <p>
              Started as {evt.event.name} ({evt.event.tag})
            </p>
          </Flag>
        </Card>
      );
    case "tagSwitch":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">{evt.date}</div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <Flag tag={evt.event.tag} name={evt.event.name}>
              <Flag.Image size="small" />
              <p>
                Started as {evt.event.name} ({evt.event.tag})
              </p>
            </Flag>
          </div>
        </Card>
      );
    case "capital":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">{evt.date}</div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <CapitalIcon />
            <p>
              Changed capital to <ProvinceLink id={evt.event.id} name={evt.event.name} />
            </p>
          </div>
        </Card>
      );
    case "addAcceptedCulture":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">{evt.date}</div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <CultureIcon />

            <p>Accepted culture: {evt.event.name}</p>
          </div>
        </Card>
      );
    case "primaryCulture":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">{evt.date}</div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <CultureIcon />

            <p>Primary culture: {evt.event.name}</p>
          </div>
        </Card>
      );
    case "removeAcceptedCulture":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">{evt.date}</div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <CultureIcon />
            <p>Removed accepted culture: {evt.event.name}</p>
          </div>
        </Card>
      );
    case "changeStateReligion":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">{evt.date}</div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <ReligionIcon />
            <p>State religion changed to {evt.event.name}</p>
          </div>
        </Card>
      );
    case "flag":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">{evt.date}</div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <ModifierIcon />
            <p>{evt.event.name}</p>
          </div>
        </Card>
      );
    case "decision":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">
              {evt.date}: enacted decision
            </div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <div className="self-start">
              <DecisionIcon />
            </div>
            <div>
              {evt.event.decisions.map((x, i) => (
                <div key={i} className="flex gap-2">
                  <p>
                    {sentenceCasing(x.decision.replaceAll("_", " "))}{" "}
                    {x.count > 1 && `(${formatInt(x.count)}x)`}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </Card>
      );
    case "greatAdvisor":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">{evt.date}</div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <AdvisorImage id={evt.event.occupation.id} size={32} alt="" />
            <p>{evt.event.occupation.name} great advisor event</p>
          </div>
        </Card>
      );
    case "leader":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">{evt.date}</div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <div className="self-start">
              <LeaderKindIcon kind={evt.event.leaders[0].kind} />
            </div>
            <div>
              {evt.event.leaders.map((x, i) => (
                <div key={i} className="flex gap-2">
                  <LeaderStats {...x} />
                  <div>
                    <div>{x.name}</div>
                    <div className="text-xs font-semibold text-gray-400/75">
                      {x.personality?.name.replace("_personality", "").replaceAll("_", " ")}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>
      );
    case "monarch":
      return (
        <Card className="pb-4">
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">
              {evt.date}:{" "}
              {(() => {
                switch (evt.event.type) {
                  case "monarch":
                    return "a new ruler has ascended the throne!";
                  case "heir":
                    return "a new heir has appeared!";
                  case "queen":
                    return "we have a new queen!";
                  case "consort":
                    return "a consort has appeared!";
                }
              })()}
            </div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-start gap-4 px-4">
            {(() => {
              switch (evt.event.type) {
                case "monarch":
                  return <RulerIcon />;
                case "heir":
                  return <HeirIcon />;
                case "queen":
                case "consort":
                  return <QueenIcon />;
              }
            })()}

            <div>
              <div className="flex min-w-48 flex-col gap-1">
                <div>
                  <RulerName
                    name={evt.event.name}
                    dynasty={evt.event.dynasty}
                    regency={evt.event.regency}
                  />
                </div>
                <div className="flex gap-2">
                  <div className="flex gap-1">
                    <AdminManaIcon /> <span>{evt.event.adm}</span>
                  </div>
                  <div className="flex gap-1">
                    <DiplomaticManaIcon /> <span>{evt.event.dip}</span>
                  </div>
                  <div className="flex gap-1">
                    <MilitaryManaIcon /> <span>{evt.event.mil}</span>
                  </div>
                </div>
                <div className="flex">
                  {evt.event.personalities.map((personality) => (
                    <PersonalityAvatar key={personality.id} {...personality} size={42} />
                  ))}
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-1 pl-4">
              <div>Age: {evt.event.age}</div>
              <div>Culture: {evt.event.culture?.name}</div>
              <div>Religion: {evt.event.religion?.name}</div>
            </div>
          </div>
          {evt.event.leader ? (
            <div className="flex gap-4 pl-4">
              <div className="self-start">
                <LeaderKindIcon kind={evt.event.leader.kind} />
              </div>
              <div className="flex flex-col">
                <LeaderStats {...evt.event.leader} />
                <div className="text-xs font-semibold text-gray-400/75">
                  {evt.event.leader.personality?.name
                    .replace("_personality", "")
                    .replaceAll("_", " ")}
                </div>
                {evt.event.leader.activation ? (
                  <div className="text-xs font-semibold text-gray-400/75">
                    Commandant since {evt.event.leader.activation}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </Card>
      );
    case "warStart": {
      const event = evt.event;
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">
              {evt.date}: <WarStartHeader date={evt.date} event={event} />{" "}
              {event.is_active ? "(ongoing)" : ""}
            </div>
            <HistoryIcons evt={evt} />
          </div>
          <WarRow war={event.war} icon={<WarIcon />} />
          <div className="flex flex-wrap gap-8 pt-1 pr-4 pb-4 pl-16">
            <div className="flex flex-col gap-1">
              <div className="text-sm font-semibold">Attackers</div>
              <FlagList flags={event.attackers} country={country} />
            </div>
            <div className="flex flex-col gap-1">
              <div className="text-sm font-semibold">Defenders</div>
              <FlagList flags={event.defenders} country={country} />
            </div>
          </div>
        </Card>
      );
    }
    case "warEnd": {
      const event = evt.event;
      const separate = !event.war_end || evt.date < event.war_end;
      const verdict = separate
        ? "Separate peace"
        : event.outcome === "WhitePeace"
          ? "White peace"
          : event.outcome
            ? (event.outcome === "AttackerWon") === event.is_attacking
              ? "Won"
              : "Lost"
            : null;
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">
              {evt.date}: {separate ? "separate peace" : "peace"}
            </div>
            <HistoryIcons evt={evt} />
          </div>
          <WarRow war={event.war} icon={<PeaceIcon />} verdict={verdict} />
          <p className="pt-1 pr-4 pb-4 pl-16 text-sm">
            <WarFigures event={event} />
          </p>
        </Card>
      );
    }
    case "enactedPolicy":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">
              {evt.date}: enacted policy
            </div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <PolicyIcon />
            <p>{sentenceCasing(evt.event.name.replaceAll("_", " "))}</p>
          </div>
        </Card>
      );
    case "focus":
      return (
        <Card>
          <div className="flex px-2 pt-0.5">
            <div className="grow text-xs font-semibold text-gray-400/75">
              {evt.date}: changed national focus
            </div>
            <HistoryIcons evt={evt} />
          </div>
          <div className="flex items-center gap-4 px-4 pb-4">
            <NationalFocusIcon focus={evt.event.focus} />
            <p>{evt.event.focus == "none" ? "Removed focus" : evt.event.focus}</p>
          </div>
        </Card>
      );
  }
};

/** The war's row on a card, which opens the war's report over the drawer */
function WarRow({ war, icon, verdict }: { war: string; icon: ReactNode; verdict?: string | null }) {
  const open = useCountryWar() === war;
  const { setCountryWar } = useEu4Actions();
  return (
    <button
      type="button"
      aria-current={open || undefined}
      onClick={() => setCountryWar(war)}
      className={cx(
        "mx-2 flex w-[calc(100%-1rem)] items-center gap-4 rounded-md px-2 py-2 text-left hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-sky-600 dark:hover:bg-slate-700/50",
        open && "bg-gray-100 dark:bg-slate-700/50",
      )}
    >
      <span className="flex self-start">{icon}</span>
      <span className="grow">
        {verdict && (
          <>
            <span className="font-semibold">{verdict}</span> ·{" "}
          </>
        )}
        {war}
      </span>
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-gray-500 dark:text-slate-400" />
    </button>
  );
}

/** A side's leader, then its other members by participation, as flags that open their countries */
function FlagList({ flags, country }: { flags: LocalizedTag[]; country: LocalizedTag }) {
  const [leader, ...rest] = flags;
  const shown = rest.slice(0, rest.length > 7 ? 6 : 7);
  const flag = (x: LocalizedTag, size: "small" | "xs") => (
    <Flag key={x.tag} name={x.name} tag={x.tag}>
      {/* The drawer's own country is already open */}
      {x.tag === country.tag ? (
        <Flag.Tooltip showName>
          <Flag.Image size={size} />
        </Flag.Tooltip>
      ) : (
        <Flag.Tooltip asChild showName>
          <Flag.DrawerTrigger>
            <Flag.Image size={size} />
          </Flag.DrawerTrigger>
        </Flag.Tooltip>
      )}
    </Flag>
  );

  return (
    <div className="flex items-start gap-2">
      {flag(leader, "small")}
      <div className="flex flex-wrap items-center">
        {shown.map((x) => flag(x, "xs"))}
        {rest.length > shown.length && (
          <span className="ml-1 text-sm text-gray-500 dark:text-slate-400">
            +{formatInt(rest.length - shown.length)}
          </span>
        )}
      </div>
    </div>
  );
}

/** Provinces as a count that lights them on the map and lists them on hover */
function ProvinceCount({ provinces }: { provinces: ProvinceConquer[] }) {
  const onMap = useProvinceOnMap();
  const ids = provinces.map((x) => x.province_id);
  return (
    <Tooltip>
      <Tooltip.Trigger {...mapLink(onMap, ids)}>
        {formatInt(provinces.length)} {provinces.length === 1 ? "province" : "provinces"}
      </Tooltip.Trigger>
      <Tooltip.Content>
        <ul>
          {provinces.map((x) => (
            <li key={x.province_id}>{x.name}</li>
          ))}
        </ul>
      </Tooltip.Content>
    </Tooltip>
  );
}

/** The country's own part in the war, in the war report's order */
function WarFigures({ event }: { event: CountryHistoryEvent["event"] & { kind: "warEnd" } }) {
  const losses = expandLosses(event.our_losses);
  const lost = [
    losses.landTotalBattle > 0 && `${formatInt(losses.landTotalBattle)} in battle`,
    losses.landTotalAttrition > 0 && `${formatInt(losses.landTotalAttrition)} to attrition`,
    losses.navyTotal > 0 &&
      `${formatInt(losses.navyTotal)} ${losses.navyTotal === 1 ? "ship" : "ships"}`,
  ].filter((x) => x !== false);
  const parts = [
    <>Participation {formatInt(event.our_participation_percent * 100)}%</>,
    lost.length > 0 && <>Lost {listFormat.format(lost)}</>,
    event.province_gains.length > 0 && (
      <>
        Gained <ProvinceCount provinces={event.province_gains} />
      </>
    ),
    event.province_losses.length > 0 && (
      <>
        Ceded <ProvinceCount provinces={event.province_losses} />
      </>
    ),
  ].filter((x) => x !== false);
  return parts.map((x, i) => (
    <Fragment key={i}>
      {i > 0 && " · "}
      {x}
    </Fragment>
  ));
}

const listFormat = new Intl.ListFormat(undefined, { style: "long", type: "conjunction" });

const HistoryIcons = ({ evt }: { evt: CountryHistoryEvent }) => {
  return (
    <div className="flex gap-2">
      <HistoryMapIcon evt={evt} />
      <HistoryFilterIcon evt={evt} />
    </div>
  );
};

function eventToFilter(evt: CountryHistoryEvent) {
  switch (evt.event.kind) {
    case "annexed":
    case "appeared":
    case "initial":
    case "flag":
    case "decision":
      return evt.event.kind;
    case "tagSwitch":
      return "tag switch";
    case "capital":
      return "change capital";
    case "addAcceptedCulture":
      return "add accepted culture";
    case "removeAcceptedCulture":
      return "remove accepted culture";
    case "primaryCulture":
      return "change primary culture";
    case "changeStateReligion":
      return "change state religion";
    case "greatAdvisor":
      return "great advisor";
    case "leader": {
      switch (evt.event.leaders[0].kind) {
        case "Admiral":
          return "admirals";
        case "General":
          return "generals";
        case "Explorer":
          return "explorers";
        case "Conquistador":
          return "conquistadors";
        default:
          return "Leader";
      }
    }
    case "monarch": {
      switch (evt.event.type) {
        case "heir":
        case "queen":
        case "consort":
          return evt.event.type;
        default:
          return "ruler";
      }
    }
    case "warStart":
      return "start of war";
    case "warEnd":
      return "peace";
    case "enactedPolicy":
      return "enacted policy";
    case "focus":
      return "change national focus";
  }
}

const HistoryFilterIcon = ({ evt }: { evt: CountryHistoryEvent }) => {
  const actions = useFilterActions();
  const filterName = eventToFilter(evt);
  return (
    <IconButton
      side="left"
      className="group pt-1"
      variant="ghost"
      shape="none"
      tooltip={`Hide similar events (${filterName})`}
      onClick={() => {
        actions.addFilter(filterName);
      }}
      icon={<EyeSlashIcon className="h-6 w-6 opacity-50 transition-opacity hover:opacity-100" />}
    />
  );
};

const HistoryMapIcon = ({ evt }: { evt: CountryHistoryEvent }) => {
  const actions = useEu4Actions();
  const date = useSelectedDate();
  const meta = useEu4Meta();

  return (
    <IconButton
      side="left"
      className="group pt-1"
      variant="ghost"
      shape="none"
      onClick={() =>
        date.text != evt.date
          ? actions.setSelectedDateText(evt.date)
          : actions.setSelectedDateText(meta.date)
      }
      tooltip={date.text != evt.date ? `Set map date to ${evt.date}` : `Reset date to ${meta.date}`}
      icon={
        <MapIcon
          className={cx(
            "h-6 w-6 transition-opacity hover:opacity-100",
            date.text != evt.date && "opacity-50",
          )}
        />
      }
    />
  );
};

const NationalFocusIcon = ({ focus }: { focus: string }) => {
  switch (focus) {
    case "ADM":
      return <AdminManaFocusedIcon />;
    case "DIP":
      return <DiplomaticManaFocusedIcon />;
    case "MIL":
      return <MilitaryManaFocusedIcon />;
    case "none":
      return <AdminManaIcon />;
    default:
      return null;
  }
};

const WarStartHeader = ({ date, event }: CountryHistoryEvent & { event: { kind: "warStart" } }) => {
  if (event.is_war_leader) {
    return event.is_attacking ? "declared war" : "led defense of";
  }

  let result = "joined";
  if (event.war_start != date) {
    result += ` after the war started in ${event.war_start}`;
  }

  return result;
};

const LeaderKindIcon = ({ kind }: { kind: LeaderKind }) => {
  switch (kind) {
    case "Admiral":
      return <AdmiralIcon />;
    case "Conquistador":
      return <ConquistadorIcon />;
    case "Explorer":
      return <ExplorerIcon />;
    case "General":
      return <GeneralIcon />;
  }
};

const FilterOverlay = () => {
  const showFilter = useShowFilter();
  const actions = useFilterActions();

  if (!showFilter) {
    return null;
  }

  return (
    <div className="sticky top-0 left-0 z-10 flex animate-enter justify-end [--tw-enter-translate-x:100%] motion-reduce:!animate-none">
      <div className="shadow-md">
        <Button
          shape="none"
          variant="ghost"
          className="flex gap-2 rounded-bl bg-teal-900 px-4 py-2 text-white hover:bg-teal-800"
          onClick={() => actions.clearFilters()}
        >
          <FunnelIcon className="h-4 w-4" /> <span>Clear filter</span>
        </Button>
      </div>
    </div>
  );
};

const CountryHistoryVirtualList = ({
  details,
  data,
}: {
  details: CountryDetails;
  data: CountryHistoryYear[];
}) => {
  const parentRef = useRef<HTMLDivElement>(null);

  // need to use a virtualizer here as we have so many tooltips
  // TanStack Virtual manages mutable measurement state for this list.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: data.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (i) => data[i].events.length * 128 + 24,
    paddingStart: 24,
  });
  const items = virtualizer.getVirtualItems();

  return (
    <div className="absolute top-0 right-0 bottom-0 left-4">
      <div ref={parentRef} className="h-full w-full overflow-y-auto" style={{ contain: "strict" }}>
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          <FilterOverlay />
          <div
            className="absolute top-0 left-0 w-full"
            style={{ transform: `translateY(${items[0]?.start ?? 0}px)` }}
          >
            {items.map((virtualRow) => (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                ref={virtualizer.measureElement}
                className="flex gap-8 px-2 py-4"
              >
                <div>{data[virtualRow.index].year}</div>
                <div className="flex grow flex-col gap-3">
                  {data[virtualRow.index].events.map((evt, i) => (
                    <CountryHistoryCard country={details} key={i} evt={evt} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

const CountryHistoryList = memo(function CountryHistoryList({
  details,
  data,
}: {
  details: CountryDetails;
  data: CountryHistoryYear[];
}) {
  const result = useFilteredHistory(data);
  return <CountryHistoryVirtualList details={details} data={result} />;
});

export const CountryHistory = ({ details }: { details: CountryDetails }) => {
  const { data, error } = useEu4Worker(
    useCallback(async (worker) => worker.eu4GetCountryHistory(details.tag), [details.tag]),
  );

  if (error) {
    return <Alert.Error msg={error} />;
  }

  if (data === undefined) {
    return null;
  }

  return <CountryHistoryList details={details} data={data.data} />;
};

type HistoryFilter = ReturnType<typeof eventToFilter>;

type HistoryFilterState = {
  filters: HistoryFilter[];
  actions: {
    addFilter: (arg: HistoryFilter) => void;
    clearFilters: () => void;
  };
};

const useFilterStore = create<HistoryFilterState>()((set, get) => ({
  filters: [],
  actions: {
    addFilter: (arg) => set({ filters: [...get().filters, arg] }),
    clearFilters: () => set({ filters: [] }),
  },
}));

const useFilterActions = () => useFilterStore((x) => x.actions);
const useShowFilter = () => useFilterStore((x) => x.filters.length) > 0;
const useFilteredHistory = (data: CountryHistoryYear[]) => {
  const rawFilters = useFilterStore((x) => x.filters);
  const filters = useMemo(() => new Set(rawFilters), [rawFilters]);
  return useMemo(
    () =>
      data.map((year) => ({
        ...year,
        events: year.events.filter((event) => !filters.has(eventToFilter(event))),
      })),
    [data, filters],
  );
};
