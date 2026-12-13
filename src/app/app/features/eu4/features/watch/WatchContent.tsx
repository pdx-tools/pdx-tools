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

  return (
    <div className="flex flex-col gap-10">
      <div className="mb-0 max-w-prose space-y-4">
        <p>
          Watching a save will update PDX Tools whenever the choosen elapsed amount of time has
          passed in the loaded save.
        </p>
        <p>
          {
            "“Any Modification” will update whenever the save file is written (eg: exploit dev and then save the game)."
          }
        </p>
        <p>
          Ironman files will automatically update every 3 months. Watching an autosave is dependent
          on in-game settings.
        </p>
        <p>
          Outside of ironman, autosaves go to other files than the save you opened. Watch the save
          folder to follow every save of this campaign written to it.
        </p>
      </div>
      <div className="flex flex-wrap gap-12">
        <ToggleGroup
          type="single"
          disabled={watcher.status !== "idle"}
          className="inline-flex self-center rounded-md border border-white/10 bg-white/5 p-1"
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
        <ToggleGroup
          type="single"
          disabled={watcher.status !== "idle"}
          className="inline-flex self-center rounded-md border border-white/10 bg-white/5 p-1"
          defaultValue={defaultFrequency}
          onValueChange={(x) => x && setUpdateFrequency(x as FileObservationFrequency)}
          aria-label="update frequency"
        >
          <ToggleGroup.Item value={"EverySave" satisfies FileObservationFrequency}>
            Any Modification
          </ToggleGroup.Item>
          <ToggleGroup.Item value={"Daily" satisfies FileObservationFrequency}>
            Daily
          </ToggleGroup.Item>
          <ToggleGroup.Item value={"Monthly" satisfies FileObservationFrequency}>
            Monthly
          </ToggleGroup.Item>
          <ToggleGroup.Item value={"Yearly" satisfies FileObservationFrequency}>
            Yearly
          </ToggleGroup.Item>
        </ToggleGroup>
        <div className="flex gap-2">
          <Button onClick={() => void start()} disabled={watcher.status !== "idle"}>
            Start
          </Button>
          <Button disabled={watcher.status === "idle"} onClick={() => actions.stopWatcher()}>
            Stop
          </Button>
        </div>
      </div>
      <Alert.Error msg={startError} />
      <WatchCountryDetails />
    </div>
  );
};
