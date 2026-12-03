import { useEffect, useRef } from "react";
import type { Card } from "../../server/protocol";
import type { State } from "./state";

/** What the user opted into beyond the title count. Both start off. */
export type AlertSettings = { notify: boolean; sound: boolean };

export const ALERTS_KEY = "vc.alerts";
const ALERTS_OFF: AlertSettings = { notify: false, sound: false };

export function loadAlerts(): AlertSettings {
  try {
    const v = JSON.parse(localStorage.getItem(ALERTS_KEY) ?? "null") as Partial<AlertSettings> | null;
    return { notify: v?.notify === true, sound: v?.sound === true };
  } catch {
    return ALERTS_OFF;
  }
}

export function saveAlerts(a: AlertSettings): void {
  try {
    localStorage.setItem(ALERTS_KEY, JSON.stringify(a));
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

type Reason = Card["kind"] | "screen" | "done" | "error";

/** Most urgent first: a batch of events is announced by its most urgent one. */
const REASONS: Reason[] = ["approval", "question", "trust", "screen", "error", "done"];
const TEXT: Record<Reason, string> = {
  approval: "Claude is waiting for your approval.",
  question: "Claude has a question for you.",
  trust: "Choose whether to trust this folder's settings.",
  screen: "A screen is waiting for you.",
  error: "Something went wrong.",
  done: "Claude finished.",
};

const PREFIX = /^\(\d+\) /;

/** The page title with a "(n) " prefix for n pending events, or without one for 0. */
export function titleWith(count: number, title: string): string {
  const base = title.replace(PREFIX, "");
  return count > 0 ? `(${count}) ${base}` : base;
}

export function notificationsSupported(): boolean {
  return typeof Notification === "function";
}

function showNotification(body: string): void {
  if (!notificationsSupported() || Notification.permission !== "granted") return;
  try {
    const n = new Notification("Visual Companion", { body, tag: "vc-attention" });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Some browsers only allow notifications from a service worker: the title and the tone still work.
  }
}

type AudioCtor = new () => AudioContext;

export function newAudioContext(): AudioContext | null {
  const g = globalThis as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (typeof Ctor !== "function") return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

/** A short soft two-note chime. No asset: an oscillator through a gain envelope. */
export function playTone(ctx: AudioContext): void {
  try {
    void ctx.resume?.()?.catch?.(() => {});
    const t = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    gain.connect(ctx.destination);
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.setValueAtTime(1320, t + 0.12);
    osc.connect(gain);
    osc.start(t);
    osc.stop(t + 0.4);
  } catch {
    // Audio blocked or not available: the title still counts.
  }
}

/** At most one tone in this window, however many events arrive. */
const TONE_GAP_MS = 1500;

type Seen = { hellos: number; cards: Set<string>; screens: Set<string>; busy: boolean; error: string | null };

/**
 * Tells the user, while the tab is hidden, that Claude needs them: a new card, a new screen,
 * a turn that ended, or an error. The tab title gets a "(n) " count, cleared when the tab is shown again;
 * a notification and a tone follow if the user opted in (see AlertsToggle).
 *
 * Every hello (first connect, reconnect, session switch) reseeds what was seen, so state the server
 * replays never alerts. `ready` stays false until the first hello.
 */
export function useAttention(state: State, ready: boolean): void {
  const seen = useRef<Seen>({ hellos: -1, cards: new Set(), screens: new Set(), busy: false, error: null });
  const pending = useRef(0);
  const audio = useRef<AudioContext | null>(null);
  const lastTone = useRef(0);

  useEffect(() => {
    const r = seen.current;
    const reasons = new Set<Reason>();
    let count = 0;

    if (state.hellos !== r.hellos) {
      r.hellos = state.hellos;
      r.cards = new Set(state.cards.map((c) => c.id));
      r.screens = new Set(state.screens.map((s) => s.id));
      if (state.screen) r.screens.add(state.screen.id);
      r.busy = state.busy;
      r.error = state.error;
      return;
    }

    for (const c of state.cards) {
      if (r.cards.has(c.id)) continue;
      r.cards.add(c.id);
      reasons.add(c.kind);
      count += 1;
    }
    if (state.screen && !r.screens.has(state.screen.id)) {
      r.screens.add(state.screen.id);
      reasons.add("screen");
      count += 1;
    }
    for (const s of state.screens) r.screens.add(s.id);
    // A stop or a handover also clears busy: that is not a finished turn.
    if (r.busy && !state.busy && !state.stopped) {
      reasons.add("done");
      count += 1;
    }
    r.busy = state.busy;
    if (state.error && state.error !== r.error) {
      reasons.add("error");
      count += 1;
    }
    r.error = state.error;

    if (!ready || !count || !document.hidden) return;
    pending.current += count;
    document.title = titleWith(pending.current, document.title);

    const settings = loadAlerts();
    const top = REASONS.find((x) => reasons.has(x))!;
    if (settings.notify) showNotification(top === "error" && state.error ? state.error : TEXT[top]);
    if (settings.sound && Date.now() - lastTone.current >= TONE_GAP_MS) {
      audio.current ??= newAudioContext();
      if (audio.current) {
        lastTone.current = Date.now();
        playTone(audio.current);
      }
    }
  }, [state, ready]);

  useEffect(() => {
    const onVisible = () => {
      if (document.hidden) return;
      pending.current = 0;
      document.title = titleWith(0, document.title);
    };
    // Browsers start audio only after a user gesture: make the context then, so a later tone can play.
    const prime = () => {
      if (!loadAlerts().sound) return;
      audio.current ??= newAudioContext();
      void audio.current?.resume?.()?.catch?.(() => {});
    };
    document.addEventListener("visibilitychange", onVisible);
    document.addEventListener("pointerdown", prime, true);
    document.addEventListener("keydown", prime, true);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("pointerdown", prime, true);
      document.removeEventListener("keydown", prime, true);
    };
  }, []);
}
