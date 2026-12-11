import type { ScreenCard } from "../../shared/protocol";
import { earlierVersion, versionOf } from "../../shared/screen-versions";

/**
 * One topic: a screen and its later versions, oldest first. `number` is its place in first-shown order
 * (from 1), the number the strip, the stage caption and the finder share; `name` is the first version's stem.
 */
export type Topic = { number: number; name: string; versions: ScreenCard[] };

/** What the strip marks on a screen: waiting in the inbox, sent, or nothing (superseded, cancelled, restored). */
export type ScreenMark = "waiting" | "sent" | "none";

/** `3` → `03`: how topic numbers and counts show, in the pane, the strip, the finder and the phone bar. */
export const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Groups every screen shown into topics, in first-shown order. A card joins the topic of an earlier card
 * with the same file; else the topic of the earlier version it replaces (`earlierVersion`, the rule
 * Compare and the server use, so restored cards without `replaces` group by their `-vN` name); else it
 * starts a topic.
 */
export function topicsOf(screens: ScreenCard[]): Topic[] {
  const topics: Topic[] = [];
  const byFile = new Map<string, Topic>();
  const files: string[] = [];
  for (const card of screens) {
    let topic = byFile.get(card.file);
    if (!topic) {
      const earlier = earlierVersion(files, card.file, card.replaces);
      topic = earlier ? byFile.get(earlier) : undefined;
    }
    if (!topic) {
      topic = { number: topics.length + 1, name: versionOf(card.file).stem, versions: [] };
      topics.push(topic);
    }
    topic.versions.push(card);
    byFile.set(card.file, topic);
    files.push(card.file);
  }
  return topics;
}

/** The topic holding screen `id`, and the screen's version number in it (from 1). */
export function topicOf(topics: Topic[], id: string | null | undefined): { topic: Topic; version: number } | null {
  if (!id) return null;
  for (const topic of topics) {
    const at = topic.versions.findIndex((v) => v.id === id);
    if (at >= 0) return { topic, version: at + 1 };
  }
  return null;
}

export const latest = (topic: Topic): ScreenCard => topic.versions[topic.versions.length - 1]!;

/** The screen a step or a click on the topic opens: its newest waiting version, else its latest. */
export function openTarget(topic: Topic, inbox: ScreenCard[]): ScreenCard {
  const waiting = new Set(inbox.map((c) => c.id));
  for (let i = topic.versions.length - 1; i >= 0; i--) if (waiting.has(topic.versions[i]!.id)) return topic.versions[i]!;
  return latest(topic);
}

export function stateOf(card: ScreenCard, inbox: ScreenCard[]): ScreenMark {
  if (inbox.some((c) => c.id === card.id)) return "waiting";
  return card.outcome?.status === "sent" ? "sent" : "none";
}

/** A topic's mark for its strip frame: waiting when any version waits, else the target version's mark. */
export function topicState(topic: Topic, inbox: ScreenCard[]): ScreenMark {
  return stateOf(openTarget(topic, inbox), inbox);
}
