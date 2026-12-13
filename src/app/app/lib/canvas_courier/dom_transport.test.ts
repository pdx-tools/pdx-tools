import { afterEach, describe, expect, it, vi } from "vitest";
import { canvasPhysicalSize } from "./dom_transport";
import { SharedCanvasEventType, SharedCanvasInputReader } from "./ring_buffer";

describe("canvasPhysicalSize", () => {
  it("uses a plausible device-pixel content box", () => {
    expect(canvasPhysicalSize(390, 260, 3, { inlineSize: 1170, blockSize: 780 })).toEqual({
      width: 1170,
      height: 780,
      scaleFactor: 3,
    });
  });

  it("rejects an emulated device-pixel box reported in CSS pixels", () => {
    expect(canvasPhysicalSize(390, 260, 3, { inlineSize: 390, blockSize: 260 })).toEqual({
      width: 1170,
      height: 780,
      scaleFactor: 3,
    });
  });

  it("allows one-pixel device rounding", () => {
    expect(canvasPhysicalSize(390.4, 260.4, 2, { inlineSize: 781, blockSize: 521 })).toEqual({
      width: 781,
      height: 521,
      scaleFactor: 2,
    });
  });

  it("calculates physical pixels when the browser does not report them", () => {
    expect(canvasPhysicalSize(390.4, 260.4, 2)).toEqual({
      width: 780,
      height: 520,
      scaleFactor: 2,
    });
  });
});

describe("CanvasCourierTransport", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sizes the canvas in the device pixels the browser reports after a zoom", async () => {
    let css = { width: 1536, height: 860 };
    let observe!: (width: number, height: number) => void;
    let zoom!: () => void;
    let frames: (() => void)[] = [];
    const frame = () => {
      const due = frames;
      frames = [];
      due.forEach((callback) => callback());
    };
    const devicePixels = function () {};
    devicePixels.prototype.devicePixelContentBoxSize = [];
    vi.stubGlobal("ResizeObserverEntry", devicePixels);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(report: (entries: unknown[]) => void) {
          observe = (inlineSize, blockSize) =>
            report([{ contentRect: css, devicePixelContentBoxSize: [{ inlineSize, blockSize }] }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("window", {
      devicePixelRatio: 1.25,
      matchMedia: () => ({
        addEventListener: (_: string, listener: () => void) => (zoom = listener),
      }),
    });
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
    vi.stubGlobal("document", { addEventListener() {}, hidden: false });
    vi.stubGlobal("crossOriginIsolated", true);
    // The support for device pixels is found when the module loads.
    vi.resetModules();
    const { CanvasCourierTransport } = await import("./dom_transport");
    const transport = new CanvasCourierTransport();
    const reader = new SharedCanvasInputReader(transport.inputConfig);
    const resizes = () => {
      const sizes: number[][] = [];
      reader.drain((event) => {
        if (event.type === SharedCanvasEventType.Resize) {
          sizes.push([event.width, event.height, event.scaleFactor]);
        }
      });
      return sizes;
    };
    const canvas = { style: {}, addEventListener() {}, getBoundingClientRect: () => css };
    transport.attachSurface({ canvas } as never);
    observe(1920, 1075);
    resizes();

    // A zoom that takes a device pixel off the height: the observer reports it
    // in the frame of the zoom, one short of the product of 716 and 1.5.
    window.devicePixelRatio = 1.5;
    css = { width: 1280, height: 716 };
    zoom();
    frame();
    observe(1920, 1074);
    frame();
    frame();
    expect(resizes()).toEqual([[1920, 1074, 1.5]]);

    // A zoom that keeps the size in device pixels, which the observer does not report.
    window.devicePixelRatio = 3;
    css = { width: 640, height: 358 };
    zoom();
    frame();
    expect(resizes()).toEqual([]);
    frame();
    expect(resizes()).toEqual([[1920, 1074, 3]]);

    // Zooms in two frames in a row: only the second, which widens the canvas by
    // a device pixel, sizes it.
    window.devicePixelRatio = 2;
    css = { width: 960, height: 537 };
    zoom();
    frame();
    window.devicePixelRatio = 1.5;
    css = { width: 1280.5, height: 716 };
    zoom();
    frame();
    observe(1921, 1074);
    frame();
    frame();
    expect(resizes()).toEqual([[1921, 1074, 1.5]]);
  });
});
