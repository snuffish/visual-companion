# Real-session checks for E2: vc cards in Claude desktop and VS Code

These checks cover what vc's tests cannot run: real MCP Apps hosts. The E2 spike's go verdict (`implementation_plan-vc-phase-e2-spike.md`) rests on the reference host (basic-host), and `tests/e2e/mcp-app.e2e.ts` runs `vc mcp`'s card in a minimal test host. Here you check the same card in **Claude desktop** and **VS Code** on your machine, with `vc mcp` (E2 step 1). Nothing below has been tried in either host yet.

What to find out, per host:

- Does the host say it renders MCP Apps, and does the card render with vc's runtime working inside its sandbox?
- Does the answer reach Claude as a chat message (`ui/message`)?

`wait: true` is removed (E2.6), so Checks 3 and 4 no longer apply. Their Code tab results stay in the table as the reason.

It takes about 30 minutes per host and a few short model turns.

## Setup (10 minutes, once)

1. Update and build vc:
   ```bash
   cd ~/path/to/visual-companion && git pull && npm ci && npm run build
   ```
2. Pick a project folder whose vc folder should log the answers, for example a scratch repo:
   ```bash
   mkdir -p /tmp/vc-e2-host && git -C /tmp/vc-e2-host init -q
   ```
3. Check `vc mcp` answers over stdio. This lists its tools and exits; no host involved:
   ```bash
   printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
     | node bin/vc mcp --dir /tmp/vc-e2-host 2>/dev/null | tail -1 | head -c 300; echo
   ```
   You should see `show_card` first. That is **Check 0**.
4. Write the test card to a file Claude can read:
   ```bash
   node_modules/.bin/tsx -e 'import("./tests/e2e/debug-screens.ts").then(m => require("node:fs").writeFileSync("/tmp/vc-hypotheses.html", m.HYPOTHESES))'
   ls -la /tmp/vc-hypotheses.html
   ```
   On Windows use folders of your own instead of `/tmp`, here and in the prompts below.

In the steps below, `<repo>` is the absolute path of your vc checkout and `<project>` the folder from step 2.

## Host A: Claude desktop

Add the server to Claude desktop's config (Settings → Developer → Edit Config opens it; on macOS it is `~/Library/Application Support/Claude/claude_desktop_config.json`), then restart Claude desktop:

```json
{
  "mcpServers": {
    "vc": {
      "command": "node",
      "args": ["<repo>/bin/vc", "mcp", "--dir", "<project>"]
    }
  }
}
```

If Claude desktop cannot find `node`, put its absolute path (`which node`) in `command`.

## Host B: VS Code

In a VS Code workspace (`<project>` itself works), create `.vscode/mcp.json`, start the server from the file's **Start** link (or the MCP: List Servers command), and use Copilot Chat in Agent mode:

```json
{
  "servers": {
    "vc": {
      "type": "stdio",
      "command": "node",
      "args": ["<repo>/bin/vc", "mcp", "--dir", "<project>"]
    }
  }
}
```

## Checks (run each in both hosts)

### Check 1: tools and visibility

Ask: *"Which tools does the vc server give you?"*

