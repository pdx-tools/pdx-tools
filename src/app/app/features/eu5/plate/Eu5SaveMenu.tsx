import { useRef, useState } from "react";
import { Link } from "react-router";
import HomeIcon from "@heroicons/react/24/outline/HomeIcon";
import { Kbd } from "@/components/game/Kbd";
import { usePlateKey } from "@/components/atlas/plateKey";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import { MenuAction, MenuRule, SaveMenu, menuRowLink } from "@/components/atlas/SaveMenu";
import { ThemeSwitch } from "@/components/atlas/ThemeSwitch";
import { useEngineActions } from "../../engine";
import { Eu5ShortcutPanel } from "../Eu5ShortcutPanel";
import { useEu5PlaythroughName } from "../store";
import { AddCampaignSaves } from "./AddCampaignSaves";
import type { AddEu5Saves } from "./AddCampaignSaves";
import { ExportActions, useMelt } from "./ExportActions";
import { SaveAnalysisKey } from "./SaveAnalysisKey";

/** What is open, and what is done to it now and then: the campaign, files, the theme, home. */
export function Eu5SaveMenu({ addSaves }: { addSaves: AddEu5Saves }) {
  const playthroughName = useEu5PlaythroughName();
  const { resetSaveAnalysis } = useEngineActions();
  // The menu's content unmounts when it closes; a melt that runs outlives it.
  const melt = useMelt();
  const phone = usePlateLayout() === "phone";
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  // The shortcuts take the menu's place once it has closed, so that its focus
  // does not come back over them.
  const toShortcuts = useRef(false);

  usePlateKey(button, (event) => {
    if (event.key !== "?") return;
    event.preventDefault();
    setShortcuts((shown) => !shown);
  });

  return (
    <div className="relative flex min-w-0">
      <SaveMenu
        label={playthroughName}
        button={button}
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          if (!toShortcuts.current) return;
          toShortcuts.current = false;
          event.preventDefault();
          setShortcuts(true);
        }}
      >
        <AddCampaignSaves saves={addSaves} />
        <SaveAnalysisKey />
        <MenuRule />
        <ExportActions melt={melt} />
        <MenuRule />
        <div className="flex items-center justify-between px-3 py-1">
          <span className="text-sm">Theme</span>
          <ThemeSwitch words className="border border-edge" />
        </div>
        {/* A phone has no keys. */}
        {!phone && (
          <MenuAction
            meta={<Kbd>?</Kbd>}
            onClick={() => {
              toShortcuts.current = true;
              setOpen(false);
            }}
          >
            Keyboard shortcuts
          </MenuAction>
        )}
        {/* Leaving closes the save for good, so it is no neighbor of the menu button. */}
        <MenuRule />
        <Link to="/" onClick={resetSaveAnalysis} className={menuRowLink}>
          <span className="flex items-center gap-2">
            <HomeIcon className="size-4" />
            Return to home
          </span>
        </Link>
      </SaveMenu>
      <Eu5ShortcutPanel open={shortcuts} onOpenChange={setShortcuts} returnFocus={button} />
    </div>
  );
}
