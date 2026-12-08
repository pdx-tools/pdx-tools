import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
dayjs.extend(relativeTime);

export const timeAgo = (from: string): string => dayjs(from).fromNow();
export const display = (from: string): string => dayjs(from).format();
