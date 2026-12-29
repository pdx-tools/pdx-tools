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

/** The parent of each address of an EU5 save, so that the page stays when a step changes it. */
export default function SaveLayout() {
  const route = useRouteLoaderData<typeof loader>("routes/_save.eu5.saves.$saveId");
  const local = useSaveFileInput();
  const upload = route?.save;
  // A step shows its save before the address has it. Until then the page must keep its input, as a
  // new one is another save to open.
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
  // The route of an upload has the page's code, which the home page loads for a save and slides in.
  // React takes the two for different components, so keep the one that the page opened with.
  const loaded = (useMatches().at(-1)?.handle as typeof handle | undefined)?.Eu5Ui;
  const [Page] = useState<ComponentType<Eu5UiProps>>(() => loaded ?? DynamicEu5);
  return (
    <FullscreenPage slideIn={Page === DynamicEu5}>
      <Page save={save} />
    </FullscreenPage>
  );
}
