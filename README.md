# Visual Companion

A browser app on the Claude Agent SDK. Chat on the left; screens, questions with HTML previews, region comments, forms, ranking and sliders on the right; tool approvals as cards. Picks go back to Claude as tool results. Many tweaks need no Claude turn: see a mixed pick combined, reword marked text in place, try design tokens, phone width and dark theme live, and watch a board Claude updates while it works.

![Visual Companion showing three header options with a recommendation and a slider](docs/images/screen.png)

- [User guide](docs/guide.md): screens, comparing versions, build contracts and decision records, questions, approvals and handing back to the CLI.
- [Skills](docs/skills.md): the `/vc:redesign`, `/vc:explain`, `/vc:triage`, `/vc:suggest`, `/vc:debug`, `/vc:onboard`, `/vc:testgap`, `/vc:postmortem`, `/vc:upgrade`, `/vc:schema`, `/vc:circuit`, `/vc:perf` and `/vc:api` commands, step by step.
- [Writing a vc skill](docs/writing-skills.md): the shared parts and record tools a new `/vc:` skill is built on.
- [Architecture](docs/architecture.md): how the server, the web app and the screen frames fit together, and the security model.

## Install (once per machine)

```bash
./install.sh
```

It runs `npm ci` and `npm run build`, then links `~/.local/bin/vc`. Builds are not committed: `node_modules` and `dist` are git-ignored, so each machine builds its own.

Auth uses your Claude subscription. Run `claude setup-token` and save the token in `~/.claude/settings.api-key.json` as `{"env": {"CLAUDE_CODE_OAUTH_TOKEN": "…"}}`, mode 0600. `vc` reads it from there, because Claude Code never passes that variable to the commands it runs. `vc` refuses to start if Claude Code would bill an API key instead.

Run `vc doctor` to check the setup. It checks the Node version, the build, the token file, the `claude` binary, Chrome for Compare, the artifact folder, a local port and how the browser opens. It prints a fix for each problem and exits 1 if vc can't run. It sends no prompt and spends no tokens.

## Use

```bash
vc                                  # new session in the current folder (asks before loading its project settings)
vc --fork "$CLAUDE_CODE_SESSION_ID" # continue the session you are in as a copy; Back returns to it
vc --continue                       # resume the last vc session of this folder, in place
vc --brief "Show me 3 header styles"
vc --no-open --port 4321
vc doctor                           # check this machine's setup
vc show layout.html                 # from a terminal: one screen to the running vc, answer printed as JSON
vc decisions [--all]                # print this repo's decision log
vc decisions --records              # list the decision records in docs/decisions
vc why <path[:line] | NNNN>         # the decision records behind a file, a line, or a number
vc check [--base <ref>] [--url <u>] # decision records against the code, for CI (no token needed)
vc mcp [--dir <project>]            # experimental: vc's cards and skills in another MCP Apps host (Claude desktop, VS Code), over stdio; --no-inbox keeps cards out of a running vc
```

`vc --fork` continues a session in the browser as a copy and leaves the original's transcript alone. **⟲ Back** returns to the original: it writes `handback.md` (the copy's id, the picks, each build contract's state, Claude's last reply) in the vc session folder and prints one line naming it, which reaches the launching session when vc runs as its background job. `--back-to copy` hands over the copy instead, and the original is then the older one. `vc --continue` picks up the last vc session of the current folder in place (the same session id, its trust answer and its screens); when vc stops it prints that command. After **⟲ Back to CLI** the terminal may be using the session, so `--continue` forks it instead; add `--force` to resume in place once the terminal is closed. **⟲ Back to CLI** denies anything still waiting, stops the turn and shows the `claude --resume` command for the session it returns to.

Started from a Claude desktop app session (it runs commands with `CLAUDE_CODE_ENTRYPOINT=claude-desktop`), the button reads **⟲ Back to Claude app**: once Claude Code has closed, vc opens the original session where it is with `claude://code/continue?session=<CLAUDE_CODE_HOST_SESSION_ID>`. Without that id (vc forked another session, or `--back-to copy`) it opens `claude://resume?session=<id>`, which makes the desktop app import the session as a new one. The hand-over page links it again and keeps the `claude --resume` command as a fallback. `--return-to cli|desktop` overrides the detection.

The menu in the top bar switches the model, the effort level and the permission mode mid-session (`default`, `acceptEdits`, `plan` or `auto`; `bypassPermissions` is never offered). The choice carries over to a rewind, a fork, a new session and a resume.

While Claude's subagents run, a bar above the message box shows them; **View ›** there or on an Agent line in the chat opens a viewer with each subagent's tool calls, notes and result (see the [guide](docs/guide.md#subagents)).

**⇩ Export** in the top bar downloads the session as one self-contained HTML file to share: every screen with your picks marked, and what you sent on each (see the [guide](docs/guide.md#exporting-a-session)).

**Compare** (`compare_screen`) needs Chrome or Chromium on the machine: vc looks at `VC_CHROME`, then `CHROME`, then the usual install paths (macOS `/Applications/Google Chrome.app`, Linux `/usr/bin/google-chrome`, `/usr/bin/chromium`, …). Without one, only that tool fails, with a message naming `VC_CHROME`. It screenshots only `http(s)` URLs on `localhost`, `127.0.0.1` or `[::1]`, never vc's own ports, and asks once per origin before the first shot.

The server binds `127.0.0.1` only and prints its URL; it needs no key. Screens and mockups are saved under `~/.cache/agent-artifacts/<repo>/.visual-companion/<app-session>/`. Set `VC_BROWSER=brave` to pick the browser, `VC_ARTIFACT_DIR` to move the artifacts and `VC_CLAUDE` to pick the `claude` binary.

## Develop

```bash
npm run typecheck
npm test            # mocks query(): no network, no token
npm run build
npm run test:e2e    # after a build: the real server and web app in headless Chrome (VC_CHROME, else the usual paths)
npm run docs:screenshots   # regenerates docs/images from canned data; set CHROME to your browser binary, ONLY=mix,draw for some
```

While working on vc itself, run `vc --dev` after one `npm run build`. On save it rebuilds the app (`src/web`), the screen runtime and the Live pane's runtime (`src/runtime/index.ts`, `src/runtime/live.ts`), and reloads the open pages once `dist/web` or `dist/runtime` changes, so the session and its screens carry on. The `vc mcp` card shell (`src/runtime/mcp-app.ts`) is not rebuilt: run `npm run build` for it. Changes under `src/server/` still need a vc restart.

`src/server/` is the Node app (HTTP, WebSocket, SDK session, `agent/prompt.md`), `src/web/` the React client, `src/runtime/` the screen runtime that runs inside each screen frame (served from its own port), and `src/shared/` the wire contracts shared between them.
