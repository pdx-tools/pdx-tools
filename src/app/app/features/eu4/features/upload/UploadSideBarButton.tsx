import { cx } from "class-variance-authority";
import { SideBarButton } from "@/features/eu4/components/SideBarButton";
import type { SideBarButtonProps } from "@/features/eu4/components/SideBarButton";
import { SideBarContainerProvider } from "../../components/SideBarContainer";
import { HelpTooltip } from "@/components/HelpTooltip";
import { ProgressBar } from "@/components/ProgressBar";
import { SaveMode } from "../../components/save-mode";
import { useEu4Meta, useIsServerSaveFile, useSaveFilename } from "../../store";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { formatLongDate } from "@/features/timeline/date";
import { UploadDrawerContent } from "./UploadDrawerContent";
import { isUploading, useUploads } from "./uploadQueue";
import { Sheet } from "@/components/Sheet";

/** The sidebar entry of the upload sheet. Its icon has a dot while saves are uploaded. */
export const UploadSideBarButton = ({ children, ...props }: SideBarButtonProps) => {
  const uploading = useUploads((state) => isUploading(state.run));
  return (
    <Sheet modal={false}>
      <Sheet.Trigger asChild>
        <SideBarButton
          {...props}
          className={cx(props.className, "relative")}
          aria-label={uploading ? "Upload save, uploading" : undefined}
        >
          {children}
          <span
            aria-hidden
            className={cx(
              "absolute top-1.5 right-2.5 size-2 rounded-full bg-sky-400",
              !uploading && "hidden",
            )}
          />
        </SideBarButton>
      </Sheet.Trigger>
      <Sheet.Content
        side="right"
        className="flex w-[800px] max-w-full flex-col bg-white pt-4 dark:bg-slate-900"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <SideBarContainerProvider>
          <Sheet.Header className="z-10 items-center px-4 pb-4 shadow-md">
            <Sheet.Close />
            <UploadDrawerTitle />
          </Sheet.Header>
          <Sheet.Body className="px-4 py-6">
            <UploadDrawerContent />
          </Sheet.Body>
        </SideBarContainerProvider>
      </Sheet.Content>
    </Sheet>
  );
};

const UploadDrawerTitle = () => {
  const meta = useEu4Meta();
  const nav = useCampaignNavigation();
  const open = nav?.line[nav.openIndex];
  const filename = useSaveFilename();
  const uploaded = useIsServerSaveFile();
  const run = useUploads((state) => state.run);
  return (
    <div className="flex w-full items-center gap-2">
      <SaveMode mode={meta.mode} />
      <Sheet.Title>
        {uploaded ? "Upload" : `Upload ${open ? formatLongDate(open.date) : filename}`}
      </Sheet.Title>
      <HelpTooltip help="Upload the save to PDX Tools servers so you can share a link with the world" />
      <span className="grow">
        {run && isUploading(run) ? (
          <ProgressBar height={30} value={(run.uploaded * 100 + run.percent) / run.items.length} />
        ) : null}
      </span>
    </div>
  );
};
