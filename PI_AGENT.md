# Pi agent setup

OpenBloom can hand a chat to [pi](https://pi.dev) — the local coding agent — instead of the chat
model. The chat keeps the conversation; a separate **Pi** app shows the live run (tool calls,
streamed text, thinking, errors).

```mermaid
flowchart LR
  Chat[ChatPanel agent mode] -->|POST /api/pi/agent| S[OpenBloom server]
  S -->|spawn JSONL| P[pi --mode rpc]
  P -->|events| S
  S -->|NDJSON| Chat
  S -->|SSE /api/pi/events| App[Pi app]
  P -->|read/write/edit/glob/grep| F[session folder]
```

## Requirements

- Node.js 22.19 or newer (pi requirement).
- `pi` installed and on the PATH of the OpenBloom **server** process.
- A model configured for pi (llama-swap, TabbyAPI, OpenAI-compatible, or a hosted provider).

## 1. Install pi

```bash
curl -fsSL https://pi.dev/install.sh | sh
# or
npm install -g --ignore-scripts @earendil-works/pi-coding-agent
```

```bash
pi --version    # 1.8.x or newer
which pi        # must resolve inside the server's environment
```

Systemd units, containers and service managers often do not inherit `~/.local/bin`. If `which pi`
works in your shell but the app reports `503 pi is not installed`, fix the PATH for the server
process, not the app.

## 2. Configure a model

pi reads `~/.pi/agent/models.json` and credentials from `~/.pi/agent/auth.json`.

OpenAI-compatible local backend (llama-swap example):

```json
{
  "providers": {
    "llama-swap": {
      "baseUrl": "http://127.0.0.1:8888/v1",
      "api": "openai-completions",
      "apiKey": "local"
    }
  }
}
```

Hosted providers: `pi auth login <provider>`. Verify:

```bash
pi --list-models
pi auth check
printf '{"id":"1","type":"get_state"}\n' | pi --mode rpc --no-session   # prints the active model
```

## 3. Use it

1. Start OpenBloom (`./start.sh`, `node apps/webuiapps/server.mjs`, or the packaged build).
2. Open a chat → hamburger menu → **Agent mode (pi): ON**. The choice is stored in the browser
   (`openroom-agent-mode`).
3. Send a message. pi runs in the active session folder and streams the reply into the chat.
4. Open the **Pi** app from the app grid to watch the run: run markers, tool calls with arguments,
   streamed text, thinking, errors, and a status dot.

## What the server runs

`apps/webuiapps/server/routes/piRoutes.mjs` and `server/piRpcSession.mjs`:

```
pi --mode rpc --approve --session-id <chatId>
   --tools read,write,edit,glob,grep --thinking off
   --append-system-prompt <fixed OpenBloom agent prompt>
```

- One long-lived child per chat; idle sessions shut down after 15 minutes and with the server.
- Shell access is off by default. Set `PI_AGENT_ALLOW_BASH=1` on the server process to add pi's
  `bash` tool. That is full command execution as the server user: only enable it on a machine where
  that is acceptable. Without the flag pi can only read, write and search the session folder.
- Disconnecting a request sends `abort` — the session survives for the next message.
- Working directory: `<OPENROOM_DATA_DIR>/sessions/<character>/<mod>/`.
- `chatId` is also pi's session id, so the same conversation can be resumed in a terminal:

```bash
cd <data>/sessions/<character>/<mod>
pi --session-id <chatId>
```

## OpenBloom tools

With shell access enabled, every session gets a helper at `pi/bin/openbloom`:

```
pi/bin/openbloom canvas "Title" <html-file>
```

It posts `show_canvas` to `POST /api/pi/tool` with the session token in `OPENROOM_PI_TOOL_TOKEN`;
the chat window opens the canvas immediately. The token belongs to the pi process and the route is
the only `/api` path that accepts it in place of a login cookie. The helper is rewritten on every
request, so server updates reach it.

## Endpoints

| Method | Path                                    | Purpose                                                           |
| ------ | --------------------------------------- | ----------------------------------------------------------------- |
| `POST` | `/api/pi/agent`                         | `{prompt, chatId, sessionPath}` → NDJSON event stream for one run |
| `GET`  | `/api/pi/events?chatId=…&sessionPath=…` | SSE feed of every event for that chat (Pi app)                    |
| `POST` | `/api/pi/tool`                          | `{chatId, name, args}` + `x-pi-token` → host tool (canvas)        |

## Files

- `apps/webuiapps/server/piRpcSession.mjs` — session lifecycle, JSONL framing, fan-out.
- `apps/webuiapps/server/routes/piRoutes.mjs` — HTTP/SSE endpoints.
- `apps/webuiapps/src/components/ChatPanel/index.tsx` — agent toggle and streamed turn.
- `apps/webuiapps/src/pages/PiAgent/` — the Pi app (appId 28).
- `~/.pi/agent/sessions/<cwd-key>/<timestamp>_<chatId>.jsonl` — pi session transcripts.

## Troubleshooting

| Symptom                                               | Cause / fix                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------------- |
| `503 pi is not installed or not on PATH`              | Fix the server process PATH; reinstall pi                                 |
| `409 pi is already working on a prompt for this chat` | A run is active; wait or stop it from chat                                |
| `Agent error: …` in chat                              | Read the Pi app for the full event log                                    |
| pi says it has no shell                               | Start the server with `PI_AGENT_ALLOW_BASH=1`                             |
| Empty reply, no error                                 | The model answered inside thinking; check `--thinking off` and the Pi app |
| Model missing                                         | `pi --list-models`; fix the provider entry in `models.json`               |

## Limits

- Agent mode ignores the character persona; pi gets a fixed OpenBloom agent prompt.
- Tools are file-only (`read/write/edit/glob/grep`) unless `PI_AGENT_ALLOW_BASH=1`. Canvas is
  bridged through `pi/bin/openbloom`; wallpaper, image generation and album actions are not exposed
  to pi yet.
- The packaged Windows build does not bundle pi.
- The RPC protocol is version-specific — pin the pi version you test with.
