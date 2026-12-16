import { memo, useEffect, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { useIsClient } from "@/hooks/useIsClient";
import { captureException } from "@/lib/captureException";
import { formatFloat } from "@/lib/format";
import { parseLaunch, start } from "./session";
import type { ImportState, OfferedSave } from "./session";
import { sweepImports } from "./staging";

const megabytes = (bytes: number) => `${formatFloat(bytes / 1e6, 1)} MB`;

export function ImportPage() {
  // The launch is in the fragment, which the server never sees.
  const isClient = useIsClient();
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <Card className="flex w-full max-w-lg flex-col gap-4 p-6">{isClient && <Import />}</Card>
    </main>
  );
}

function Import() {
  const [launch] = useState(() => parseLaunch(window.location.hash));
  const [state, setState] = useState<ImportState>({ kind: "ready" });
  const stop = useRef<() => void>(undefined);

  useEffect(() => {
    // The token leaves the address bar and history.
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, "", pathname + search);
    // Before the copy checks for space: a player who only ever arrives here needs
    // the space of earlier imports.
    sweepImports().catch(captureException);
    return () => stop.current?.();
  }, []);

  if (launch === null) return <NoSender />;
  const open = () => {
    stop.current?.();
    stop.current = start(launch, setState);
  };
  return <Body state={state} open={open} />;
}

// Plain links: the viewer needs a full page load to be cross-origin isolated.
const home = (
  <a className="underline" href="/">
    PDX Tools
  </a>
);

const NoSender = () => (
  <p>This page receives saves from a program on your computer. To open a save, go to {home}.</p>
);

function Body({ state, open }: { state: ImportState; open: () => void }) {
  switch (state.kind) {
    case "ready":
      return (
        <>
          <h1 className="text-xl font-semibold">Accept local saves</h1>
          <p>
            A program on this computer wants to send saves. A small window opens briefly to send
            them, and PDX Tools keeps a temporary copy in this browser while you analyze them.
          </p>
          <div className="flex justify-end">
            <Button variant="primary" onClick={open}>
              Accept
            </Button>
          </div>
        </>
      );
    case "blocked":
      return (
        <>
          <p role="alert">The browser blocked the window that sends the saves.</p>
          <div className="flex justify-end">
            <Button variant="primary" onClick={open}>
              Try again
            </Button>
          </div>
        </>
      );
    case "connecting":
      return <p role="status">Waiting for the program…</p>;
    case "copying":
      return (
        <>
          <p role="status">
            Copying {Math.min(state.copied + 1, state.saves.length)} of {state.saves.length}…
          </p>
          <SaveList saves={state.saves} />
        </>
      );
    case "failed":
      return (
        <div role="alert">
          <p>Unable to open the saves: {state.reason}.</p>
          <p>You can also drag saves onto {home}.</p>
        </div>
      );
  }
}

// The offer stays the same while the copy counts up: render it once.
const SaveList = memo(function SaveList({ saves }: { saves: OfferedSave[] }) {
  return (
    <ul className="max-h-64 overflow-y-auto">
      {saves.map((save, index) => (
        <li key={index} className="flex justify-between gap-4">
          <span className="truncate">{save.name}</span>
          <span className="shrink-0 tabular-nums">{megabytes(save.size)}</span>
        </li>
      ))}
    </ul>
  );
});
