/** How the land of a box changes the selection */
export type SelectionOp = "replace" | "add" | "remove";

export type BoxSelectOverlayRect = {
  left: number;
  top: number;
  width: number;
  height: number;
  operation: SelectionOp;
};

export type BoxSelectCommitEvent = {
  locationIdxs: Uint32Array;
  operation: SelectionOp;
  /** The location under the cursor at the end of the drag. */
  hoverLocationIdx: number | null;
};
