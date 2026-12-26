import { expect, it, vi } from "vitest";
import { RouterContextProvider } from "react-router";
import { cloudflareContext } from "./cloudflare-context";
import type { CloudflareContext } from "./cloudflare-context";
import { pdxMetrics } from "./metrics";

// The stored rows and the queries in dev/grafana/pdx-metrics.json know a
// column only by its position.
it("keeps each metric in its column", () => {
  const writeDataPoint = vi.fn();
  const context = new RouterContextProvider();
  context.set(cloudflareContext, {
    env: { PDX_METRICS: { writeDataPoint } },
  } as unknown as CloudflareContext);

  pdxMetrics(context).record({
    domain: "save_file",
    operation: "save_file_get",
    cacheResult: "HIT",
    outcome: "success",
    status: 200,
    game: "eu5",
    elapsedMs: 12,
    bytes: 345,
  });

  expect(writeDataPoint).toHaveBeenCalledExactlyOnceWith({
    indexes: ["save_file"],
    blobs: ["save_file_get", "HIT", "success", "200", "eu5"],
    doubles: [1, 12, 345],
  });
});
