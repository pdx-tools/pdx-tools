import { lazy, Suspense, useMemo, useState } from "react";
import type { ComponentProps, ComponentType } from "react";
import { Outlet, useMatches, useRouteLoaderData } from "react-router";
import { FullscreenPage } from "@/components/layout";
import { useSaveFileInput } from "@/features/engine/engineStore";
import type Eu5Ui from "@/features/eu5/Eu5Ui";
import type { Eu5SaveInput } from "@/features/eu5/store/types";
import type { handle, loader } from "./_save.eu5.saves.$saveId";

type Eu5UiProps = ComponentProps<typeof Eu5Ui>;

const LazyEu5Ui = lazy(() => import("@/features/eu5/Eu5Ui"));

const DynamicEu5: ComponentType<Eu5UiProps> = (props) => (
  <Suspense fallback={null}>
    <LazyEu5Ui {...props} />
  </Suspense>
);

/**
 * The parent of the home page, which opens local saves, and the page of an upload. It renders the
 * EU5 page itself, so a step from one to the other does not unmount the map.
 */
export default function SaveLayout() {
  const route = useRouteLoaderData<typeof loader>("routes/_save.eu5.saves.$saveId");
  const local = useSaveFileInput();
  const upload = route?.save;
  // Keep the same object until the route has another upload. When a step ends, the session shows the
  // next save before the route changes to it. A new object for the old save would then make
  // `useGameSession` start a session with the old save.
  const uploadInput = useMemo(
    (): Eu5SaveInput | null =>
      upload
        ? {
            kind: "server",
            saveId: upload.id,
            name: upload.filename,
            uploaderId: upload.user_id,
          }
        : null,
    [upload],
  );
  const save = route ? uploadInput : local?.kind === "eu5" ? local.data : null;

  return (
    <>
      <Outlet />
      {save && <Eu5Page save={save} />}
    </>
  );
}

function Eu5Page({ save }: { save: Eu5SaveInput }) {
  // The route of an upload imports the EU5 page, and the home page loads it lazily. To React these
  // are two components, and a change from one to the other would unmount the map. So keep the first.
  const loaded = (useMatches().at(-1)?.handle as typeof handle | undefined)?.Eu5Ui;
  const [Page] = useState<ComponentType<Eu5UiProps>>(() => loaded ?? DynamicEu5);
  return (
    <FullscreenPage slideIn={Page === DynamicEu5}>
      <Page save={save} />
    </FullscreenPage>
  );
}
