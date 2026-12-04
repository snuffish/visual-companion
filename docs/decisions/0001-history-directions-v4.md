# 0001. history-directions-v4

- **Status:** Approved
- **Date:** 2026-12-04
- **Mockup:** `history-directions-v4.html` (contract version 1)
- **Build approved at:** `aa47e46153dd`
- **Claude Code session:** `9a9f8cbf-60e8-4f9f-af2e-a6b1705acd38`

## Decision

- **Picked:** Time first, C's search, A's switch (`b`)
- **Recommended:** Time first, C's search, A's switch (`b`) (followed)

## What was built

| Region | Label | Look | Content | Lines | Replaces |
| --- | --- | --- | --- | --- | --- |
| List · search row | Search titles, folders, branches, chats | dark filled input (#2c2c2e, grey border), placeholder text | Typing filters at once; 2+ characters also searches conversations | 1 | placeholder 'Search sessions, folders, branches, conversations…' |
| List · search row | ＋ | blue filled, icon only (departure: btn-blue with no text); tooltip 'New session in <folder>' | Starts a new session in the current folder | 1 | dashed '＋ New session in <folder>' row under the search |
| List · search row | ✕ | ghost outline, icon only | Closes History (unchanged) | 1 | nothing (kept) |
| List · folder row | All folders ▾ | dark filled select (#2c2c2e), text, slim row under the search | Options: All folders, then each folder by name; opens on All folders | 1 | folder group headers that printed the full path |
| List · groups | Today · This week · Older | uppercase 11px grey header with ▾/▸; count pill when folded | Sessions grouped by time; Older starts folded; every group opens during a search | 1 | grouping by folder (groupByFolder) |
| List · session row | <title> <3 h ago> | title 13px one line; time 11px grey, right-aligned; this session's title light blue | Time uses ago(): 'just now', '3 min ago', '3 h ago', '4 d ago', date | 1 | time inside the meta line |
| List · session row | [folder] branch · ● this session | folder chip mono 10px (departure: new chip; blue for this folder); green dot for this session | Chip hidden when the menu shows one folder | 1 | '3 h ago · branch · this session' meta line |
| List · session row | …words in context… | 11px italic grey, one line | Shown under a conversation match (unchanged) | 1 | nothing (kept) |
| List · session row | (selected row) | blue tint background + blue border (unchanged) | – | 0 | nothing (kept) |
| List · bottom bar | / search ↑↓ pick ←→ fold ↵ open ↵↵ continue esc close | departure: new bar; kbd chips mono 10px, grey text, top border | Wraps to two lines if the list is narrow | 1 | nothing (new) |
| List · keyboard | ← → ↑ ↓ Esc | behaviour only | ← on a session folds its group and focuses the header; → on a folded header unfolds and focuses its first session; ↑↓ walk headers and sessions; Esc clears a typed search, a second Esc closes | 0 | Esc always closing; ↑↓ over sessions only |
| Preview · header | <title> / [folder] branch · 3 h ago | title 14px bold; meta 11px grey with folder chip | – | 2 | meta with the full cwd path |
| Preview · header | Talk only \| All | departure: new segmented control, outline, active segment filled #3a3a3c | Talk only shows user messages and assistant text; All shows today's rendering with tool runs folded. Starts on Talk only; last choice remembered in this browser | 1 | nothing (new) |
| Preview · header | Fork and continue | blue filled, text; 'Forking…' and dimmed while switching | Disabled for this session | 1 | 'Continue here' / 'Switching…' |
| Preview · note | The original stays; this chat stops and stays in History. | 11px grey, one line, bottom border | – | 1 | two-sentence 'Continues a copy of this session in …' note |
| Preview · conversation | (messages) | chat bubbles as in the main chat (unchanged) | Opens at the end | 0 | nothing (kept) |
| States | Loading sessions… | 12px grey text in the list | – | 1 | nothing (kept) |
| States | Pick a session to read it here. Nothing starts until you press Fork and continue. / ↑↓ to pick, ↵↵ to fork it. | 12px grey text in the preview | – | 2 | '…until you press Continue here.' |
| States | No sessions match “<query>”. / Esc clears the search. — or — No past sessions yet. | 12px grey text in the list | – | 2 | 'No sessions match.' |
| States | Searching conversations… | 11px grey line under the folder row | – | 1 | nothing (kept) |
| States | Could not load this conversation. Its file may have moved. [Try again] | departure: red-tinted box (#ff453a border/tint) with a ghost 'Try again' button | Shown when an error arrives while a preview is pending | 1 | 'Loading conversation…' forever |
| States | Loading conversation… / This session has no messages to show. | 12px grey text in the preview | – | 1 | nothing (kept) |
| States | Only tool calls in this session. Switch to All to see them. | 12px grey text in the preview | – | 1 | nothing (new) |
| States | (app error toast) | the app's existing toast | Fork button comes back enabled | 0 | nothing (kept) |

_Written by Visual Companion when the build was approved against the mockup._
