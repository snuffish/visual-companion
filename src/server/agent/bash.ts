import { spawn } from "node:child_process";
import { basename, isAbsolute, join } from "node:path";
import { CAPS, type BashResult } from "../../shared/protocol.js";

/** Same limit as Claude Code's `!` mode gives a command before it stops it. */
export const BASH_TIMEOUT_MS = 120_000;

export type ShellFn = (command: string, cwd: string, signal: AbortSignal) => Promise<BashResult>;

/** Keeps the end of long output: that is where errors and summaries are. */
export function capOutput(s: string, max: number = CAPS.message): string {
  return s.length > max ? "…" + s.slice(s.length - max) : s;
}

/** How long a stopped command gets after SIGTERM before its process group gets SIGKILL. */
export const BASH_KILL_GRACE_MS = 3_000;
/** How long output may still arrive after the shell exits; a background child holding the pipes is cut off then. */
export const BASH_DRAIN_MS = 200;

/**
 * Runs `command` with the user's shell in `cwd`, stdout and stderr interleaved as they arrive.
 * Stops it after `timeoutMs` (BASH_TIMEOUT_MS) or when `signal` aborts.
 *
 * The shell leads its own process group, so a stop reaches every process it started (`cmd &`,
 * `npm run dev`): SIGTERM first, SIGKILL after `graceMs` (BASH_KILL_GRACE_MS). The result comes when the shell
 * exits plus BASH_DRAIN_MS, not on `close`: a background child that keeps the pipes open would hold
 * `close` back for as long as it runs, and the session would stay busy.
 */
export const runShell = (command: string, cwd: string, signal: AbortSignal, { timeoutMs = BASH_TIMEOUT_MS, graceMs = BASH_KILL_GRACE_MS } = {}): Promise<BashResult> =>
  new Promise((resolve) => {
    const shell = process.env.SHELL || "/bin/sh";
    const child = spawn(shell, ["-c", command], { cwd, stdio: ["ignore", "pipe", "pipe"], env: process.env, detached: true });
    let out = "";
    let timedOut = false;
    let finished = false;
    let exited = false;
    let escalate: NodeJS.Timeout | undefined;
    let drain: NodeJS.Timeout | undefined;
    const add = (b: Buffer) => {
      out = capOutput(out + b.toString("utf8"), CAPS.message * 2);
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const signalGroup = (sig: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, sig);
      } catch (e) {
        // ESRCH: the group is gone, every process in it has exited. Anything else: no group to signal, so the shell alone.
        if ((e as NodeJS.ErrnoException).code !== "ESRCH") child.kill(sig);
      }
    };
    const kill = () => {
      if (finished || escalate) return;
      signalGroup("SIGTERM");
      escalate = setTimeout(() => signalGroup("SIGKILL"), graceMs);
      escalate.unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const done = (exitCode: number | null, extra = "") => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(drain);
      signal.removeEventListener("abort", kill);
      // A stop goes on to SIGKILL in the background if the group outlives SIGTERM; a plain finish leaves
      // any background child alone, as a terminal would. Either way vc stops reading its pipes.
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ command, output: capOutput(out + extra), exitCode, timedOut });
    };
    if (signal.aborted) kill();
    else signal.addEventListener("abort", kill, { once: true });
    child.on("error", (e) => {
      // A failed spawn has no exit; a failed kill after exit is not an error of the command.
      if (!exited) done(null, `${out ? "\n" : ""}${e.message}`);
    });
    child.on("exit", (code) => {
      exited = true;
      drain = setTimeout(() => done(code), BASH_DRAIN_MS);
    });
    child.on("close", (code) => done(code));
  });

const escapeTags = (s: string) => s.replace(/<\/(bash-input|bash-stdout|bash-stderr)>/g, "<\\/$1>");

/** The text Claude sees: Claude Code's own `!` mode wrappers, so the model reads it the same way. */
export function bashContext(r: BashResult): string {
  const status = r.timedOut ? "\n(stopped after 2 minutes)" : r.exitCode ? `\n(exit code ${r.exitCode})` : "";
  return `<bash-input>${escapeTags(r.command)}</bash-input>\n<bash-stdout>${escapeTags(r.output)}${status}</bash-stdout><bash-stderr></bash-stderr>`;
}

// ---- Files a Bash command plainly writes (the mixed-pick gate's view of a Bash call) ----

/** A shell word: its text with quotes removed, and whether an expansion (`$x`, `$(…)`, backticks) makes it unknown. */
type Word = { text: string; dynamic: boolean };
type Tok = Word | { op: string };
const isOp = (t: Tok): t is { op: string } => "op" in t;

