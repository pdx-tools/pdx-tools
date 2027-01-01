import { TwoSidedBars } from "@/components/panel/TwoSidedBars";
import type { WarRow } from "@/wasm/wasm_hoi4";
import { useOpen } from "../panel";
import { useHoi4 } from "../store/hoi4Store";
import { CountryFlag } from "./CountryFlag";
import { useColorOf } from "./useColorOf";

/** The men that both sides of each war lost. `lit` is the country that the page is of. */
export function Wars({ wars, lit }: { wars: readonly WarRow[]; lit?: number }) {
  const { countries } = useHoi4((state) => state.summary);
  const colorOf = useColorOf();
  const open = useOpen();
  if (wars.length === 0) return null;
  const sideOf = ({ side, lost, members }: WarRow["sides"][number]) => ({
    name: side.brief,
    color: colorOf(side.color),
    total: lost,
    parts: members.map(({ row, lost }) => ({
      member: {
        row,
        name: countries[row].name,
        emblem: <CountryFlag country={countries[row]} />,
      },
      amount: lost,
    })),
  });
  return (
    <TwoSidedBars
      title="Wars"
      measure="Men lost"
      rows={wars.map(({ row, key, sides: [a, b] }) => ({
        key,
        sides: [sideOf(a), sideOf(b)],
        onOpen: () => open.war(row),
      }))}
      lit={lit}
    />
  );
}
