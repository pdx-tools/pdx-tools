import { captureException } from "@sentry/cloudflare";
import { toErrorWithMessage } from "@/lib/getErrorMessage";

export type LogMessage = {
  [x: string]: unknown;
};

class Log {
  private dateFmt(): string {
    return new Date().toJSON();
  }

  public info(data: LogMessage) {
    const line = {
      date: this.dateFmt(),
      level: "INFO",
      ...data,
    };
    console.info(line);
  }

  public warn(data: LogMessage) {
    const line = {
      date: this.dateFmt(),
      level: "WARN",
      ...data,
    };
    console.warn(line);
  }

  public error(data: LogMessage) {
    const line = {
      date: this.dateFmt(),
      level: "ERROR",
      ...data,
    };
    console.error(line);
  }

  /**
   * Log an error and report it to Sentry. `withSentry` in `server.ts` only
   * reports what escapes the worker, and every error is caught before then.
   */
  public exception(err: unknown, data: LogMessage) {
    const error = toErrorWithMessage(err);
    const stack = error.stack ?? new Error().stack ?? "no stack available";
    this.error({ ...data, error: error.message, stack });
    captureException(err, { extra: data });
  }
}

export const log = new Log();

export function requestLogFields(request: Request) {
  return { method: request.method, path: new URL(request.url).pathname };
}
