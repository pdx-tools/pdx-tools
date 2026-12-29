import { Alert } from "@/components/Alert";
import { WebPage } from "@/components/layout";
import { seo } from "@/lib/seo";

export const meta = () =>
  seo({
    title: `Skanderbeg | PDX Tools`,
    description: `The Skanderbeg integration has been sunset`,
  });

export default function SkanderbegRoute() {
  return (
    <WebPage>
      <main className="mx-auto mt-8 max-w-3xl">
        <Alert variant="info" className="p-4">
          <Alert.Title>Skanderbeg support has been sunset</Alert.Title>
          <Alert.Description>
            Skanderbeg no longer supports direct access to saves from PDX.Tools.
          </Alert.Description>
        </Alert>
      </main>
    </WebPage>
  );
}
