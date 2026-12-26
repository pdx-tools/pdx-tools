import { toast as sonnerToast } from "sonner";
import { cx } from "class-variance-authority";
import XMarkIcon from "@heroicons/react/24/outline/XMarkIcon";
import { create } from "zustand";
import { Button } from "@/components/Button";
import { atlasButton, atlasGlyphButton } from "@/components/atlas/buttons";

/** What the toasts lie on: a page of the site, or the plate of an open EU5 save. */
export const useToastSurface = create<"page" | "plate">()(() => "page");

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastProps {
  id: string | number;
  type: "success" | "error" | "info";
  title: string;
  description?: string;
  closeButton?: boolean;
  action?: ToastAction;
}

function Toast({ id, type, title, description, closeButton, action }: ToastProps) {
  if (useToastSurface() === "plate") {
    return (
      <div
        // The toaster is outside the game's theme.
        data-game-theme="eu5"
        className={cx(
          "flex w-full items-start gap-3 border-[1.5px] bg-paper-2 px-3 py-2.5 text-sm",
          type === "error" ? "border-loss" : "border-ink",
        )}
      >
        <div className="min-w-0 flex-1">
          <p className="font-medium">{title}</p>
          {description && <p className="mt-0.5 text-ink-2">{description}</p>}
          {action && (
            <button
              type="button"
              className={cx(atlasButton, "mt-2")}
              onClick={() => action.onClick()}
            >
              {action.label}
            </button>
          )}
        </div>
        {closeButton && (
          <button
            type="button"
            className={atlasGlyphButton}
            aria-label="Close"
            onClick={() => sonnerToast.dismiss(id)}
          >
            <XMarkIcon className="size-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={cx(
        "flex w-full items-start gap-3 rounded-lg border-2 border-solid p-4 shadow-lg",
        type === "success" && "border-green-200 bg-green-100",
        type === "error" && "border-rose-200 bg-rose-100",
        type === "info" && "border-sky-200 bg-sky-100",
      )}
    >
      <div className="flex-1">
        <p className="text-sm font-medium text-gray-900">{title}</p>
        {description && <p className="mt-1 text-sm text-gray-700">{description}</p>}
        {action && (
          <Button variant="primary" className="mt-3 text-sm" onClick={() => action.onClick()}>
            {action.label}
          </Button>
        )}
      </div>
      {closeButton && (
        <button
          type="button"
          className="cursor-pointer border-none bg-transparent p-0 text-gray-500 hover:text-gray-700"
          aria-label="Close"
          onClick={() => sonnerToast.dismiss(id)}
        >
          <XMarkIcon className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export const toast = {
  success(title: string, opts?: { duration?: number; action?: ToastAction }) {
    return sonnerToast.custom(
      (id) => <Toast id={id} type="success" title={title} action={opts?.action} />,
      { duration: opts?.duration ?? 4000 },
    );
  },
  error(title: string, opts?: { description?: string; duration?: number; closeButton?: boolean }) {
    return sonnerToast.custom(
      (id) => (
        <Toast
          id={id}
          type="error"
          title={title}
          description={opts?.description}
          closeButton={opts?.closeButton}
        />
      ),
      { duration: opts?.duration ?? 4000 },
    );
  },
  info(
    title: string,
    opts?: {
      description?: string;
      duration?: number;
      closeButton?: boolean;
      action?: ToastAction;
      id?: string | number;
    },
  ) {
    return sonnerToast.custom(
      (id) => (
        <Toast
          id={id}
          type="info"
          title={title}
          description={opts?.description}
          closeButton={opts?.closeButton}
          action={opts?.action}
        />
      ),
      { duration: opts?.duration ?? 4000, id: opts?.id },
    );
  },
};
