import { useMemo } from "react";
import { cx } from "class-variance-authority";
import { NameLink, Swatch } from "@/components/panel/names";
import type { CountryRow } from "@/wasm/wasm_hoi4";
import { flagAtlas } from "../flagUrls";
import { useOpen } from "../panel";
import { useHoi4 } from "../store/hoi4Store";
import { playersOf } from "./pages";
import { useColorOf } from "./useColorOf";

/** Its flags are 82 by 52 px. */
const HEIGHT = 52 / 82;

/** The flag of a country, or its color where the page has no flag for it */
export function CountryFlag({
  country: { flag, color },
  size = 16,
  className,
}: {
  country: CountryRow;
  /** The width in px */
  size?: number;
  className?: string;
}) {
  const version = useHoi4((state) => state.engine.info.bundleVersion);
  const colorOf = useColorOf();
  const url = flag && version && flagAtlas(version, flag.atlas);
  if (!url) return <Swatch color={colorOf(color)} className={cx("size-3", className)} />;
  const height = Math.round(size * HEIGHT);
  return (
    <span
      aria-hidden
      className={cx("block shrink-0 outline -outline-offset-1 outline-game-rim", className)}
      style={{
        width: size,
        height,
        backgroundImage: `url(${url})`,
        backgroundSize: `${flag.columns * size}px auto`,
        backgroundPosition: `${-flag.column * size}px ${-flag.row * size * HEIGHT}px`,
      }}
    />
  );
}

/** The flag and the name of the country in this row, which open its page, and who plays it */
export function CountryName({ row, hasPlayers = true }: { row: number; hasPlayers?: boolean }) {
  const summary = useHoi4((state) => state.summary);
  const country = summary.countries[row];
  const players = hasPlayers ? playersOf(summary, row) : [];
  const open = useOpen();
  const land = useMemo(() => ({ kind: "country", row }) as const, [row]);
  return (
    <>
      <CountryFlag country={country} size={24} />
      <NameLink land={land} onOpen={() => open.country(row)}>
        {country.name}
      </NameLink>
      {players.length > 0 && (
        <span className="truncate pl-1 text-[12px] text-ink-2">{players.join(", ")}</span>
      )}
    </>
  );
}
