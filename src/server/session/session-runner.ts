import { existsSync } from "node:fs";
import type { UIMessage } from "@tanstack/ai";
import { decisionLog } from "../decisions/decision-log.js";
import { findScreens } from "../screens/screen-log.js";
import type { Hub } from "./hub.js";
import type { AgentLike, SwitchTarget } from "./hub-types.js";
import type { SessionFiles } from "./session-files.js";
import { findContracts, findDecisionLines, lineage } from "./session-history.js";

/** One Claude Code session to start: where, from what, and the folder's trust answer. */
export type LaunchSpec = {
  cwd: string;
  forkOf: string | null;
  resume?: { id: string; fork: boolean } | null;
  resumeAt?: string | null;
  trusted: boolean;
  brief: string | null;
};

/** An agent the runner starts and stops. */
export type RunnerAgent = AgentLike & { start(): Promise<void> };

/** What the runner needs from the rest of vc. */
export type RunnerPorts = {
  hub: Hub;
  files: SessionFiles;
  /**
   * Builds (does not start) the agent for `spec`. Its callbacks must act only while `live()`: a switch makes the
   * agent stale. `effectiveTrust`: project settings load (a fork's folder ran in the CLI, or the user trusted it).
   */
  newAgent: (spec: LaunchSpec, effectiveTrust: boolean, live: () => boolean) => Promise<RunnerAgent>;
  /** Takes the lock on a session under that folder's artifact root; throws when another vc holds it. */
  lock: (cwd: string, sessionId: string) => () => void;
  artifactRoot: (cwd: string) => string;
  sessionCwd: (sessionId: string) => string;
  historyMessages: (sessionId: string) => Promise<UIMessage[]>;
  /** Where a rewind resumes: the message to resume at, or null to start fresh before the first one. */
  rewindAt: (target: Extract<SwitchTarget, { kind: "rewind" }>) => Promise<string | null>;
  /** The session moved to another folder: `vc show` from there should find this app. */
  moved: (cwd: string) => void;
  stopping: () => boolean;
};

/** What a switch needs to know about the running session, read before deciding. */
export type SwitchFacts = {
  here: string;
  current: string | null;
  lockedId: string | null;
  runningTrusted: boolean;
  trustOf: (cwd: string) => boolean | undefined;
  rewindAt?: string | null;
  fork?: { cwd: string; exists: boolean; history: UIMessage[] };
};

/** The session a switch starts. */
export type NextSession = {
  cwd: string;
  forkOf: string | null;
  resume?: { id: string; fork: false };
  resumeAt?: string | null;
  /** null: ask the user. */
  trusted: boolean | null;
  history: UIMessage[];
  /** `keep`: the current lock stays (the same conversation). Otherwise the lock moves to `on`; null holds none. */
  lock: "keep" | { on: string | null };
  /** Absent: the new-session notice, which depends on the trust answer. */
  notice?: string;
  /** The session Back returns to from now on; absent keeps it. */
  origin?: string;
};

const short = (id: string) => id.slice(0, 8);

/** What each kind of switch starts. Throws when the switch cannot happen. */
export function nextSession(target: SwitchTarget, f: SwitchFacts): NextSession {
  switch (target.kind) {
    case "resume":
      // The same session again, in place: hold its lock (this run may hold it already).
      return {
        cwd: f.here,
        forkOf: null,
        resume: { id: target.sessionId, fork: false },
        trusted: f.runningTrusted,
        history: target.before,
        lock: f.lockedId === target.sessionId ? "keep" : { on: target.sessionId },
        notice: `Resumed session ${short(target.sessionId)} in place.`,
      };
    case "rewind": {
      const at = f.rewindAt ?? null;
      const quoted = target.text.length > 60 ? target.text.slice(0, 60) + "…" : target.text;
      return {
        cwd: f.here,
        // Nothing before the first message: a fresh session in the same folder.
        forkOf: at ? target.sessionId : null,
        resumeAt: at,
        trusted: at ? true : (f.trustOf(f.here) ?? true),
        history: target.before,
        lock: "keep",
        notice: `Rewound to before “${quoted}”. The conversation after it stays in session ${short(target.sessionId)} (History).`,
      };
    }
    case "fork": {
      if (target.sessionId === f.current) throw new Error("That is the session you are in.");
      if (!f.fork?.exists) throw new Error(`That session's folder no longer exists: ${f.fork?.cwd ?? "unknown"}`);
      // As with `vc --fork`: Claude Code already ran in that folder, so its settings are trusted.
      return {
        cwd: f.fork.cwd,
        forkOf: target.sessionId,
        trusted: true,
        history: f.fork.history,
        lock: { on: target.sessionId },
        notice: `Continuing session ${short(target.sessionId)} as a copy. Its original transcript is left as it was.`,
        origin: target.sessionId,
      };
    }
    case "new":
      return { cwd: f.here, forkOf: null, trusted: f.trustOf(f.here) ?? null, history: [], lock: { on: null } };
  }
}

/**
 * Runs one Claude Code session at a time for the app: starts the first, switches to another (fork, new,
 * rewind, resume), and brings back what an earlier vc run left for a session. Owns the agent, the session
 * lock, the trust answer per folder and the generation that makes a replaced agent's events stale.
 */
export class SessionRunner {
  agent: RunnerAgent | null = null;
  private generation = 0;
  private switching = false;
  private readonly trustByCwd = new Map<string, boolean>();
  /** The trust the running session started with: a resume in place keeps it. */
  private runningTrusted = false;
  private lockedId: string | null;
  private releaseLock: () => void;

