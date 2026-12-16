import { ImportPage } from "@/features/import/ImportPage";
import { seo } from "@/lib/seo";

export const meta = () =>
  seo({
    title: "Open saves - PDX Tools",
    description: "Open saves that a program on this computer sends to PDX Tools",
  });

// The program on this computer that opened the page sends it saves.
export const headers = () => ({ "Cross-Origin-Opener-Policy": "unsafe-none" });

export default ImportPage;
