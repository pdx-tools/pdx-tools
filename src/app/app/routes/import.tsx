import { ImportPage } from "@/features/import/ImportPage";
import { seo } from "@/lib/seo";

export const meta = () =>
  seo({
    title: "Open saves - PDX Tools",
    description: "Open saves that a program on this computer sends to PDX Tools",
  });

// The page keeps a handle on the window it opens to the program on this computer.
export const headers = () => ({ "Cross-Origin-Opener-Policy": "unsafe-none" });

export default ImportPage;
