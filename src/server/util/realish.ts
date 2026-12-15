import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** The real path of `p`, or of its nearest existing ancestor with the rest appended (a new file is not there yet). */
export function realish(p: string): string {
  const rest: string[] = [];
  let at = p;
  for (;;) {
    try {
      return join(realpathSync(at), ...rest.reverse());
    } catch {
      const up = dirname(at);
      if (up === at) return p;
      rest.push(basename(at));
      at = up;
    }
  }
}