/** Longest first, so `>>` is read before `>`. */
const OPS = ["&>>", "<<-", "<<<", "&&", "||", ";;", "|&", ">>", ">|", ">&", "&>", "<<", "<&", "<>", ";", "&", "|", "(", ")", "<", ">"];
const WRITE_REDIRECTS: ReadonlySet<string> = new Set([">", ">>", ">|", ">&", "&>", "&>>", "<>"]);
const READ_REDIRECTS: ReadonlySet<string> = new Set(["<", "<<", "<<-", "<<<", "<&"]);
/** Words that run the command after them (`sudo -E cmd`); their own options are skipped. */
const WRAPPERS: ReadonlySet<string> = new Set(["command", "builtin", "exec", "nohup", "time", "sudo", "doas", "env"]);
const NONE: ReadonlySet<string> = new Set();

/** The index just past the `$name`, `${…}`, `$(…)` or backtick span at `i`. */
function skipExpansion(s: string, i: number): number {
  if (s[i] === "`") {
    const end = s.indexOf("`", i + 1);
    return end < 0 ? s.length : end + 1;
  }
  const open = s[i + 1];
  if (open === "(" || open === "{") {
    const close = open === "(" ? ")" : "}";
    let depth = 0;
    for (let j = i + 1; j < s.length; j++) {
      if (s[j] === open) depth++;
      else if (s[j] === close && --depth === 0) return j + 1;
    }
    return s.length;
  }
  return i + 1 + /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9?@#$!*-])?/.exec(s.slice(i + 1))![0].length;
}

/** Shell tokens: words and operators. Comments, `(( … ))` arithmetic and here-document bodies are dropped. */
function lex(src: string): Tok[] {
  const toks: Tok[] = [];
  const heredocs: { delim: string; strip: boolean }[] = [];
  /** A `<<` (true for `<<-`) waiting for its delimiter word. */
  let wantDelim: boolean | null = null;
  let text = "";
  let started = false;
  let dynamic = false;
  let quoted = false;
  const flush = () => {
    if (started) {
      toks.push({ text, dynamic });
      if (wantDelim !== null) heredocs.push({ delim: text, strip: wantDelim });
      wantDelim = null;
    }
    text = "";
    started = dynamic = quoted = false;
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === "\n") {
      flush();
      toks.push({ op: "\n" });
      i++;
      for (const h of heredocs.splice(0)) {
        while (i < src.length) {
          const end = src.indexOf("\n", i);
          const line = src.slice(i, end < 0 ? src.length : end);
          i = end < 0 ? src.length : end + 1;
          if ((h.strip ? line.replace(/^\t+/, "") : line) === h.delim) break;
        }
      }
    } else if (c === " " || c === "\t") {
      flush();
      i++;
    } else if (c === "#" && !started) {
      const end = src.indexOf("\n", i);
      i = end < 0 ? src.length : end;
    } else if (src.startsWith("((", i) && !started) {
      const end = src.indexOf("))", i + 2);
      i = end < 0 ? src.length : end + 2;
    } else if (c === "\\") {
      if (src[i + 1] !== "\n") {
        text += src[i + 1] ?? "";
        started = quoted = true;
      }
      i += 2;
    } else if (c === "'") {
      const end = src.indexOf("'", i + 1);
      const e = end < 0 ? src.length : end;
      text += src.slice(i + 1, e);
      started = quoted = true;
      i = e + 1;
    } else if (c === '"') {
      started = quoted = true;
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === "\\" && i + 1 < src.length) {
          text += src[i + 1];
          i += 2;
        } else if (src[i] === "$" || src[i] === "`") {
          const j = skipExpansion(src, i);
          dynamic = true;
          text += src.slice(i, j);
          i = j;
        } else text += src[i++];
      }
      i++;
    } else if (c === "$" || c === "`") {
      const j = skipExpansion(src, i);
      dynamic = started = true;
      text += src.slice(i, j);
      i = j;
    } else {
      const op = OPS.find((o) => src.startsWith(o, i));
      if (!op) {
        text += c;
        started = true;
        i++;
        continue;
      }
      // `2>file`: the digits name a file descriptor, not a word.
      if ((op[0] === ">" || op[0] === "<") && started && !quoted && !dynamic && /^\d+$/.test(text)) {
        text = "";
        started = false;
      } else flush();
      toks.push({ op });
      if (op === "<<" || op === "<<-") wantDelim = op === "<<-";
      i += op.length;
    }
  }
  flush();
  return toks;
}

