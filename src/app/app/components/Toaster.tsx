import { Toaster as Sonner } from "sonner";
import { PLATE_GEOMETRY, usePlateLayout } from "@/components/atlas/plateLayout";
import { useToastSurface } from "@/lib/toast";

export type ToasterProps = React.ComponentProps<typeof Sonner>;

/** The page's one toaster. On a plate it stays clear of the bottom margin and the docked inset. */
export const Toaster = (props: ToasterProps) => {
  const onPlate = useToastSurface() === "plate";
  const { bottom, margin } = PLATE_GEOMETRY[usePlateLayout()];
  const offset = { bottom: bottom + 12, left: margin + 12, right: margin + 12 };
  return (
    <Sonner
      {...(onPlate && { position: "bottom-left", offset, mobileOffset: offset })}
      {...props}
    />
  );
};
