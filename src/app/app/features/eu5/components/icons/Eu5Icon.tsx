import { Sprite } from "@/components/Sprite";
import {
  goodsAtlasUrl128,
  goodsAtlasUrl32,
  goodsDimensions128,
  goodsDimensions32,
  goodsIconIndex,
} from "./goods";

const ICON_SCALE = 0.5;

export function Eu5Icon({
  family,
  id,
  alt = id,
  className,
  size = "lg",
}: {
  family: "goods";
  id: string;
  alt?: string;
  className?: string;
  size?: "sm" | "lg";
}) {
  if (family === "goods") {
    const index = goodsIconIndex(id);
    const src = size === "sm" ? goodsAtlasUrl32 : goodsAtlasUrl128;
    const dimensions = size === "sm" ? goodsDimensions32 : goodsDimensions128;
    return (
      <Sprite
        src={src}
        alt={alt}
        index={index}
        dimensions={dimensions}
        scale={ICON_SCALE}
        rendering="smooth"
        className={className}
      />
    );
  }
}
