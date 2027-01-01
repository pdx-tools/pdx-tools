import { lazy, Suspense, useMemo } from "react";
import type { ComponentProps, ComponentType } from "react";
import { FullscreenPage, WebPage } from "@/components/layout";
import { PageDropOverlay } from "./components/PageDropOverlay";
import { useSaveFileInput } from "./engineStore";
import type { SaveGameInput } from "./engineStore";
import type Eu4Ui from "@/features/eu4/Eu4Ui";
import type Ck3Ui from "@/features/ck3/Ck3Ui";
import type Hoi4Ui from "@/features/hoi4/Hoi4Ui";
import type ImperatorUi from "@/features/imperator/ImperatorUi";
import type Vic3Ui from "@/features/vic3/Vic3Ui";
import { timeAsync } from "@/lib/timeit";
import { useStagedImport } from "@/features/import/useStagedImport";

function timeModule<T>(fn: () => Promise<T>, module: string): () => Promise<T> {
  return () => {
    if (typeof window === "undefined") {
      return fn();
    }

    return timeAsync(`load ${module} module`, fn);
  };
}

const DynamicEu4: ComponentType<ComponentProps<typeof Eu4Ui>> = lazy(
  timeModule(() => import("@/features/eu4/Eu4Ui"), "eu4"),
);

const DynamicCk3: ComponentType<ComponentProps<typeof Ck3Ui>> = lazy(
  timeModule(() => import("@/features/ck3/Ck3Ui"), "ck3"),
);

const DynamicHoi4: ComponentType<ComponentProps<typeof Hoi4Ui>> = lazy(
  timeModule(() => import("@/features/hoi4/Hoi4Ui"), "hoi4"),
);

const DynamicImperator: ComponentType<ComponentProps<typeof ImperatorUi>> = lazy(
  timeModule(() => import("@/features/imperator/ImperatorUi"), "imperator"),
);

const DynamicVic3: ComponentType<ComponentProps<typeof Vic3Ui>> = lazy(
  timeModule(() => import("@/features/vic3/Vic3Ui"), "vic3"),
);

const gameRenderer = (savegame: SaveGameInput | null) => {
  switch (savegame?.kind) {
    case undefined:
      return null;
    case "eu4":
      return {
        kind: "full-screen",
        component: () => (
          <Suspense fallback={null}>
            <DynamicEu4 save={savegame.data} />
          </Suspense>
        ),
      } as const;
    // `routes/_save.tsx` renders the EU5 page over this one.
    case "eu5":
      return { kind: "full-screen", component: null } as const;
    case "ck3":
      return {
        kind: "in-screen",
        component: () => (
          <Suspense fallback={null}>
            <DynamicCk3 save={savegame} />
          </Suspense>
        ),
      } as const;
    case "vic3":
      return {
        kind: "full-screen",
        component: () => (
          <Suspense fallback={null}>
            <DynamicVic3 save={savegame.data} />
          </Suspense>
        ),
      } as const;
    case "hoi4":
      return {
        kind: "full-screen",
        component: () => (
          <Suspense fallback={null}>
            <DynamicHoi4 save={savegame.data} />
          </Suspense>
        ),
      } as const;
    case "imperator":
      return {
        kind: "in-screen",
        component: () => (
          <Suspense fallback={null}>
            <DynamicImperator save={savegame} />
          </Suspense>
        ),
      } as const;
  }
};

type GameViewProps = {
  children?: React.ReactNode;
};

export const GameView = ({ children }: GameViewProps) => {
  const savegame = useSaveFileInput();
  const game = useMemo(() => gameRenderer(savegame), [savegame]);
  useStagedImport();

  return (
    <>
      {children ? (
        <WebPage inert={game?.kind === "full-screen"}>
          {game === null || game.kind === "full-screen" ? children : null}
          {game?.kind === "in-screen" ? game.component() : null}
        </WebPage>
      ) : null}
      {game?.kind === "full-screen" && game.component ? (
        <FullscreenPage>{game.component()}</FullscreenPage>
      ) : null}
      <PageDropOverlay />
    </>
  );
};