  constructor(
    private readonly ports: RunnerPorts,
    /** The lock taken before the app started (vc --fork, --continue). */
    lock: { id: string; release: () => void } | null = null,
  ) {
    this.lockedId = lock?.id ?? null;
    this.releaseLock = lock?.release ?? (() => {});
  }

  /** Lets go of the session lock (the app is stopping). */
  release(): void {
    this.releaseLock();
    this.releaseLock = () => {};
  }

  /** Starts the run's first session. `trusted` null asks the user. */
  async start(first: { cwd: string; forkOf: string | null; resumeId: string | null; trusted: boolean | null; brief: string | null }): Promise<void> {
    const { hub } = this.ports;
    const from = first.forkOf ?? first.resumeId;
    if (from) this.restore(from, first.cwd);
    const trusted = first.trusted ?? (await hub.cards.askTrust(first.cwd));
    if (this.ports.stopping()) return;
    if (first.resumeId) {
      this.trustByCwd.set(first.cwd, trusted);
      hub.notice(`Resumed session ${short(first.resumeId)} in place.`);
    } else if (!first.forkOf) {
      this.trustByCwd.set(first.cwd, trusted);
      hub.notice(trusted ? "Loaded this folder's project settings." : "Running with your user settings only.");
    }
    await this.launch({ cwd: first.cwd, forkOf: first.forkOf, resume: first.resumeId ? { id: first.resumeId, fork: false } : null, trusted, brief: first.brief });
  }

  /** Stops the current agent and starts the chosen session. */
  async switchTo(target: SwitchTarget): Promise<void> {
    const { hub } = this.ports;
    if (this.ports.stopping()) throw new Error("The app is stopping.");
    if (this.switching) throw new Error("Already switching sessions.");
    this.switching = true;
    try {
      const next = nextSession(target, await this.facts(target));
      const release = next.lock === "keep" ? null : next.lock.on ? this.ports.lock(next.cwd, next.lock.on) : () => {};
      this.generation++;
      const old = this.agent;
      this.agent = null;
      if (old) {
        await old.interrupt().catch(() => undefined);
        old.close();
      }
      if (release && next.lock !== "keep") {
        this.releaseLock();
        this.releaseLock = release;
        this.lockedId = next.lock.on;
      }
      const resumeId = next.resume?.id ?? null;
      const { returnTo, origin } = hub.context;
      hub.reset({ cwd: next.cwd, forkOf: next.forkOf, sessionId: resumeId, returnTo, origin: next.origin ?? origin, ...(resumeId ? { resumed: true } : {}) }, next.history);
      // A fork from History may be another repo's session: vc show from there finds this app.
      this.ports.moved(next.cwd);
      // A fork or an in-place Resume continues that session: its screens come back, a waiting one waits again.
      if (target.kind === "fork" || target.kind === "resume") this.restore(target.sessionId, next.cwd);
      let trust = next.trusted;
      if (trust === null) {
        trust = await hub.cards.askTrust(next.cwd);
        this.trustByCwd.set(next.cwd, trust);
      }
      if (this.ports.stopping()) return;
      hub.notice(next.notice ?? (trust ? "New session. Loaded this folder's project settings." : "New session. Running with your user settings only."));
      void this.launch({ cwd: next.cwd, forkOf: next.forkOf, resume: next.resume ?? null, resumeAt: next.resumeAt, trusted: trust, brief: null }).catch((e) => {
        hub.notice(`Claude Code did not start: ${(e as Error).message}`);
      });
    } finally {
      this.switching = false;
    }
  }

  /**
   * Picks up a session vc ran before (fork, Resume, --continue): its screens, the latest build contract
   * per mockup, and its decisions, through every session it continues in turn.
   */
  restore(sessionId: string, cwd: string): void {
    const { hub, files } = this.ports;
    const roots = [this.ports.artifactRoot(cwd), files.root];
    hub.continueFrom(sessionId);
    try {
      hub.restoreScreens(findScreens(roots, sessionId));
    } catch (e) {
      process.stderr.write(`vc: could not bring back screens: ${(e as Error).message}\n`);
    }
    try {
      const chain = new Set(lineage(roots, sessionId));
      hub.contracts.load(findContracts(roots, chain));
      decisionLog(files).continue({ lineage: chain, inherited: findDecisionLines(roots, chain, files.dir) });
    } catch (e) {
      process.stderr.write(`vc: could not bring back contracts and decisions: ${(e as Error).message}\n`);
    }
  }

  private async launch(spec: LaunchSpec): Promise<void> {
    const gen = ++this.generation;
    const live = () => gen === this.generation && !this.ports.stopping();
    // Project settings are loaded for a fork (its folder ran in the CLI) and when the user trusted the folder.
    const effectiveTrust = Boolean(spec.forkOf || spec.resume?.fork) || spec.trusted;
    this.runningTrusted = effectiveTrust;
    const a = await this.ports.newAgent(spec, effectiveTrust, live);
    this.agent = a;
    await a.start();
  }

  private async facts(target: SwitchTarget): Promise<SwitchFacts> {
    const { hub } = this.ports;
    const base: SwitchFacts = { here: hub.context.cwd, current: hub.context.sessionId, lockedId: this.lockedId, runningTrusted: this.runningTrusted, trustOf: (c) => this.trustByCwd.get(c) };
    if (target.kind === "rewind") return { ...base, rewindAt: await this.ports.rewindAt(target) };
    if (target.kind !== "fork" || target.sessionId === base.current) return base;
    const cwd = this.ports.sessionCwd(target.sessionId);
    const exists = existsSync(cwd);
    let history: UIMessage[] = [];
    try {
      if (exists) history = await this.ports.historyMessages(target.sessionId);
    } catch {
      // The fork still carries the whole conversation; only the visible history is missing.
    }
    return { ...base, fork: { cwd, exists, history } };
  }
}
