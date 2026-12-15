import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { formatFloat, pluralize } from "@/lib/format";
import { connect } from "./session";
import type { ImportState } from "./session";

const megabytes = (bytes: number) => `${formatFloat(bytes / 1e6, 1)} MB`;

const noSubscription = () => () => {};

export function ImportPage() {
  const [state, setState] = useState<ImportState>({ kind: "waiting" });
  const hasSender = useSyncExternalStore(
    noSubscription,
    () => window.opener !== null,
    () => true,
  );

  useEffect(() => {
    // Hydration renders with the server's guess, so read the opener here.
    const sender = window.opener as Window | null;
    if (!hasSender || sender === null) return;
    return connect(sender, setState);
  }, [hasSender]);

  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <Card className="flex w-full max-w-lg flex-col gap-4 p-6">
        {hasSender ? body(state) : <NoSender />}
      </Card>
    </main>
  );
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

function body(state: ImportState) {
  switch (state.kind) {
    case "waiting":
      return <p>Waiting for the program…</p>;
    case "offered": {
      const total = state.saves.reduce((sum, save) => sum + save.size, 0);
      const count = pluralize("save", state.saves.length);
      return (
        <>
          <h1 className="text-xl font-semibold">Open {count}?</h1>
          <ul className="max-h-64 overflow-y-auto">
            {state.saves.map((save, index) => (
              <li key={index} className="flex justify-between gap-4">
                <span className="truncate">{save.name}</span>
                <span className="shrink-0 tabular-nums">{megabytes(save.size)}</span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {state.saves.length > 1
              ? `${megabytes(total)} in all. A program on this computer sent them. PDX Tools copies them`
              : "A program on this computer sent it. PDX Tools copies it"}{" "}
            into this browser and removes the copy on a later visit.
          </p>
          <div className="flex justify-end gap-2">
            <Button onClick={state.cancel}>Cancel</Button>
            <Button variant="primary" onClick={state.open}>
              Open
            </Button>
          </div>
        </>
      );
    }
    case "copying":
      return (
        <p role="status">
          Copying {Math.min(state.copied + 1, state.saves.length)} of {state.saves.length}…
        </p>
      );
    case "cancelled":
      return <p>Cancelled. You can close this tab.</p>;
    case "failed":
      return (
        <div role="alert">
          <p>Unable to open the saves: {state.reason}</p>
          <p>You can also drag saves onto {home}.</p>
        </div>
      );
  }
}
