import { lazy, Suspense, useState } from "react";
import { Outlet, useRouteLoaderData } from "react-router";
import { FullscreenPage } from "@/components/layout";
import { useSaveFileInput } from "@/features/engine/engineStore";
import type { Eu5SaveInput } from "@/features/eu5/store/types";
import type { loader } from "./_save.eu5.saves.$saveId";

const Eu5Ui = lazy(() => import("@/features/eu5/Eu5Ui"));

/**
 * The parent of the home page, which opens local saves, and the page of an upload. It renders the
 * EU5 page itself, so a step from one to the other does not unmount the map.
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
  // Only a local save slides in over the home page. A later step must not start that again.
  const [slideIn] = useState(save.kind !== "server");
  return (
    <FullscreenPage slideIn={slideIn}>
      <Suspense fallback={null}>
        <Eu5Ui save={save} />
      </Suspense>
    </FullscreenPage>
  );
}
