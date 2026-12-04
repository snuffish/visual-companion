# Real-session checks for D4–D7

These four checks are what the unit and e2e tests could not cover: they need a real Claude model behind vc. Run them once on your machine and note the result of each in the table at the end. It takes about 15–20 minutes and a few cents of usage.

## Setup (5 minutes)

1. Update and rebuild vc:
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   ```
   `vc doctor` should show no ✗.
2. Make a throwaway repository, so the test screens stay out of real work:
   ```bash
   mkdir -p /tmp/vc-checks && cd /tmp/vc-checks && git init -q && git commit -q --allow-empty -m start && vc
   ```
   Answer the Trust card either way.
3. Keep a second terminal on the session's folder. It is the newest folder here:
   ```bash
   cd ~/.cache/agent-artifacts/vc-checks/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```
   You will read `screens.jsonl`, `events` and `results.jsonl` from it.
4. On the first Bash approval card, press **Always**, so the sleeps below don't stop at a card each time.

Type each prompt below into vc's message box exactly as written.

---

## Check 1: a subagent's screen lands in the Inbox, tagged

**Prompt:**

> First show me a small screen with `show_screen`, file `main-board.html`, `wait: false`, one line of text: "Main's board". Then start one general-purpose subagent in the foreground with the description "Pick a header" and the name header-scout. Tell it to call `mcp__vc__show_screen` itself with file `sub-pick.html`: two options, A "Plain" and B "Split", B marked recommended, then wait for my answer and report what I picked. Don't show that screen yourself.

**What to look for:**
- An **Inbox 2** button appears in the screen header.
- Opening it (click it, or press I) lists `main-board.html` tagged **Main** and `sub-pick.html` tagged **Pick a header**.
- Pick A in `sub-pick.html` and press Send. The subagent reports "A" and the main turn goes on.
- In the second terminal, `grep sub-pick screens.jsonl` shows `"asker":"subagent"`.

**Outcomes:**
- ✅ Tagged with the subagent's description, and its result comes back to it.
- ❌ Tagged **Main**: vc did not learn who asked (the stream's `agent_id` and `canUseTool`'s `agentID` both missed). Save the session id (`vc` prints it on exit) and the `screens.jsonl` line.
- ⚠️ The subagent says it has no `show_screen` tool: that subagent type does not get vc's tools. Note which type it was.

---

## Check 2: Stop on a foreground subagent leaves the turn running

**Prompt:**

> Start one general-purpose subagent in the foreground (not in the background) with the description "Slow counter" and the name slow-counter. Tell it to run `sleep 20` in Bash five times, one at a time, saying "tick N" after each. When the subagent has returned, whatever happened to it, write MAIN CONTINUED in the chat.

**What to do:** after the first "tick", press **■ Stop** in the bar above the message box. Do not press the main Stop.

**What to look for:**
- The subagent's dot turns grey and the viewer says **Stopped**.
- Claude goes on in the same turn and writes **MAIN CONTINUED**. It may say first that the subagent was stopped.
- `grep subagent-stop events` shows one line.

**Outcomes:**
- ✅ The subagent stops and the turn writes MAIN CONTINUED.
- ❌ A red toast "Could not stop the subagent: …": copy its text.
- ❌ The subagent keeps ticking: a foreground subagent needs to go to the background first (`backgroundTasks`). That is the planned fix.
- ❌ The whole turn ends, with no MAIN CONTINUED.

**2b (optional, 3 minutes):** the same prompt, but "in the background". Once the turn has ended and the bar still shows it running, press ■ Stop. Expect Stopped. Then run it once more and press the **main** Stop while the subagent runs. With `perTaskStopAffordance` on, the background subagent should keep running.

---

## Check 3: a note reaches Claude and is relayed with SendMessage

**Prompt:**

> Start one general-purpose subagent in the background with the description "Note taker" and the name note-taker. Tell it to run `sleep 15` in Bash four times, one at a time, saying what it is doing after each, and at the end to report the code word it was given, or "no word" if it got none. Then end your turn.

**What to do:** while it runs, click the bar to open the viewer and select Note taker. Hover a step and press 📌 to pin it. In the note box type the line below, then press Send to Claude (or Ctrl/Cmd+Enter):

> Tell note-taker that the code word is PELICAN.

**What to look for:**
- A user message in the chat that starts "About subagent general-purpose · Note taker (task …, name note-taker): Tell note-taker…", with the pinned step quoted under it.
- Claude calls **SendMessage** to `note-taker`, a tool line in the chat.
- The subagent's final report says **PELICAN**.
- `grep subagent-note events` shows `chars` and `pins`, with no text.

**Outcomes:**
- ✅ Relayed, and the subagent reports PELICAN.
- ⚠️ Claude does not relay it and answers itself: the note's wording may need to be firmer. Copy Claude's reply.
- ❌ SendMessage fails because the name is not found: copy the error. The note uses the task id when no name was given; check whether that id works.

**3b, a note in the middle of a turn (2 minutes):** run Check 2's prompt again (foreground, no Stop). While the ticks run, send a note on Slow counter: "Write NOTE SEEN in the chat as soon as you read this." Note when **NOTE SEEN** appears: before **MAIN CONTINUED** (the note was read inside the turn), or only after the turn ended (it waited as a queued message). Both are acceptable; write down which one happened.

---

## Check 4: Claude asks only where it is unsure

**4a, high confidence. Prompt:**

> We're adding a "Copy link" button next to Share in the toolbar of a small web app. Decide whatever is obvious yourself, show me a screen only for what you're really unsure about, and don't write any code: just tell me your plan.

**Look for:** most likely no screen. The chat says which defaults Claude took (icon, label, placement) and that you can override them. A screen with a high-confidence recommendation counts as a miss.

**4b, low confidence. Prompt:**

> For a settings area with about 25 options in 6 groups, I genuinely don't know whether a sidebar, tabs or one long scrolling page is best. Show me the three options.

**Look for:**
- A screen with a recommendation. `grep -o 'data-confidence="[a-z]*"' ~/.cache/agent-artifacts/vc-checks/.visual-companion/*/content/*.html` should show `medium` or `low`.
- Press Accept recommended (Shift+R) if it is offered, or pick one and Send. `tail -1 results.jsonl` should contain `"confidence"`, and `decisions.md` should read "Recommended: … (confidence medium; …)" or "(confidence low; …)".

**Outcomes:**
- ✅ 4a has no screen and lists its defaults; 4b has a screen marked medium or low.
- ❌ No `data-confidence` on 4b's screen: the prompt rule is not followed. Copy the screen's HTML.

---

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 1. Subagent screen tagged | | |
| 2. Stop a foreground subagent | | |
| 2b. Background Stop, main Stop spares it | | |
| 3. Note relayed with SendMessage | | |
| 3b. Note mid-turn: before or after the turn ended | | |
| 4a. High confidence: no screen | | |
| 4b. Low/medium: marked screen | | |

Paste the table back to me with any copied errors. Each ❌ has a known next step: Check 1 points at the asker lookup, Check 2 at `backgroundTasks` first, Check 3 at the note's wording, and Check 4 at `prompt.md`.
