# OpenBloom

OpenBloom is a self-hosted desktop environment for local AI models and the characters that run on
them. It is a fork of [MiniMax-AI/OpenRoom](https://github.com/MiniMax-AI/OpenRoom) (MIT), rebuilt
around llama-swap, llama.cpp, TabbyAPI, vLLM, and other OpenAI-compatible backends instead of a
hosted API.

- Fork: <https://github.com/Ganju0/openbloom>
- Upstream: <https://github.com/MiniMax-AI/OpenRoom>
- Design notes, feature inventory, and test history: [PROJECT.md](./PROJECT.md)
- Changes: [CHANGELOG.md](./CHANGELOG.md)

## What OpenBloom adds

- **Local-model first.** Configure llama.cpp/llama-swap, TabbyAPI, vLLM, or any OpenAI-compatible
  endpoint by base URL. Model lists are discovered from `/v1/models`; per-model request params are
  stored in `~/.openroom/models/{model}.json`.
- **llama-swap control app.** The Backend app lists models, loads/unloads/restarts them, streams
  logs and in-flight requests, edits per-model request params, and reads/writes a model's llama-swap
  config entry. The agent can call the same actions.
- **Character-driven chat.** Bundled characters (Sakura, Audrey, Aoi), SillyTavern card import,
  per-character wallpaper/theme/apps/samplers/story mod, greetings, avatar modes, memory, suggested
  replies, message editing, raw Continue, regenerate/swipe, and thinking capture with an inference
  toggle.
- **A desktop the model can operate.** Built-in apps expose structured actions to the agent;
  character-generated HTML apps run in a sandbox with a host bridge for state and events.
- **Local image and video.** ComfyUI image generation (Krea 2 by default), Image Studio, Animation
  Studio (MiniMax H3 image-to-video), and Album integration. Generated images go to the Album and
  Image Studio and can be shown on the canvas or in an HTML app; they do not change the wallpaper
  unless the user asks.
- **Single process.** Vite serves the app and all `/api` routes in dev and preview. There is no
  separate sidecar process.
- **Single-user password auth.** First-run setup is host-loopback only; `OPENROOM_AUTH_PASSWORD` can
  configure it from the environment.
- **Local terminal, off by default.** A real PTY over WebSocket, loopback-only unless remote access
  and an IP allowlist are enabled.

## Quick start

### 1. Prerequisites

- **Node.js 18+** (Node 20 or 22 recommended)
- **pnpm 9+** — if you don't have `pnpm` installed yet:
  ```bash
  corepack enable
  corepack prepare pnpm@9.0.0 --activate
  # or: npm install -g pnpm@9
  ```

### 2. Clone and install

```bash
git clone https://github.com/Ganju0/openbloom.git
cd openbloom
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install --frozen-lockfile
```

> **Note for scripts / AI agents:** A fresh install takes **~20–60 seconds**. Do not pipe `pnpm install` into `tail` without `COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true` — otherwise Corepack can pause on an invisible `[Y/n]` download prompt and look hung.
>
> For non-interactive environments (or to skip git hooks):
> ```bash
> COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true pnpm install --frozen-lockfile --ignore-scripts --reporter=append-only
> ```

### 3. Run OpenBloom

**Development / solo mode** (live-reloading, single-user on `:3000`):

```bash
./dev.sh
```

**Production / hosting mode** (compiled bundle, fast on mobile, unlocks multi-user guest accounts with isolated folders and 500 MB default guest quota; pass `--no-build` to skip rebuilding):

```bash
./start.sh
```

### 4. First-run setup

1. Open <http://localhost:3000> from the host machine and create your admin password.
2. Open the **Models** app (or **Settings**), add your LLM backend base URL (e.g. `http://127.0.0.1:8888` for llama-swap or `http://127.0.0.1:8080` for llama.cpp), and pick a model.
3. Open **Characters** to pick or import a SillyTavern character card and start chatting.

`dev.sh` (alias `run.sh`) and `start.sh` (alias `run-prod.sh`) load `.env.local` when present,
support `PORT`, `OPENROOM_DATA_DIR`, and `OPENROOM_GUEST_QUOTA_MB` overrides, and force the correct
`NODE_ENV`. Use them rather than a bare `pnpm dev` if you rely on the `/api` middleware.

## Containers

Build and run the compiled app in one container:

```bash
cp .env.example .env          # optional, defaults work as-is
docker compose up -d --build
# or
podman-compose -f podman-compose.yml up -d --build
```

Open <http://localhost:3000>. The image runs `vite preview` from the repo, so `/api/*` middleware
works exactly as in `start.sh`; the build stage compiles the frontend, the runtime stage adds
`ffmpeg` for the media tools.

- Data lives in the `openbloom-data` volume mounted at `/data` (`OPENROOM_DATA_DIR`). Back it up
  with `docker run --rm -v openbloom-data:/data -v "$PWD":/out alpine tar czf /out/openbloom-data.tgz -C /data .`
- Live2D models: drop model folders into `./live2d` (one directory per model, directory name becomes
  the model id) or point `OPENROOM_LIVE2D_HOST_DIR` elsewhere. The directory is mounted read-only.
- llama-swap: put `config.yaml` in `./llama-swap` (or set `LLAMA_SWAP_CONFIG_DIR`) so the Backend
  page can read and edit model params.
- Backends on the host: Docker reaches them at `host.docker.internal`; the podman file defaults to
  `host.containers.internal`. Set `LLAMA_SWAP_URL` / `COMFY_URL` in `.env` if they listen elsewhere.
- Podman runs rootless with `userns_mode: keep-id` and `:Z` on bind mounts, so the container keeps
  your UID and SELinux hosts are labelled correctly.
- Terminal access stays off unless `OPENROOM_TERMINAL_ENABLED=1` is set in `.env`.

## Linux desktop (AppImage)

```bash
./packaging/appimage/build.sh
./dist-appimage/OpenBloom-x86_64.AppImage
```

The build bundles the frontend, `node_modules`, and a pinned Node runtime into one file
(`dist-appimage/OpenBloom-<arch>.AppImage`, ~210 MB). The launcher:

- runs `vite preview` bound to `127.0.0.1` on `PORT` (default 3000) and opens the browser unless
  `OPENBLOOM_NO_BROWSER=1` is set;
- keeps data in `OPENROOM_DATA_DIR` (default `~/.openroom`, same as the shell launchers);
- copies the app tree once to `${XDG_DATA_HOME:-~/.local/share}/openbloom/runtime` because Vite
  writes a temporary file next to `vite.config.ts`, which a read-only AppImage mount forbids. The
  copy is refreshed when the bundled `dist` changes.

If FUSE is unavailable, run it with `APPIMAGE_EXTRACT_AND_RUN=1`. The build works on x86_64 and
aarch64 hosts; `NODE_VERSION` and `OUT_DIR` override the runtime version and output directory.

Flatpak is not packaged yet. The payload is the same runtime, so a manifest would need the
`org.freedesktop.Platform` runtime plus `--share=network` and a `--persist=.openroom` mapping for
the data directory.

## Backends

Select the provider in **Settings → Global settings**; use the refresh button next to the model
field to fetch `/v1/models`.

| Backend                                              | Provider          | Base URL example            |
| ---------------------------------------------------- | ----------------- | --------------------------- |
| llama-swap                                           | `llama.cpp`       | `http://127.0.0.1:8888`     |
| llama.cpp server                                     | `llama.cpp`       | `http://127.0.0.1:8080`     |
| TabbyAPI                                             | `OpenAI`          | `http://127.0.0.1:5555/v1`  |
| vLLM                                                 | `OpenAI`          | `http://127.0.0.1:9999/v1`  |
| OpenAI                                               | `OpenAI`          | `https://api.openai.com/v1` |
| DeepSeek, Z.ai, Kimi, OpenRouter, Anthropic, MiniMax | built-in provider | provider default            |

TabbyAPI in model-loader mode works directly: set `inline_model_loading: true` so a chat request
loads the selected model. vLLM and llama.cpp need no special handling beyond the base URL.

**Thinking toggle.** The chat header's model-thinking switch is on by default. On means OpenBloom
sends no reasoning hint and lets the backend/template decide. Off sends `reasoning_effort: no_think`
for `llama.cpp`, `low` for `deepseek`, and nothing for other OpenAI-compatible servers. Set an
explicit value in **Request Params** if a backend needs one.

## Environment

| Variable                         | Default                 | Purpose                                                                                             |
| -------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------- |
| `PORT`                           | `3000`                  | HTTP port for the web app and `/api` routes                                                         |
| `OPENROOM_DATA_DIR`              | `~/.openroom`           | Root data directory (auto-created per instance)                                                     |
| `OPENROOM_GUEST_QUOTA_MB`        | `500`                   | Per-guest total disk quota in MB (`0` = unlimited; admin is always unlimited)                       |
| `LLAMA_SWAP_URL`                 | `http://127.0.0.1:8888` | Optional llama-swap control and chat endpoint                                                       |
| `COMFY_URL`                      | `http://127.0.0.1:8188` | ComfyUI endpoint for the `/api/comfy` proxy                                                         |
| `OPENROOM_AUTH_PASSWORD`         | unset                   | Single-user password; otherwise set it from the host on first run                                   |
| `OPENROOM_TERMINAL_ENABLED`      | off                     | Set to `1` to enable the terminal app (admin-only)                                                  |
| `OPENROOM_TERMINAL_ALLOW_REMOTE` | off                     | Set to `1` to allow non-loopback admin terminal clients                                             |
| `OPENROOM_TERMINAL_ALLOWED_IPS`  | empty                   | Comma-separated IPs/CIDRs allowed to use the remote terminal                                        |
| `OPENROOM_TERMINAL_CWD`          | `$HOME`                 | Starting directory for new terminal sessions                                                        |
| `OPENROOM_LIVE2D_DIR`            | unset                   | Extra directory scanned for Live2D models (one subdirectory per model)                              |

Put overrides in `.env.local` at the repo root; the launchers and the auth/terminal servers read it.

## Data

Everything persistent lives in `~/.openroom`:

- `config.json` — LLM and image-generation settings
- `characters.json`, `mods.json` — character and story-mod collections
- `sessions/{character}/{mod}/` — chat history, memory, generated files
- `models/{model}.json` — per-model request params
- `auth.json`, `terminal.json` — password hash and terminal access settings

Chat history and generated media survive reloads because they are written by the dev/preview
middleware. Reset session is destructive.

## Characters

- **Sakura** (default) — a cherry blossom wallpaper with a plain assistant persona.
- **Audrey** — the bundled barista card and cafe scene.
- **Aoi** — the demo bounty-hunter character with the `space_adventure` story mod.

Characters can be imported from SillyTavern cards, edited in the character panel, and scoped per
character: theme, wallpaper, hidden apps, samplers, greetings, and story mod. The agent can also
create single-file HTML apps that are owned by the character that made them.

## Built-in apps

Album, Animation Studio, Backend, Chess, Diary, Email, Evidence Vault, FreeCell, Gomoku, Image
Studio, Music, Settings, Terminal, Twitter, and Home. Character-generated HTML apps appear on the
desktop at runtime.

The upstream `/vibe` workflow remains available as a developer-time way to generate compiled React
apps; the character's runtime app path is the HTML sandbox.

## Architecture

```
apps/webuiapps/            browser desktop, chat, apps, and all /api middleware
  src/lib/                 LLM client, characters, mods, actions, llama-swap client
  src/pages/               one folder per built-in app
  vite.config.ts           dev/preview middleware for every /api route
apps/server/src/server.mjs llama-swap proxy, config editor, model params (used by Vite)
packages/vibe-container/   iframe SDK types; runtime is vibeContainerMock.ts
e2e/                       Playwright specs
.claude/ .pi/              developer-time app generation workflow
```

There is no standalone backend in normal operation: `run.sh` starts Vite, and the server module is
mounted as middleware in the same process. `apps/server` can still run on its own for development.

## Development

```bash
pnpm install
./run.sh                                      # dev on :3000
./run-prod.sh                                 # build + preview on :3000
pnpm build                                    # production build only
pnpm --filter @openroom/webuiapps test        # Vitest
pnpm test:e2e                                 # Playwright
pnpm lint                                     # ESLint --fix
pnpm pretty                                   # Prettier
```

## License

MIT. OpenBloom is a fork of [MiniMax-AI/OpenRoom](https://github.com/MiniMax-AI/OpenRoom); upstream
copyright remains with MiniMax.