type Simple = { words: Word[]; writes: Word[] };

/** Simple commands in order, split at `;`, `&&`, `||`, `|`, `&`, newlines and parentheses; `writes` are its output redirections. */
function simpleCommands(toks: Tok[]): Simple[] {
  const out: Simple[] = [];
  let cur: Simple = { words: [], writes: [] };
  const end = () => {
    // `[[ a > b ]]` compares; it writes nothing.
    if (cur.words[0]?.text === "[[") cur.writes = [];
    if (cur.words.length || cur.writes.length) out.push(cur);
    cur = { words: [], writes: [] };
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (!isOp(t)) cur.words.push(t);
    else if (WRITE_REDIRECTS.has(t.op) || READ_REDIRECTS.has(t.op)) {
      const next = toks[i + 1];
      if (!next || isOp(next)) continue;
      i++;
      const dup = t.op === ">&" && /^(\d+|-)$/.test(next.text);
      if (WRITE_REDIRECTS.has(t.op) && !dup) cur.writes.push(next);
    } else end();
  }
  end();
  return out;
}

/** The arguments that are not options (all of them after `--`); `valued` options take the next word as their value. */
function positionals(args: Word[], valued: ReadonlySet<string> = NONE): Word[] {
  const out: Word[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.text === "--") return [...out, ...args.slice(i + 1)];
    if (a.text.startsWith("-") && a.text !== "-" && !a.dynamic) {
      if (valued.has(a.text)) i++;
    } else out.push(a);
  }
  return out;
}

/** The value of the first of `names` given (`-o x`, `--output x`, `--output=x`). */
function optionValue(args: Word[], names: string[]): Word | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (names.includes(a.text)) return args[i + 1];
    const long = names.find((n) => n.startsWith("--") && a.text.startsWith(n + "="));
    if (long) return { text: a.text.slice(long.length + 1), dynamic: a.dynamic };
  }
  return undefined;
}

/** Options that take a value, per command whose operands are all written. */
const OPERAND_WRITERS: Record<string, ReadonlySet<string>> = {
  rm: NONE,
  rmdir: NONE,
  unlink: NONE,
  tee: NONE,
  mkdir: new Set(["-m", "--mode"]),
  touch: new Set(["-d", "--date", "-t", "-r", "--reference"]),
  truncate: new Set(["-s", "--size", "-r", "--reference"]),
  shred: new Set(["-n", "--iterations", "-s", "--size"]),
};
/** Commands whose last operand is the destination. */
const DEST_WRITERS: ReadonlySet<string> = new Set(["cp", "mv", "install", "ln"]);
const DEST_VALUED: ReadonlySet<string> = new Set(["-m", "--mode", "-o", "--owner", "-g", "--group", "-S", "--suffix"]);
const SHELLS: ReadonlySet<string> = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

/**
 * The files and folders a Bash command plainly writes, for the mixed-pick gate: output redirections,
 * `tee`, `cp`/`mv`/`install`/`ln` destinations, `rm`/`touch`/`mkdir`/`truncate` operands, `sed -i` and
 * `perl -i` files, `dd of=`, `curl -o`, `wget -O`, `patch`, `git apply`/`am` (the repository folder),
 * `git mv`/`rm`, and the same inside `sh -c '…'` and `eval`. `cd` is followed, so a relative path is read
 * from where the command is by then; a relative path is returned relative to the folder the command
 * starts in (Claude Code's Bash keeps its folder inside the project). A path vc cannot know (one with
 * `$x` or `$(…)` in it, a `cd` to one) is left out, and so is any write it does not recognise
 * (`npm run build`, `python -c`, `find -delete`): the gate fails open, as it does on its own errors.
 */
