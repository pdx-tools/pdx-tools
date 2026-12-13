import { Button } from "@/components/Button";
import { useProvinceOnMap } from "../hooks/useProvinceOnMap";

/** A province in a table: focus lights it on the map, and a press goes there. */
export function ProvinceName({ id, name }: { id: number; name: string }) {
  const onMap = useProvinceOnMap();
  return (
    <Button
      variant="ghost"
      shape="none"
      className="rounded-md px-1 text-left hover:bg-gray-200/70 active:bg-gray-300 dark:hover:bg-slate-700/70 dark:active:bg-slate-700"
      onFocus={() => onMap.focus(id)}
      onBlur={() => onMap.focus(null)}
      onClick={() => onMap.go(id)}
    >
      {name} <span className="text-gray-500">({id})</span>
    </Button>
  );
}
