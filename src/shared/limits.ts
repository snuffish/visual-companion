// Drawing limits shared by the server validator and the cross-origin screen runtime.

/** Most boxes or marks one screen result may carry; the runtime stops at the same number. */
export const MAX_DRAWINGS = 10;
/** Most points in one pen stroke after simplifying; the server checks the same number. */
export const MAX_STROKE_POINTS = 200;
/** Most strokes plus arrows in one mark; the server checks the same number. */
export const MAX_MARK_PARTS = 12;
