import { memo, useImperativeHandle, useLayoutEffect, useRef } from "react";
import type { ComponentPropsWithoutRef, ReactNode, Ref } from "react";
import { cx } from "class-variance-authority";
import {
  DOM_TRANSITION_DURATION,
  DOM_TRANSITION_EASING,
  adaptiveDuration,
  isRectInViewport,
  prefersReducedMotion,
  scheduleDomTransition,
} from "./motion";
import { useInheritedVisible } from "./useElementVisible";

interface LocaleSeparators {
  decimal: string;
  group: string;
}

function resolveSeparators(locale?: string): LocaleSeparators {
  // Probe with 5 integer digits so locales that only group at >= 10,000 (es-ES, pl-PL, pt-PT)
  // still emit their group separator instead of falling back to `,` (which collides with decimal).
  const parts = new Intl.NumberFormat(locale).formatToParts(12345.5);
  const decimal = parts.find((p) => p.type === "decimal")?.value ?? ".";
  const group = parts.find((p) => p.type === "group")?.value ?? "";
  return { decimal, group: group === decimal ? "" : group };
}

const defaultSeparators = resolveSeparators();

const COMPACT_SCALES: Record<string, number> = {
  K: 1_000,
  M: 1_000_000,
  B: 1_000_000_000,
};

export interface ParsedAnimatedValue {
  text: string;
  prefix: string;
  number: string;
  suffix: string;
  decimal: string;
  actual: number;
}

/**
 * Parse a formatted EU5 numeric readout (supporting locale separators, K/M/B suffixes
 * including trailing units like `14.3K mo`, and `<0.1` / `-<0.1` thresholds) while
 * preserving the exact rendered text.
 */
export function parseAnimatedValue(value: ReactNode, locale?: string): ParsedAnimatedValue | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const text = String(value);
    return { text, prefix: "", number: text, suffix: "", decimal: ".", actual: value };
  }
  if (typeof value !== "string") return null;
  const text = value;
  const match = /^([^\d+\-−<]*?)([+\-−]?)(<?)(\d[\d.,\u00a0\u202f]*)([^\d]*)$/.exec(text);
  if (!match) return null;
  const [, rawPrefix = "", sign = "", lt = "", digits = "", suffix = ""] = match;
  const { decimal, group } = locale ? resolveSeparators(locale) : defaultSeparators;
  let cleanDigits = digits.replaceAll("\u00a0", "").replaceAll("\u202f", "");
  if (group) cleanDigits = cleanDigits.replaceAll(group, "");
  if (decimal !== ".") cleanDigits = cleanDigits.replace(decimal, ".");
  const signed = `${sign === "−" ? "-" : sign}${cleanDigits}`;
  const numeric = Number(signed);
  if (!Number.isFinite(numeric)) return null;
  const compactMatch = /^([KMB])(?=\s|$)/.exec(suffix);
  const scale = compactMatch ? (COMPACT_SCALES[compactMatch[1]!] ?? 1) : 1;
  // Treat `<0.1` / `-<0.1` as half their bound so `0 < <0.1 < 0.1` and `-0.1 < -<0.1 < 0`.
  const actual = numeric * scale * (lt ? 0.5 : 1);
  return {
    text,
    prefix: lt ? `${rawPrefix}${sign}${lt}` : rawPrefix,
    number: lt ? digits : `${sign}${digits}`,
    suffix,
    decimal,
    actual,
  };
}

interface NumberSlot {
  key: string;
  char: string;
  rolling: boolean;
}

/** Key characters by decimal place so magnitude/grouping changes keep digit identity aligned. */
function tokenizeNumber(number: string, decimal: string): NumberSlot[] {
  const [integer = "", fraction] = number.split(decimal);
  const intChars = [...integer];
  let place = 0;
  for (const ch of intChars) {
    if (ch >= "0" && ch <= "9") place++;
  }
  const slots: NumberSlot[] = [];
  for (let i = 0; i < intChars.length; i++) {
    const char = intChars[i]!;
    if (char >= "0" && char <= "9") {
      slots.push({ key: `integer-${--place}`, char, rolling: true });
    } else if (i === 0 && (char === "+" || char === "-" || char === "−")) {
      slots.push({ key: "sign", char, rolling: true });
    } else {
      slots.push({ key: `sep-${place}-${char}`, char, rolling: false });
    }
  }
  if (fraction !== undefined) {
    slots.push({ key: "decimal", char: decimal, rolling: false });
    let fracIdx = 0;
    for (const char of fraction) {
      slots.push({
        key: `fraction-${fracIdx++}`,
        char,
        rolling: char >= "0" && char <= "9",
      });
    }
  }
  return slots;
}

/**
 * Temporarily paints rolling digit transforms over `host` for the duration of a single
 * value transition, then removes the overlay so resting readouts remain plain text nodes.
 */