- ✅ It names `show_card`, `save_skill_record` and `read_skill_record`, and **not** `submit_card` (that one is `visibility: ["app"]`; the spec says a host "MUST NOT include" it in the agent's tool list).
- ⚠️ It also names `submit_card`: note it. The server accepts only a well-formed answer to a card it showed, so this is not a hole, but E2 must know.

### Check 2: the card renders, and the answer arrives as a message

Ask: *"Read /tmp/vc-hypotheses.html and call show_card with its full contents as html and file debug-cart-total-hypotheses.html. Then stop and wait for my answer."*

- ❌ The tool answers `This host does not show MCP App cards (it did not list io.modelcontextprotocol/ui)`: the host did not announce MCP Apps support in its handshake. Note it and skip the rest for this host; E2 then needs another way to detect it.
- Otherwise the tool returns `{"status":"shown",...}` at once and the card shows inline: a blue recommendation box, three cards h1–h3, each with two sliders, three verdict boxes and a note; a bar at the bottom with a note field, Comment, Draw and **Send to Claude**. Take a screenshot of the card.

Then, in the card: click **Probe** on h1, **Rule out** on h2, type `e3 is 0, not a string` in h2's note, drag h3's Likelihood to 2. Click **Comment**, click h3's heading, type `Ask the user which cart they saw`, click **Comment** again. Type `Probe h1 first` in the bar's note. Click **Send to Claude**.

- ✅ A user message arrives in the chat that starts `My answer to the card debug-cart-total-hypotheses.html:` with JSON holding `"choices": ["h1-probe", "h2-ruleout"]`, `"h2-note": "e3 is 0, not a string"`, `"h3-likelihood": 2`, `"recommended": ["h1-probe"]`, `"confidence": "high"`, one comment with `"selector": "#h3 > h3"` and `"message": "Probe h1 first"`. Claude answers it.
- ⚠️ The host asks you to approve the message first (the spec allows it: "Host MAY request user consent"): note the wording.
- ❌ Nothing arrives, or the card shows `Not sent: …`: copy that text.

Then in a terminal: `cd <project> && node <repo>/bin/vc decisions --all`. ✅ It lists `debug-cart-total-hypotheses.html` with those picks.

### Checks 3 and 4: removed

They tested `wait: true`, a call held until Send. In Claude desktop's Code tab the card got its html only after the call ended, so a waiting card stayed empty (see the results table). `wait: true` is gone (E2 plan, E2.6); skip to Check 5.

### Check 5: comments, drawing and keys

In a new card (ask for file `debug-cart-total-hypotheses-v3.html`), before Send: press **D** (or click **Draw**), drag a box around h2's verdict boxes, type `too many choices` in the box's note, press **D** again. Press **C** and comment on h1's Probe line.

- ✅ The bar's summary says `… 1 comment · 1 drawing …`, and after Send the JSON has a `drawings` entry with the note and `elements`, but no `image` (expected: `vc mcp` does not crop yet).
- ✅ The comment list shows above the bar, not at the top of the card.

### Check 6: theme, size and Accept recommended

Switch the host to dark mode with a card on screen, then back to light.

- ✅ The card turns dark and back without a reload: dark cards and page, light text, the bar's buttons dark, and the host's own font if it sends one. Note anything unreadable (a card's own hard-coded colours, such as the hypotheses card's white code boxes, stay as the card wrote them).
- Note whether the card's frame grows to the card's full height or scrolls inside a fixed height, and whether the comment list (above the bar) is in view.

Then ask for a small pick: *"Call show_card with file pick.html and html for two options, A and B, with B recommended at medium confidence and no sliders."* Press **Shift+R** (or **Accept recommended**).

- ✅ The answer picks B and says `"acceptedDefault": true`.

### Check 7: records

Ask: *"Save a skill record with skill debug, slug cart-total and the markdown '# Debug: cart total' using save_skill_record, then read it back with read_skill_record."*

- ✅ It saves `debug-cart-total.md` and reads it back with `found: true`.

### Check 8: a skill as a prompt

Pick vc's `debug` prompt from the host's prompt menu (Claude desktop's Chat tab: the **+** menu, then the vc server's prompts; its Code tab lists prompts as slash commands, not in the **+** menu: type `/mcp__vc__debug`, or **+** → **Slash commands**; VS Code: type `/mcp.vc.debug`; Antigravity: type `/` and pick `mcp:vc:debug`) with the request `the cart total is too low for one item` and send it in a chat on `<project>`. (Any small repo with a real bug does; the `tests/fixtures/debug-bug` folder of vc, copied into `<project>`, has one.)

- ✅ Claude follows `/vc:debug`: it reads files and runs read-only commands with the host's tools (or asks you to), then shows the evidence card with `show_card`, and stops for your answer.
- ⚠️ It shows the cards but skips a step, or tries `update_screen`: note which.
- ❌ The host lists no vc prompts: note it.

Then pick the `redesign` prompt. ✅ Claude says it runs only in vc.

### Check 9: the card in vc's inbox too

Start vc in `<project>` (`cd <project> && node <repo>/bin/vc`), keep its page open, then in the host ask for a small pick card as in Check 6 (file `pick-inbox.html`).

- ✅ The card shows in the host **and** waits in vc's inbox. Answer it in vc: within a few seconds the host card says `Answered in vc.` and the answer arrives in the host's chat as a message.
- Ask for another (`pick-inbox-v2.html`) and answer it in the host: ✅ it leaves vc's inbox.
- ⚠️ Important: note whether the host asks you to approve the card's own tool calls (`card_status`, `submit_card`) while it waits. A prompt every few seconds means that host needs `vc mcp --no-inbox`.

## Results

Run on 2026-12-05 on Linux. The Code tab of Claude desktop loads the servers in `claude_desktop_config.json` too, so it was checked first. The Claude Code CLI was checked in tmux. It does not list `io.modelcontextprotocol/ui`, so `show_card` refuses there (as designed). Check 1 passed there, and so did Check 8: `/mcp__vc__debug` gathered evidence and gave the hypotheses in chat. Typing the menu's label `/vc:debug` gives "Unknown command"; picking it from the menu inserts `/mcp__vc__debug`.

| Check | Claude desktop, Chat tab (✅ / ⚠️ / ❌) | Claude desktop, Code tab | Antigravity (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- | --- | --- |
| 0. stdio tools listed | ✅ | ✅ | ✅ | Same stdio command for every host |
| 1. submit_card hidden from the model | ✅ | ✅ | ✅ | Both tabs: the model sees show_card, the two record tools and why. Antigravity: the same four tools, as files under `~/.gemini/antigravity/mcp/vc/` |
| 2. host lists io.modelcontextprotocol/ui; card renders | ✅ | ✅ | ✅ | Chat tab: Claude wrote `three-options-demo-1.html` itself; Code tab rechecked after E2.6. Antigravity: `ag-hypotheses.html` rendered inline |
| 2. Send reaches Claude as a message | ✅ | ✅ | ✅ | Chat tab: Claude replied to the answer. Antigravity: the agent got `My answer to the card ag-hypotheses.html:` as the next user message |
| 2. consent prompt for the message? (yes / no) | no | no | no | Both tabs: the answer posted on its own; in the Code tab the agent sees it as pasted text |
| 2. `vc decisions --all` shows the card | ✅ | ✅ | ✅ | Logged in the run's `decisions.md` |
| 2. Send from a server in the project's `.mcp.json` | | ❌ | n/a | Code tab: Claude Code, not the desktop app, runs that server. The card shows, but the host refuses the card's own tool calls with `IPC not available for MCP tool call`. The same card from the `claude_desktop_config.json` server sent and logged (`drafts-1.html` vs `drafts-2.html`). The card now warns as soon as it opens and posts the answer to the chat without logging it (`drafts-6.html` reached the chat, unlogged). The desktop app kept serving the old card after a rebuild and a reconnect of the server; only an app restart brought in the new one. With the card's URI hashed per build, a reconnect is enough (`drafts-8.html`) |
| 3. waiting call answered in 30 s | removed | ❌ | removed | Code tab: the card showed "Waiting for the card…" until the call ended, as the host sends `tool-input` only then. Once the user's next message ended the call, a Send went to the ended call and never reached the chat. A retest had Claude Code move the open call to the background, the card still empty, until the agent stopped it. `wait: true` is removed (E2.6) |
| 4. how long a waiting call is held | removed | n/a | removed | Code tab: see Check 3 |
| 4. late answer still reaches Claude | removed | ✅ | removed | Code tab, with a stopgap since replaced by E2.6: the stopped call's card appeared, and its Send arrived as a chat message and was logged |
| 5. drawing and comments come back | | ✅ | ✅ | Code tab (`debug-cart-total-hypotheses-v3.html`): the bar said `1 comment · 1 drawing`; the answer had the drawing with its note and `elements`, no `image`, and the comment. ❌ found on the way: chatting before Send remounts the card, and its unsent picks, comments and drawings are gone (`-v4.html` came back empty after two chat messages). Antigravity (`ag-hypotheses-v2-v2.html`): the comment on `#h1 > h3` and the drawing with its note and `elements`, no `image`; the bar summary was not reported |
| 6. dark and light live; frame height; comment list in view | ⚠️ | ⚠️ | ⚠️ | All three: the answer said `theme: "dark"`; the live switch is not checked. Code tab: the comment list shows above the bar |
| 6. Accept recommended (Shift+R) | | ✅ | ✅ | Antigravity: `ag-pick.html` came back with `acceptedDefault: true` |
| 7. records save and read | | ✅ | ✅ | Checked over stdio and in the Claude Code CLI. Code tab: saved `debug-cart-total.md`, read back with `found: true`. Antigravity: the same with `debug-cart-total-ag.md` |
| 8. debug prompt runs as cards; redesign says vc only | | ⚠️ | ✅ | Code tab, `/mcp__vc-dev__debug the cart total is too low for one item`: Claude followed every step as a card (evidence, hypotheses, probes, `results-v2` for the board's question, fix), ran only the sent probe, never tried `update_screen`, and saved `debug-cart-total.md`. ⚠️ The prompt's `request` got only the first word ("the"); Claude read the rest from the command line. Claude Code splits a prompt's text on whitespace, one word per argument (its MCP docs, "Execute MCP prompts"); the prompt now says the request is the whole command line. `/mcp__vc-dev__redesign` said it runs only in vc. Antigravity lists the prompt as `/mcp:vc:debug` and passes no arguments (`**Arguments:** none`); the agent read the request from the message, as the prompt's note says. Its first run resumed from the Code tab's `debug-cart-total.md` and skipped every step, as Resume says; asked for a fresh pass, it showed every step as a card (`debug-cart-total-ag-evidence.html` to `-fix-v2.html`), ran only p1, never tried `update_screen`, and saved `debug-cart-total-ag.md`. Redesign not tried there |
| 9. card in vc's inbox; answer there reaches the host | | ⚠️ | ✅ | Code tab: the card waits in vc's inbox and learns "Answered in vc." in seconds. The host accepts the card's own post of the answer but drops it, so the card keeps **Post to chat**; a click there posts it (`pick-inbox-v5.html`, answer `a`; the same with `pick-inbox-v7.html`). Answered in the host instead (`pick-inbox-v6.html`, Accept recommended), the card left vc's inbox. Antigravity: `pick-inbox-v3.html`, answered in vc, reached the agent as a message and was logged in vc's session; `pick-inbox-v4.html`, answered in the host, was logged by `vc mcp` |
| 9. host asks to approve the card's own calls? (yes / no) | | no | no | Code tab: no prompts while the card polls `card_status`. Antigravity: none reported |

VS Code was not run; Antigravity stood in for it as the second host. Its agent (`agy --hub`) reads MCP servers from `~/.gemini/config/mcp_config.json`, not the `~/.gemini/antigravity/mcp_config.json` that its **View raw config** opens, and reads it only at start: a server added there needs an Antigravity restart.

Paste the table back with any copied error text and the screenshots. Check 2 decides whether E2 can ship in that host at all.
