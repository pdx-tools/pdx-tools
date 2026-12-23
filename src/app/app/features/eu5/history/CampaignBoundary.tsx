import { startTransition, Suspense, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ErrorCatcher } from "@/features/errors/ErrorCatcher";
import type { CampaignSaves } from "./useCampaignSeries";

interface Failure {
  /** The saves that the chart reads */
  saves: CampaignSaves;
  /** In place of a chart whose saves could not be read, until there are others */
  failed: ReactNode;
}

/** Around a chart that suspends on the saves of a campaign, so that the rest of its panel stands without it */
export function CampaignBoundary({
  saves,
  waiting = null,
  failed,
  children,
}: Failure & { waiting?: ReactNode; children: ReactNode }) {
  return (
    <ErrorCatcher
      fallback={({ resetError }) => <Failed saves={saves} failed={failed} retry={resetError} />}
    >
      <Suspense fallback={waiting}>{children}</Suspense>
    </ErrorCatcher>
  );
}

/** A key on the boundary would do as well, but it would also take a chart away for each save that comes. */
function Failed({ saves, failed, retry }: Failure & { retry: () => void }) {
  const [failedOn] = useState(saves);
  useEffect(() => {
    if (saves !== failedOn) startTransition(retry);
  }, [saves, failedOn, retry]);
  return failed;
}
