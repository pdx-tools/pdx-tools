import { lazy, Suspense, useState } from "react";
import type { ComponentProps, ComponentType } from "react";
import { Outlet, useMatches, useRouteLoaderData } from "react-router";
import { FullscreenPage } from "@/components/layout";
import { useSaveFileInput } from "@/features/engine/engineStore";
import type Eu5Ui from "@/features/eu5/Eu5Ui";
import type { Eu5SaveInput } from "@/features/eu5/store/types";
import type { handle, loader } from "./_save.eu5.saves.$saveId";

type Eu5UiProps = ComponentProps<typeof Eu5Ui>;

const LazyEu5Ui = lazy(() => import("@/features/eu5/Eu5Ui"));

/**
 * Keeps the EU5 map mounted when a campaign steps between a local save, which opens on the home
 * page, and an upload, which has its own page.
 */
export default function SaveLayout() {
  const upload = useRouteLoaderData<typeof loader>("routes/_save.eu5.saves.$saveId");
  const local = useSaveFileInput();
  const save = upload ? upload.input : local?.kind === "eu5" ? local.data : null;

  return (
    <>
      <Outlet />
      {save && <Eu5Page save={save} />}
    </>
  );
}

function Eu5Page({ save }: { save: Eu5SaveInput }) {
  // The home page loads EU5 only when a save opens. The page of an upload already has it, and
  // `lazy` would still show an empty screen for 300 ms. A step must not change from one component
  // to the other, because React would then unmount the map.
  const loaded = (useMatches().at(-1)?.handle as typeof handle | undefined)?.Eu5Ui;
  const [Page] = useState<ComponentType<Eu5UiProps>>(() => loaded ?? LazyEu5Ui);
  return (
    <FullscreenPage slideIn={Page === LazyEu5Ui}>
      <Suspense fallback={null}>
        <Page save={save} />
      </Suspense>
    </FullscreenPage>
  );
}