function startDigitRoll(
  host: HTMLSpanElement,
  from: ParsedAnimatedValue,
  to: ParsedAnimatedValue,
  duration: number,
  computedColor: string,
): () => void {
  if (typeof host.animate !== "function") return () => {};

  const prevSlots = new Map(tokenizeNumber(from.number, from.decimal).map((s) => [s.key, s.char]));
  const nextSlots = tokenizeNumber(to.number, to.decimal);
  const direction = Math.sign(to.actual - from.actual) < 0 ? -1 : 1;

  const previousInlineColor = host.style.color;
  const overlay = document.createElement("span");
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.cssText =
    "position:absolute;inset:0;pointer-events:none;white-space:nowrap;user-select:none";
  overlay.style.color = computedColor;

  if (to.prefix) overlay.appendChild(document.createTextNode(to.prefix));

  const animations: Animation[] = [];
  const digitTiming = { duration, easing: DOM_TRANSITION_EASING };
  const signTiming = { duration: Math.min(250, duration), easing: "ease-out" };

  for (const slot of nextSlots) {
    const oldChar = prevSlots.get(slot.key);
    if (!slot.rolling || oldChar == null || oldChar === slot.char) {
      overlay.appendChild(document.createTextNode(slot.char));
      continue;
    }

    const isDigit = /\d/.test(oldChar) && /\d/.test(slot.char);

    const cell = document.createElement("span");
    cell.className = "relative inline-block overflow-clip align-bottom";

    const spacer = document.createElement("span");
    spacer.className = "invisible";
    spacer.textContent = slot.char;

    const incoming = document.createElement("span");
    incoming.className = "absolute inset-0";
    incoming.textContent = slot.char;

    const outgoing = document.createElement("span");
    outgoing.className = isDigit ? "absolute inset-0" : "absolute inset-0 opacity-0";
    outgoing.textContent = oldChar;

    cell.appendChild(spacer);
    cell.appendChild(incoming);
    cell.appendChild(outgoing);
    overlay.appendChild(cell);

    const timing = isDigit ? digitTiming : signTiming;
    animations.push(
      incoming.animate(
        isDigit
          ? [{ transform: `translateY(${direction * 100}%)` }, { transform: "translateY(0)" }]
          : [{ opacity: 0 }, { opacity: 1 }],
        timing,
      ),
      outgoing.animate(
        isDigit
          ? [{ transform: "translateY(0)" }, { transform: `translateY(${-direction * 100}%)` }]
          : [{ opacity: 1 }, { opacity: 0 }],
        timing,
      ),
    );
  }

  if (to.suffix) overlay.appendChild(document.createTextNode(to.suffix));
  if (animations.length === 0) return () => {};

  host.style.color = "transparent";
  host.appendChild(overlay);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    for (const animation of animations) animation.cancel();
    overlay.remove();
    host.style.color = previousInlineColor;
  };

  void Promise.all(animations.map((a) => a.finished.catch(() => {}))).then(cleanup);
  return cleanup;
}

export interface AnimatedValueProps extends ComponentPropsWithoutRef<"span"> {
  value: ReactNode;
  ref?: Ref<HTMLSpanElement>;
}

/**
 * Retain the original formatting, animating changed digits with compositor transforms.
 * At rest this renders a single plain-text `<span>` so focus, hover, selection, and
 * tooltip triggers (`ExactValue`) stay directly on the text element.
 */
export const AnimatedValue = memo(function AnimatedValue({
  value,
  className,
  ref,
  ...rest
}: AnimatedValueProps) {
  const parsed = parseAnimatedValue(value);
  if (!parsed) {
    const hasProps = ref !== undefined || className !== undefined || Object.keys(rest).length > 0;
    return hasProps ? (
      <span ref={ref} className={className} {...rest}>
        {value}
      </span>
    ) : (
      <>{value}</>
    );
  }
  return <RollingNumber parsed={parsed} className={className} forwardedRef={ref} {...rest} />;
});

function RollingNumber({
  parsed,
  className,
  forwardedRef,
  ...rest
}: Omit<ComponentPropsWithoutRef<"span">, "children"> & {
  parsed: ParsedAnimatedValue;
  forwardedRef?: Ref<HTMLSpanElement>;
}) {
  const { ref: visibilityRef, visible } = useInheritedVisible<HTMLSpanElement>();
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const previousRef = useRef<ParsedAnimatedValue>(parsed);
  const lastUpdateRef = useRef<number | null>(null);

  useImperativeHandle(forwardedRef, () => hostRef.current!, []);

  const setRef = (node: HTMLSpanElement | null) => {
    hostRef.current = node;
    visibilityRef.current = node;
  };

  useLayoutEffect(() => {
    const prev = previousRef.current;
    previousRef.current = parsed;
    const host = hostRef.current;
    if (!host || !visible || prev.text === parsed.text || prefersReducedMotion()) return;
    const now = performance.now();
    const duration = adaptiveDuration(lastUpdateRef.current, now, DOM_TRANSITION_DURATION);
    lastUpdateRef.current = now;
    if (duration <= 0) return;
    return scheduleDomTransition((viewportHeight) => {
      if (!host.isConnected) return null;
      if (!isRectInViewport(host.getBoundingClientRect(), viewportHeight)) return null;
      const computedColor = getComputedStyle(host).color;
      return () => startDigitRoll(host, prev, parsed, duration, computedColor);
    });
  }, [parsed, visible]);

  return (
    <span
      ref={setRef}
      className={cx("relative inline-block whitespace-nowrap tabular-nums", className)}
      {...rest}
    >
      {parsed.text}
    </span>
  );
}
