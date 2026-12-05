# Real-session checks for the E2 spike

These checks cover what the spike could not run in its container: real MCP Apps hosts. The go verdict in `implementation_plan-vc-phase-e2-spike.md` rests on the reference host (basic-host), which `scripts/spike/run-host.ts` drives headless. Here you check the same card in **Claude desktop** and **VS Code** on your machine. They are not run yet; nothing below has been tried in either host.

What to find out, per host:

- Does the card render, with vc's runtime working inside the host's sandbox?
- Does the answer reach Claude: as a `ui/message` (`wait: false`) and as the result of a waiting call (`wait: true`)?
- How long will the host hold a waiting call, and what happens after (the reference host gives up at 60 s)?

It takes about 30 minutes per host and a few short model turns.

## Setup (10 minutes, once)

1. Check out the spike branch and build vc and the spike:
   ```bash
   cd ~/path/to/visual-companion
   git fetch origin claude/vc-e2-spike && git checkout claude/vc-e2-spike
   npm ci && npm run build
   (cd scripts/spike && npm install)
   npx tsx scripts/spike/build.ts
   ```
2. Check the server answers over stdio. This lists its tools and exits; no host involved:
   ```bash
   printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
     | node_modules/.bin/tsx scripts/spike/vc-mcp-app.ts 2>/dev/null | tail -1 | head -c 300; echo
   ```
   You should see `show_card`, `submit_card` and `show_surface_card`. That is **Check 0**.
3. Write the two test cards to files Claude can read:
   ```bash
   node_modules/.bin/tsx -e 'import("./tests/e2e/debug-screens.ts").then(m => require("node:fs").writeFileSync("/tmp/vc-hypotheses.html", m.HYPOTHESES))'
   node_modules/.bin/tsx -e 'import("./scripts/spike/hypotheses-a2ui.ts").then(m => require("node:fs").writeFileSync("/tmp/vc-hypotheses-a2ui.json", JSON.stringify(m.HYPOTHESES_A2UI)))'
   ls -la /tmp/vc-hypotheses.html /tmp/vc-hypotheses-a2ui.json
   ```
   On Windows use a folder of your own instead of `/tmp`, here and in the prompts below.

In the steps below, `<repo>` is the absolute path of your checkout.

## Host A: Claude desktop

Add the server to Claude desktop's config (Settings → Developer → Edit Config opens it; on macOS it is `~/Library/Application Support/Claude/claude_desktop_config.json`), then restart Claude desktop:

```json
{
  "mcpServers": {
    "vc-spike": {
      "command": "<repo>/node_modules/.bin/tsx",
      "args": ["<repo>/scripts/spike/vc-mcp-app.ts"]
    }
  }
}
```

On Windows the command is `<repo>\\node_modules\\.bin\\tsx.cmd`.

## Host B: VS Code

In a VS Code workspace (any folder), create `.vscode/mcp.json`, start the server from the file's **Start** link (or the MCP: List Servers command), and use Copilot Chat in Agent mode:

```json
{
  "servers": {
    "vc-spike": {
      "type": "stdio",
      "command": "<repo>/node_modules/.bin/tsx",
      "args": ["<repo>/scripts/spike/vc-mcp-app.ts"]
    }
  }
}
```

## Checks (run each in both hosts)

### Check 1: tools and visibility

Ask: *"Which tools does the vc-spike server give you?"*

