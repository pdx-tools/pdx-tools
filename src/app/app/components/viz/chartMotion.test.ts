import { describe, expect, it } from "vitest";
import { withUpdateMotion } from "./EChart";
import { adaptiveDuration, CHART_UPDATE_DURATION, CHART_UPDATE_EASING } from "./chartMotion";

describe("chartMotion", () => {
  it("shortens update duration for rapid playback intervals and caps slow intervals", () => {
    expect(adaptiveDuration(null, 1000)).toBe(CHART_UPDATE_DURATION);
    expect(adaptiveDuration(1000, 1300)).toBeCloseTo(240, 5);
    expect(adaptiveDuration(1000, 3000)).toBe(CHART_UPDATE_DURATION);
    expect(adaptiveDuration(1000, 900)).toBe(0);
  });
});

describe("withUpdateMotion", () => {
  it("applies default update animation settings while preserving explicit chart overrides", () => {
    const animated = withUpdateMotion({ series: [{ type: "bar", data: [1, 2] }] }, 240);
    expect(animated.animation).toBe(true);
    expect(animated.animationDuration).toBe(240);
    expect(animated.animationDurationUpdate).toBe(240);
    expect(animated.animationEasingUpdate).toBe(CHART_UPDATE_EASING);

    const staticChart = withUpdateMotion(
      {
        animation: false,
        animationDuration: 0,
        animationDurationUpdate: 0,
        animationEasingUpdate: "linear",
      },
      240,
    );
    expect(staticChart.animation).toBe(false);
    expect(staticChart.animationDuration).toBe(0);
    expect(staticChart.animationDurationUpdate).toBe(0);
    expect(staticChart.animationEasingUpdate).toBe("linear");
  });
});
