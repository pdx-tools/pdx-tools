import { Link } from "react-router";
import ExclamationTriangleIcon from "@heroicons/react/24/outline/ExclamationTriangleIcon";
import { isDownloadError } from "@/lib/download";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { isUnsupportedEnvironment } from "@/lib/unsupportedEnvironment";
import { DISCORD_INVITE_URL } from "@/lib/links";
import { DiscordIcon, GithubIcon } from "@/components/icons";
import { useEngineActions } from "@/features/engine";
import { GameButton } from "@/components/game";

const SUPPORT_LINKS = [
  { href: DISCORD_INVITE_URL, label: "Ask on Discord", icon: DiscordIcon },
  {
    href: "https://github.com/pdx-tools/pdx-tools/issues/new",
    label: "Report it",
    icon: GithubIcon,
  },
];

/** In place of a plate whose save or map did not load. `game` is its short name, such as "EU5". */
export const SaveError = ({ error, game }: { error: unknown; game: string }) => {
  const { resetSaveAnalysis } = useEngineActions();
  const detail = getErrorMessage(error);
  const noGpu =
    isUnsupportedEnvironment(error) || /webgpu|webgl|initialize gpu/i.test(detail ?? "");

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-game-page px-6 font-game-ui">
      <div className="w-full max-w-[520px] pb-[8vh]">
        <div className="flex items-start gap-2.5">
          <ExclamationTriangleIcon
            className="mt-px h-4 w-4 shrink-0 text-game-err"
            aria-hidden="true"
          />
          <h2 className="text-[17px] leading-tight font-medium text-game-ink-100">
            {noGpu ? "This browser can't render the map" : "This save didn't load"}
          </h2>
        </div>

        <p className="mt-3 text-[12.5px] leading-[1.5] text-game-ink-300">
          {noGpu
            ? `The ${game} map is drawn with WebGPU or WebGL2, and this browser could not start either.`
            : isDownloadError(error)
              ? "The download did not finish. Check your connection, then reload the page."
              : "The save could not be parsed."}
        </p>

        {noGpu ? (
          <ul className="mt-3 flex flex-col gap-1 text-[12.5px] leading-[1.5] text-game-ink-500">
            <li>Turn on hardware acceleration in your browser settings.</li>
            <li>Try the latest version of Chrome, Edge, or Firefox.</li>
          </ul>
        ) : null}

        {detail ? (
          <p className="mt-4 border-t border-game-line pt-3 font-game-num text-[12px] leading-[1.5] break-words text-game-ink-500">
            {detail}
          </p>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <GameButton variant="commit" asChild>
            <Link to="/" onClick={resetSaveAnalysis}>
              Load another save
            </Link>
          </GameButton>
          {SUPPORT_LINKS.map(({ href, label, icon: Icon }) => (
            <GameButton key={href} variant="ghost" asChild>
              <a href={href} target="_blank" rel="noreferrer">
                <Icon className="h-3.5 w-3.5" />
                {label}
              </a>
            </GameButton>
          ))}
        </div>
      </div>
    </div>
  );
};
