/**
 * The spec's standard style variables (hostContext.styles.variables) that have a counterpart among vc's
 * frame tokens. A host's primary background is its main surface, where vc puts cards (`--bg-secondary`);
 * its secondary background is the slightly darker page (`--bg-primary`).
 */
export const HOST_TOKENS: Record<string, string> = {
  "--color-background-primary": "--bg-secondary",
  "--color-background-secondary": "--bg-primary",
  "--color-background-tertiary": "--bg-tertiary",
  "--color-border-primary": "--border",
  "--color-text-primary": "--text-primary",
  "--color-text-secondary": "--text-secondary",
  "--color-text-tertiary": "--text-tertiary",
};
