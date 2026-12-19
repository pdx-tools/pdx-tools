import { mapLink, useProvinceOnMap } from "../hooks/useProvinceOnMap";

/** A province named in text: pointing at it lights it on the map, and a press goes there. */
export function ProvinceLink({ id, name }: { id: number; name: string }) {
  const onMap = useProvinceOnMap();
  return (
    <button type="button" {...mapLink(onMap, [id])}>
      {name} ({id})
    </button>
  );
}
