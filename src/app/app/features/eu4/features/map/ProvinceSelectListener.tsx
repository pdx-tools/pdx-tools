import { useCallback, useEffect, useRef, useState } from "react";
import { ProvinceDetailsDescriptions } from "./ProvinceDetailsDescriptions";
import { SideBarContainerProvider } from "../../components/SideBarContainer";
import { useEu4Map } from "../../store";
import type { CanvasPoint } from "@/features/map/map-module";
import type { ProvinceDetails } from "../../types/models";
import { getEu4Worker } from "../../worker";
import { selectProvince } from "../../hooks/useProvinceOnMap";
import { Sheet } from "@/components/Sheet";
import { captureException } from "@/lib/captureException";

export const ProvinceSelectListener = () => {
  const [drawerVisible, setDrawerVisible] = useState(false);
  const map = useEu4Map();
  const [data, setData] = useState<ProvinceDetails | undefined>();
  const pressedAt = useRef<CanvasPoint | null>(null);
  const close = useCallback(() => {
    selectProvince(map, null);
    setDrawerVisible(false);
  }, [map]);
  useEffect(() => {
    return map.listen("press", async (provinceId, at) => {
      pressedAt.current = at;
      const details =
        provinceId === null ? null : await getEu4Worker().eu4GetProvinceDeteails(provinceId);
      if (details) {
        selectProvince(map, details.id);
        setDrawerVisible(true);
        setData(details);
      } else {
        close();
      }
    });
  }, [map, close]);

  const visible = drawerVisible && !!data;
  return (
    <Sheet modal={false} open={visible} onOpenChange={(open) => !open && close()}>
      <Sheet.Content
        side="right"
        className="flex w-[480px] max-w-full flex-col bg-white dark:bg-slate-900"
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => {
          // The keys go on moving the map.
          e.preventDefault();
          // The sheet can cover the province that was pressed to open it.
          const sheet = e.currentTarget as HTMLElement;
          if (pressedAt.current) {
            map.revealPress(pressedAt.current, sheet.offsetWidth).catch(captureException);
          }
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          // The close button had the focus, and is gone.
          if (document.activeElement === document.body) map.focus();
        }}
      >
        <SideBarContainerProvider>
          {data ? (
            <>
              <Sheet.Header className="z-10 items-center p-4 shadow-md">
                <Sheet.Close />
                <Sheet.Title>
                  {data.id}: {data.name}
                </Sheet.Title>
              </Sheet.Header>
              <Sheet.Body className="px-4 py-6">
                <ProvinceDetailsDescriptions province={data} />
              </Sheet.Body>
            </>
          ) : null}
        </SideBarContainerProvider>
      </Sheet.Content>
    </Sheet>
  );
};
