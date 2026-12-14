// Limits shared by the server validator and the cross-origin screen runtime. The server rejects a
// result over any of them (it never cuts), so the runtime stops the user at the same numbers.

/** Most boxes or marks one screen result may carry; the runtime stops at the same number. */
export const MAX_DRAWINGS = 10;
/** Most points in one pen stroke after simplifying; the server checks the same number. */
export const MAX_STROKE_POINTS = 200;
/** Most strokes plus arrows in one mark; the server checks the same number. */
export const MAX_MARK_PARTS = 12;

/** Characters in one free-text value: a comment or drawing note, a field, an edited text, a selector (`CAPS.value`). */
export const MAX_VALUE = 2000;
/** Characters in one name or label: a choice, a rank item, a field name (`CAPS.label`). */
export const MAX_LABEL = 200;
/** Entries in one list or map of a result: comments, edits, token changes (`CAPS.entries`). */
export const MAX_ENTRIES = 50;
/** Largest width or height of a drawing, in CSS px. */
export const MAX_DRAW_SIZE = 10_000;

/** A design token's name: a custom property. */
export const TOKEN_NAME = /^--[A-Za-z0-9_-]{1,80}$/;
/** A design token's value: one CSS value, no declarations or blocks smuggled in. */
export const TOKEN_VALUE = /^[^;{}<>\n\r]{1,200}$/;
