import { useEffect } from "react";
import { useSaveOpener } from "./useFilePublisher";

export function useWindowMessageDrop() {
  const openSave = useSaveOpener();

  useEffect(() => {
    function messenger(e: MessageEvent) {
      if (
        e.origin === "null" ||
        (new URL(e.origin).hostname == "localhost" && e.data instanceof File)
      ) {
        openSave({ kind: "file", file: e.data });
      }
    }

    if (window.opener) {
      window.opener.postMessage("rakaly-loaded", "*");
      window.opener.postMessage("pdx-tools-loaded", "*");
      window.addEventListener("message", messenger);
      return () => {
        window.removeEventListener("message", messenger);
      };
    }
  }, [openSave]);
}
