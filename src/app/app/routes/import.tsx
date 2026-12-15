import { ImportPage } from "@/features/import/ImportPage";
import { seo } from "@/lib/seo";

export const meta = () =>
  seo({
    title: "Open saves - PDX Tools",
    description: "Open saves that a program on this computer sends to PDX Tools",
  });

export default ImportPage;
