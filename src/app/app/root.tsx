import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  isRouteErrorResponse,
  useLoaderData,
  useRouteError,
} from "react-router";
import type { LinksFunction, LoaderFunctionArgs, MetaFunction } from "react-router";
import tailwind from "@/styles/tailwind.css?url";
import appCss from "@/styles/styles.css?url";
import { useState } from "react";
import {
  dehydrate,
  HydrationBoundary,
  MutationCache,
  noop,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { SessionProvider } from "@/features/account";
import { useHomeSaveScope } from "@/features/engine";
import { Tooltip } from "@/components/Tooltip";
import { Toaster } from "@/components/Toaster";
import { usePageViewEvents } from "@/hooks/usePageViewEvents";
import { captureException } from "@/lib/captureException";
import { pdxKeys } from "./services/appApi";
import { pdxSession } from "./server-lib/auth/session";
import { seo } from "./lib/seo";
import appleIconUrl from "./components/head/apple-touch-icon.png";
import faviconSvgUrl from "./components/head/favicon.svg?no-inline";
import social from "./components/landing/social.png";
import { ErrorDisplay } from "@/features/errors";
import { colorSchemeScript, useColorScheme } from "@/components/atlas/colorScheme";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: tailwind },
  { rel: "stylesheet", href: appCss },
  { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
  { rel: "icon", type: "image/svg+xml", href: faviconSvgUrl },
  { rel: "apple-touch-icon", sizes: "180x180", href: appleIconUrl },
];

export const meta: MetaFunction = () =>
  seo({
    title: "PDX Tools - Modern EU4 Save Analyzer",
    description:
      "View maps, graphs, and tables of your save and compete in a casual, evergreen leaderboard of EU4 achievement speed runs. Upload and share your save with the world.",
    image: social,
  });

export function Layout({ children }: { children: React.ReactNode }) {
  // The script shows the scheme before React hydrates, and React keeps it when
  // it builds the document again, as for an error page.
  const scheme = useColorScheme();
  return (
    <html lang="en" className="h-full" data-theme={scheme} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        {/* The server and client bundles compile the script's source
            differently, and it has run by the time React hydrates. */}
        <script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: colorSchemeScript }} />
        <Meta />
        <Links />
      </head>
      {/* h-full needed for firefox when selecting map country filter */}
      <body className="h-full">
        {/* FF FOUC protection https://stackoverflow.com/a/57888310/433785 */}
        <script>0</script>

        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const queryClient = new QueryClient();

  await queryClient
    .query({
      queryKey: pdxKeys.profile(),
      queryFn: () => pdxSession({ request, context }).get(),
    })
    .catch(noop);

  return { dehydratedState: dehydrate(queryClient) };
}

export const ErrorBoundary = () => {
  const error = useRouteError();

  // A request for a page that does not exist is not a crash. Do not report it.
  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
        <ErrorDisplay
          title="Page not found"
          message={<p>The link may be wrong, or the page was removed.</p>}
          error={null}
        />
      </div>
    );
  }

  const eventId = captureException(error) ?? null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
      <ErrorDisplay
        title="PDX Tools crashed"
        message={
          <>
            <p>We ran into an unexpected error while loading this page.</p>
            <p className="mt-2">
              Try refreshing the page. If the problem continues, use the support links below to
              share what happened.
            </p>
          </>
        }
        error={error}
        eventId={eventId}
      />
    </div>
  );
};

export default function App() {
  const { dehydratedState } = useLoaderData<typeof loader>();
  useHomeSaveScope();
  usePageViewEvents();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30 * 1000,
          },
        },
        queryCache: new QueryCache({
          onError(error, _query) {
            captureException(error);
          },
        }),
        mutationCache: new MutationCache({
          onError(error, _variables, _context, _mutation) {
            captureException(error);
          },
        }),
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <HydrationBoundary state={dehydratedState}>
        <SessionProvider>
          <Tooltip.Provider delayDuration={300}>
            <Toaster />
            <Outlet />
          </Tooltip.Provider>
        </SessionProvider>
      </HydrationBoundary>
    </QueryClientProvider>
  );
}
