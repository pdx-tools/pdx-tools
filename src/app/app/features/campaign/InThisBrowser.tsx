import { useEffect, useState } from "react";

/** Says that saves are kept here, and whether the browser can clear them when it needs space. */
export function InThisBrowser() {
  const [persisted, setPersisted] = useState<boolean | null>(null);
  useEffect(() => {
    void navigator.storage.persisted().then(setPersisted);
  }, []);
  if (persisted === null) return <>&nbsp;</>;
  return <>{persisted ? "In this browser" : "In this browser for now"}</>;
}
