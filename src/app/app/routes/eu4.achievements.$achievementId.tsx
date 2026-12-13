import { AsyncErrorDisplay, ErrorCatcher, ErrorDisplay } from "@/features/errors";
import { WebPage } from "@/components/layout";
import { LoadingState } from "@/components/LoadingState";
import { AchievementLayout, AchievementPage } from "@/features/eu4/AchievementPage";
import { seo } from "@/lib/seo";
import { usingDb } from "@/server-lib/db/connection";
import { fetchAchievement, findAchievement } from "@/server-lib/fn/achievement";
import { withCore } from "@/server-lib/middleware";
import { Await, useLoaderData } from "react-router";
import { Suspense } from "react";
import { z } from "zod";
import type { Route } from "./+types/eu4.achievements.$achievementId";

export const meta = ({ loaderData }: Route.MetaArgs) =>
  seo({
    title: `${loaderData?.achievement.name} Leaderboard`,
    description: `Top EU4 saves for ${loaderData?.achievement.name}: ${loaderData?.achievement.description}`,
  });

const ParamSchema = z.object({ achievementId: z.string() });
export const loader = withCore(async ({ params: rawParams, context }: Route.LoaderArgs) => {
  const params = ParamSchema.parse(rawParams);
  const achievement = findAchievement(params);

  const { db, close } = usingDb(context);
  const savesPromise = fetchAchievement(db, achievement).finally(() => close());
  return {
    achievement,
    savesPromise,
  };
});

export default function Eu4Achievement() {
  const { achievement, savesPromise } = useLoaderData<typeof loader>();
  return (
    <WebPage>
      <AchievementLayout
        achievementId={`${achievement.id}`}
        description={achievement.description}
        title={achievement.name}
      >
        <Suspense fallback={<LoadingState />}>
          <Await
            resolve={savesPromise}
            errorElement={
              <AsyncErrorDisplay title="Failed to fetch achievement leaderboard" className="m-8" />
            }
          >
            {(saves) => (
              <ErrorCatcher
                key={achievement.id}
                fallback={(args) => (
                  <ErrorDisplay
                    {...args}
                    title="Failed to fetch achievement leaderboard"
                    className="m-8"
                  />
                )}
              >
                <AchievementPage achievement={saves} />
              </ErrorCatcher>
            )}
          </Await>
        </Suspense>
      </AchievementLayout>
    </WebPage>
  );
}
