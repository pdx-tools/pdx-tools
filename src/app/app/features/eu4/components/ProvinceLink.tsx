import { useProvinceOnMap } from "../hooks/useProvinceOnMap";

/** A province named in text: pointing at it lights it on the map, and a press goes there. */
export function ProvinceLink({ id, name }: { id: number; name: string }) {
  const onMap = useProvinceOnMap();
  return (
    <button
      type="button"
      className="cursor-pointer underline decoration-dotted underline-offset-2 hover:decoration-solid focus-visible:outline-2 focus-visible:outline-sky-600"
      onMouseEnter={() => onMap.hover(id)}
      onMouseLeave={() => onMap.hover(null)}
      onFocus={() => onMap.focus(id)}
      onBlur={() => onMap.focus(null)}
      onClick={() => onMap.go(id)}
    >
      {name} ({id})
    </button>
  );
}
