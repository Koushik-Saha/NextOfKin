export type ListRowSize = "default" | "compact" | "document";

export const listRowHeight: Record<ListRowSize, string> = {
  default: "min-h-[60px]",
  compact: "min-h-[54px]",
  document: "min-h-16",
};
export const listRowShell =
  "flex w-full items-center gap-3 rounded-card bg-card px-4 py-1 shadow-card";