export function bashWriteTargets(command: string, home: string | undefined = process.env.HOME): string[] {
  const targets: string[] = [];
  /** Reads `src` from `start` ("" is the starting folder, null unknown); returns the folder it ends in. */
  const walk = (src: string, start: string | null, depth: number): string | null => {
    let dir = start;
    const path = (w: Word | undefined, base: string | null = dir): string | null => {
      if (!w || w.dynamic || w.text === "" || w.text === "-") return null;
      let p = w.text;
      if (p === "~" || p.startsWith("~/")) {
        if (!home) return null;
        p = home + p.slice(1);
      } else if (p.startsWith("~")) return null;
      if (isAbsolute(p)) return p;
      return base === null ? null : join(base, p);
    };
    const push = (p: string | null) => {
      if (p !== null) targets.push(p);
    };
    const add = (...ws: (Word | undefined)[]) => ws.forEach((w) => push(path(w)));
    for (const cmd of simpleCommands(lex(src))) {
      add(...cmd.writes);
      let words = cmd.words;
      for (;;) {
        while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0].text)) words = words.slice(1);
        if (!words[0] || words[0].dynamic || !WRAPPERS.has(words[0].text)) break;
        words = words.slice(1);
        while (words[0]?.text.startsWith("-")) words = words.slice(1);
      }
      const head = words[0];
      if (!head || head.dynamic) continue;
      const name = basename(head.text);
      const args = words.slice(1);
      if (name === "cd") {
        const to = positionals(args)[0];
        dir = !to || to.text === "~" ? (home ?? null) : path(to);
      } else if (OPERAND_WRITERS[name]) {
        add(...positionals(args, OPERAND_WRITERS[name]));
      } else if (DEST_WRITERS.has(name)) {
        const into = optionValue(args, ["-t", "--target-directory"]);
        const ops = positionals(args, DEST_VALUED);
        if (into) add(into);
        else if (ops.length >= 2) add(ops.at(-1));
      } else if (name === "sed" || name === "perl") {
        if (!args.some((a) => /^-[A-Za-z]*i/.test(a.text) || a.text.startsWith("--in-place"))) continue;
        // `-e X`, `-ne X`, `-f X` give the script; without one, the first operand is the script.
        const takesScript = name === "sed" ? /^-[A-Za-z]*[ef]$/ : /^-[A-Za-z]*[eE]$/;
        let script = false;
        for (let i = 0; i < args.length; i++) {
          const t = args[i]!.text;
          if (t === "--") {
            add(...args.slice(i + 1));
            break;
          }
          if (t === "--expression" || t === "--file" || takesScript.test(t)) {
            script = true;
            i++;
          } else if (t.startsWith("--expression=") || t.startsWith("--file=")) script = true;
          else if (t.startsWith("-") && t.length > 1) continue;
          else if (script) add(args[i]);
          else script = true;
        }
      } else if (name === "dd") {
        for (const a of args) if (a.text.startsWith("of=")) add({ text: a.text.slice(3), dynamic: a.dynamic });
      } else if (name === "curl") {
        add(optionValue(args, ["-o", "--output"]));
      } else if (name === "wget") {
        add(optionValue(args, ["-O", "--output-document"]));
      } else if (name === "patch") {
        if (args.some((a) => a.text === "--dry-run")) continue;
        const out = optionValue(args, ["-o", "--output"]);
        const d = optionValue(args, ["-d", "--directory"]);
        const base = d ? path(d) : dir;
        const file = positionals(args, new Set(["-p", "-i", "--input", "-d", "--directory", "-o", "--output", "-F", "--fuzz", "-B", "-z", "-r", "-V", "-D"]))[0];
        if (out) add(out);
        else if (file) push(path(file, base));
        else if (base !== null) push(base || ".");
      } else if (name === "git") {
        let base = dir;
        let i = 0;
        for (; i < args.length && args[i]!.text.startsWith("-"); i++) {
          const t = args[i]!.text;
          if (t === "-C") base = path(args[++i], base);
          else if (t === "-c" || t === "--git-dir" || t === "--work-tree" || t === "--namespace") i++;
        }
        const sub = args[i]?.text;
        const rest = args.slice(i + 1);
        if (sub === "apply" || sub === "am") {
          const readOnly = ["--check", "--stat", "--numstat", "--summary", "--cached"];
          if (!(sub === "apply" && rest.some((a) => readOnly.includes(a.text))) && base !== null) push(base || ".");
        } else if (sub === "mv") {
          const ops = positionals(rest);
          if (ops.length >= 2) push(path(ops.at(-1), base));
        } else if (sub === "rm" && !rest.some((a) => a.text === "--cached")) {
          for (const w of positionals(rest)) push(path(w, base));
        }
      } else if (name === "eval" && depth < 3) {
        dir = walk(args.map((a) => a.text).join(" "), dir, depth + 1);
      } else if (SHELLS.has(name) && depth < 3) {
        const c = args.findIndex((a) => /^-[A-Za-z]*c[A-Za-z]*$/.test(a.text));
        const script = c >= 0 ? args[c + 1] : undefined;
        if (script) walk(script.text, dir, depth + 1);
      }
    }
    return dir;
  };
  walk(command, "", 0);
  return targets;
}
