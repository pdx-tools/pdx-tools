import { useKept } from "./nav";
import { Section } from "./Panel";
import { ShowAll } from "./ShowAll";

const FIRST = 5;

export function Mods({ mods }: { mods: readonly string[] }) {
  const [isOpen, setOpen] = useKept("Mods: open", false);
  if (mods.length === 0) return null;
  return (
    <Section title="Mods">
      <ul>
        {(isOpen ? mods : mods.slice(0, FIRST)).map((mod) => (
          <li key={mod} className="border-t border-hair py-1 leading-5">
            {mod}
          </li>
        ))}
      </ul>
      {mods.length > FIRST && (
        <ShowAll open={isOpen} onClick={() => setOpen(!isOpen)}>
          {isOpen ? `Show ${FIRST}` : `Show all ${mods.length}`}
        </ShowAll>
      )}
    </Section>
  );
}
