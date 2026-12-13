import { useState } from "react";
import { useEu4Worker } from "../../worker";
import type { Eu4Worker, FileObservationFrequency } from "../../worker";
import { useEu4Actions, useEu4SaveInput, useWatcher } from "../../store";
import { Button } from "@/components/Button";
import { WatchCountryDetails } from "./WatchCountryDetails";
import { ToggleGroup } from "@/components/ToggleGroup";
import { Alert } from "@/components/Alert";
import { isAbortError } from "@/lib/abortController";

const FallbackMessage = () => {
  return (
    <p className="max-w-prose">
      Your browser does not support watching for file changes. Please use a browser that supports
      the{" "}
      <a
        target="_blank"
        rel="noreferrer"
        href="https://developer.mozilla.org/en-US/docs/Web/API/Window/showOpenFilePicker#browser_compatibility"
      >
        FileSystemFileHandle API
      </a>
      . Chrome and other Chromium based browsers recommended.
    </p>
  );
};

type WatchTarget = "file" | "folder";

const supportedFn = (arg: Eu4Worker) => arg.supportsFileObserver();
export const WatchContent = () => {
  const supported = useEu4Worker(supportedFn);
  const input = useEu4SaveInput();
  const canWatchFolder =
    input.kind !== "server" && typeof window !== "undefined" && "showDirectoryPicker" in window;
  const watcher = useWatcher();
  const actions = useEu4Actions();
  const defaultFrequency = "Monthly";
  const [updateFrequency, setUpdateFrequency] =
    useState<FileObservationFrequency>(defaultFrequency);
  const [chosen, setChosen] = useState<WatchTarget | null>(null);
  const [startError, setStartError] = useState<unknown>(null);

  if (supported.error) {
    return <Alert.Error msg={supported.error} />;
  }

  if (supported.data !== true && !canWatchFolder) {
    return <FallbackMessage />;
  }

  const target = chosen ?? (supported.data === true ? "file" : "folder");
  const start = async () => {
    try {
      const folder =
        target === "folder"
          ? await window.showDirectoryPicker({
              id: "eu4-saves",
              mode: "read",
              startIn: input.kind === "handle" ? input.file : undefined,
            })
          : undefined;
      setStartError(null);
      await actions.startWatcher(updateFrequency, folder);
    } catch (error) {
      if (!isAbortError(error)) setStartError(error);
    }
  };

  const idle = watcher.status === "idle";
  return (
    <div className="flex flex-col gap-10">
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3">
        <span>Watch</span>
        <ToggleGroup
          type="single"
          disabled={!idle}
          className="inline-flex justify-self-start rounded-md border border-white/10 bg-white/5 p-1"
          value={target}
          onValueChange={(x) => x && setChosen(x as WatchTarget)}
          aria-label="what to watch"
        >
          <ToggleGroup.Item value={"file" satisfies WatchTarget} disabled={supported.data !== true}>
            This file
          </ToggleGroup.Item>
          <ToggleGroup.Item value={"folder" satisfies WatchTarget} disabled={!canWatchFolder}>
            Save folder
          </ToggleGroup.Item>
        </ToggleGroup>
        <p className="col-start-2 text-sm opacity-75">
          {target === "file"
            ? "For ironman, which saves to one file."
            : "For other games, whose autosaves go to other files."}
        </p>
        <span>Update on each new</span>
        <ToggleGroup
          type="single"
          disabled={!idle}
          className="inline-flex justify-self-start rounded-md border border-white/10 bg-white/5 p-1"
          defaultValue={defaultFrequency}
          onValueChange={(x) => x && setUpdateFrequency(x as FileObservationFrequency)}
          aria-label="update frequency"
        >
          <ToggleGroup.Item value={"EverySave" satisfies FileObservationFrequency}>
            save
          </ToggleGroup.Item>
          <ToggleGroup.Item value={"Daily" satisfies FileObservationFrequency}>
            day
          </ToggleGroup.Item>
          <ToggleGroup.Item value={"Monthly" satisfies FileObservationFrequency}>
            month
          </ToggleGroup.Item>
          <ToggleGroup.Item value={"Yearly" satisfies FileObservationFrequency}>
            year
          </ToggleGroup.Item>
        </ToggleGroup>
        <Button
          className="col-start-2 justify-self-start"
          onClick={() => void (idle ? start() : actions.stopWatcher())}
        >
          {idle ? "Start watching" : "Stop watching"}
        </Button>
      </div>
      <Alert.Error msg={startError} />
      <WatchCountryDetails />
    </div>
  );
};