- ✅ It names `show_card` and `show_surface_card`, and **not** `submit_card` (that one is `visibility: ["app"]`; the spec says a host "MUST NOT include" it in the agent's tool list).
- ⚠️ It also names `submit_card`: note it. The server accepts only a well-formed result, so this is not a hole, but it is a host difference E2 must handle.

### Check 2: the card renders, `wait: false`

Ask: *"Read /tmp/vc-hypotheses.html and call show_card with its full contents as html, title debug-cart-total-hypotheses.html and wait false. Then stop and wait for my answer."*

- The tool returns `{"status":"shown",...}` at once.
- The card shows inline: a blue recommendation box, three cards h1–h3, each with two sliders, three verdict boxes and a note; a bar at the bottom with a note field, Comment, Draw and **Send to Claude**.
- Take a screenshot of the card for the PR.

Then, in the card: click **Probe** on h1, **Rule out** on h2, type `e3 is 0, not a string` in h2's note, drag h3's Likelihood to 2. Click **Comment**, click h3's heading, type `Ask the user which cart they saw`, click **Comment** again. Click **Send to Claude**.

- ✅ A user message arrives in the chat that starts `Answer to the card "debug-cart-total-hypotheses.html":` with JSON holding `"choices": ["h1-probe", "h2-ruleout"]`, `"h2-note": "e3 is 0, not a string"`, `"h3-likelihood": 2`, `"recommended": ["h1-probe"]`, `"confidence": "high"` and one comment with `"selector": "#h3 > h3"`. Claude answers it.
- ⚠️ The host asks you to approve the message first (the spec allows it: "Host MAY request user consent"): note the wording.
- ❌ Nothing arrives, or the card shows `Not sent: …`: copy that text.

### Check 3: a waiting call, answered quickly

Ask: *"Call show_card again with the same html and title debug-cart-total-hypotheses-v2.html, with wait true (the default)."* Make the same clicks and press **Send** within 30 seconds.

- ✅ The tool call ends with `{"status":"sent","file":"debug-cart-total-hypotheses-v2.html","result":{...}}`, the same fields as in Check 2, and Claude carries on from it. No extra chat message appears.
- ❌ The card never shows until the call ends, or the call ends with an error: copy it.

### Check 4: a waiting call, answered late

As Check 3, with title `slow.html`, but wait **3 minutes** before you press **Send**. Note the time the host shows an error or a cancelled call, if it does.

- Record: how long the host held the call (or "still open after 3 min"), and what the card's status line says (`The call ended; Send goes to the chat.` means the host cancelled the call and told the card).
- ✅ If the call was cancelled: after Send the answer still arrives as a user message, as in Check 2.
- ❌ The answer is lost (no tool result and no message): note it. E2 then must not wait at all in this host.

### Check 5: comments, drawing and keys

In any card from above (before Send): press **D** (or click **Draw**), drag a box around h2's verdict boxes, type `too many choices` in the box's note, press **D** again. Press **C** and comment on h1's Probe line.

- ✅ The footer line says `… 1 drawing … 2 comments`, and after Send the JSON has a `drawings` entry with the note and `elements`, but no `image` (expected: the spike cannot crop).
- Note where the comment list shows: at the top of the card even when you have scrolled down is the known degraded look (`implementation_plan-vc-phase-e2-spike.md`, S3).

### Check 6: theme and size

Switch the host to dark mode with the card on screen.

- Expected and known: the card stays light (the spike maps no host theme). Note whether it is readable inside the dark host.
- Note whether the card's frame grows to the card's full height or scrolls inside a fixed height.

### Check 7 (optional): the A2UI card

Ask: *"Read /tmp/vc-hypotheses-a2ui.json and call show_surface_card with title Hypotheses and those messages."* Pick **Probe** on h1, **Rule out** on h2, type a note on h2, press **Send to Claude**.

- ✅ A user message arrives: `The user pressed "submit" (component send) on the surface "Hypotheses" …` with the three cards' values as JSON.
- Note how long the card takes to appear (its resource is 862 kB) and anything that looks broken.

## Results

| Check | Claude desktop (✅ / ⚠️ / ❌) | VS Code (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- | --- |
| 0. stdio tools listed | | | |
| 1. submit_card hidden from the model | | | |
| 2. card renders; Send as ui/message reaches Claude | | | |
| 2. consent prompt for the message? (yes / no) | | | |
| 3. waiting call answered in 30 s | | | |
| 4. how long a waiting call is held | | | |
| 4. late answer still reaches Claude | | | |
| 5. drawing and comments come back | | | |
| 6. dark host: readable? frame height | | | |
| 7. A2UI card (optional) | | | |

Paste the table back with any copied error text and the screenshots. Check 2 decides whether E2 can ship in that host at all; Check 4 sets E2's default for `wait` (the plan's E2 outline, step 6).
