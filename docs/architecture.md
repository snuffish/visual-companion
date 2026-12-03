# Architecture

```mermaid
flowchart LR
  subgraph Browser
    App["React app<br/>(web/src)"]
    Frame["Screen frame<br/>sandbox=allow-scripts<br/>(web/src/screen-runtime)"]
    App <-->|postMessage| Frame
  end
  subgraph "vc (Node, 127.0.0.1)"
    HTTP["AppServer<br/>HTTP + WebSocket<br/>(server/http.ts)"]
    Hub["Hub<br/>chat, cards, screens<br/>(server/hub.ts)"]
    Agent["Agent<br/>(server/agent.ts)"]
    HTTP <--> Hub
    Hub <--> Agent
  end
  SDK["Claude Agent SDK<br/>query()"]
  App <-->|"/ws (session key)"| HTTP
  Frame -->|"screen HTML + files<br/>(screen cap)"| HTTP
  Agent <--> SDK
```

## Pieces

| Part | Files | Job |
| --- | --- | --- |
| Entry | `bin/vc`, `server/main.ts`, `server/args.ts` | Parses flags, loads the token, wires the parts, prints the URL. |
| HTTP and WebSocket | `server/http.ts`, `server/auth.ts`, `server/files.ts` | Serves the app, screens and screen files; one WebSocket per tab. |
| Hub | `server/hub.ts` | The app session: chat log, cards, current screen, busy state. Every tab sees the same state. |
| Cards | `server/permissions.ts` | `canUseTool`: approvals, `AskUserQuestion` and the trust prompt, each a promise the browser settles. |
| Screens | `server/show-screen.ts`, `server/session-files.ts` | The in-process `show_screen` MCP tool. One screen at a time; a new one supersedes the old. |
| Agent | `server/agent.ts`, `server/env.ts` | Runs the SDK `query()` with the appended `prompt.md`, the token and the chosen permission mode. |
| Web app | `web/src/App.tsx`, `ScreenPane.tsx`, `QuestionPane.tsx`, `components.tsx` | Chat rail, cards and the right-hand pane. |
| Screen runtime | `web/src/screen-runtime/` | Runs inside each screen frame: choices, fields, ranks, sliders, comments, live CSS variables. |

## A screen round trip

1. Claude calls `mcp__vc__show_screen({file, html})`. `canUseTool` allows it without a card.
2. `ScreenBroker.show` saves the file and broadcasts a `screen` message to every tab.
3. The app loads the screen in a sandboxed iframe. The server wraps the fragment with the frame CSS and the runtime script, under a per-response nonce.
4. The runtime tracks picks and posts the state to the app. **Send to Claude** submits it over the WebSocket.
5. `ScreenBroker.submit` checks the result against the size caps, writes `result.json` and resolves the tool call with `{status: "sent", file, result}`.

## Security

- The server binds `127.0.0.1` only; there is no `--host`.
- The app needs the session key from the printed URL. The WebSocket also checks `Host` and `Origin`.
- Screen frames run with `sandbox="allow-scripts"` (an opaque origin) and a separate screen key that reads screens and files only. Their CSP allows only the nonce'd runtime script and blocks `connect-src` and form posts, so scripts Claude writes into a screen do not run.
- Question previews render in a frame with an empty `sandbox`: no scripts at all.
- `vc` refuses to start when Claude Code would bill an API key instead of the subscription token.
- `--permission-mode` accepts `default`, `acceptEdits`, `plan` and `auto`; `bypassPermissions` is left out on purpose.

## Tests

`npm test` runs Vitest with `query()` mocked: no network and no token. Server tests cover the HTTP routes, auth, the hub, permissions and the agent wrapper; web tests cover the screen runtime and the frame sandbox.
