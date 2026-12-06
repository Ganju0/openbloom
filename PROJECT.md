# OpenBloom — Project File

**OpenBloom** is a local-model, self-hosted fork of
[MiniMax-AI/OpenRoom](https://github.com/MiniMax-AI/OpenRoom) (MIT).

- Repository: <https://github.com/Ganju0/openbloom>
- Local clone: `/mnt/4TBNVME/AI/opengoon/OpenRoom`
- Last feature commit: `ae80ce7` (phone navigation + window minimize), branch `main`, pushed to
  `origin/main`; the docs rebrand follows on top.
- Working tree clean at the time of this refresh.
- Remotes: `origin` = the OpenBloom fork; `upstream` = `MiniMax-AI/OpenRoom`.
- Docs refreshed 2026-12-02 after the mobile shell and full test pass.

This file records what exists, what is verified working, what is broken, and what is left.
It supersedes the earlier assessment pass from 2026-11-27.

---

# User notes

Section for the user to manually add project notes and change requests.

- Images generated in the web app should be added to the Album. If there is no way to manually
  change the wallpaper using images in the Album, there should be (currently the character
  generates images on the fly and changes the wallpaper, but they seem to disappear).
- Vibe apps still do not seem to be showing up (currently testing by prompting the character to
  make a snake game).
- The character keeps auto-prompting itself after hitting stop. The bottom of the screen has
  several buttons; add a hard-stop button so the model does not auto-prompt.
- At some point it will make sense to add chat modes (possibly high/medium/low reactivity).
- Hypothetically, how hard would it be to make a "vibe app" that takes a character card, uses H3
  video generation to create the reaction animations, and then adds the character to OpenRoom?
- The backend router manager appears to break shortly after starting.
- It would help to debug via a headless browser. A good test is the Merlin version of Qwen 27B on
  llama-swap; it is very fast, and this setup might have odd issues with models that are less than
  frontier. Testing with the default character is best, since they were made for this app.
- Used Hy4 Flash Merlin with the model and it started generating until it was nonsense. It may
  have gone past its context limit and become garbled.
- A toggle to expand or collapse the model's thinking blocks would be useful.
- Test with local models other than Qwen.
- Character animations with transparent backgrounds so the character can sit in the scene when the
  wallpaper changes. Maybe prompt the background as a solid colour so it can be keyed out.
- H3 is now on the ComfyUI endpoint.
- Resetting the chat removes all images. Review whether that is intended.
- Main chat should aim for SillyTavern parity. Open WebUI-style branching, multiple models, and
  regenerations are better suited to a future desktop chat app.
- SillyTavern must-haves to plan for: message editing, guided generations, checkpoints, prompt
  stats (model and token counts), post-history instructions, branches, and image upload into chat.
  The story-string system is not needed.
- When the character generates an image it should not render in chat; it should go straight to the
  wallpaper (it already sets the wallpaper immediately).
- Customization: allow model-rendered HTML in chat, and theming/recoloring of the chat bar.
- Message editing should include a **Continue** action that extends the last assistant reply.
- A setting that lets the character react to desktop activity and act unprompted ("let it go
  nuts"), for people who want it. Experimental; benefits from frontier models.
- Project scope idea: a terminal connection to the host PC or container so the app can act as a
  remote harness. May be scrapped later.
- Continue must extend the last message with **text continuation**, not a chat prefill that starts
  a new message. Message edit + Continue, swipes, and regenerations belong in the main chat.
  Group chats are out of scope.
- Reactive desktop was the original default; implement it now (default on) with the hard stop.
- Continue is **raw text completion only**; no chat-prefill fallback. If the model doesn't hit a
  stop token, hit Stop and edit the message to finish it.
- Add an inference **thinking toggle** (separate from the display toggle): on by default; turning
  it off makes the character react immediately instead of thinking for a long time.
- Reactive desktop is on by default (the old binary toggle is now the Low/Medium/High mode button;
  default to Reactive).
- Character-generated apps should be **single-file HTML sandbox apps** that render instantly, with
  a state/action bridge so the character can see and control them. Compiled apps stay
  developer-made.
- Backlog: a live observer model (own mode) that monitors desktop state and running code and
  reports to the character.
- Image generation should report states (queued/generating/done/error) and let the character
  interact (cancel, regenerate, set wallpaper, send to Album) in Reactive mode. The llama-swap
  Backend app does not need reactive events.
- Standard card import must work without H3/video: set the card image as the background; the user
  can center/position it themselves (cards aren't 16:9).
- Use the H3 video **turbo** LoRAs (4/8-step) for speed.
- A mobile/phone-screen version (chat-first) is a future goal.

### TODO review (assistant's list + user review notes)

**Feature inventory**

| Feature | Status |
|---|---|
| Desktop shell / windows / built-in apps | Existing upstream |
| Character chat, mods/stages, memory, suggestions | Existing upstream |
| Themes / per-character wallpaper | Implemented (presets + per-character) |
| Chat management / threads | Implemented: multi-chat drawer + import/export; branch management still uses reply swipes |
| Story mods | Per character: `mod_id` attaches a story mod; Aoi keeps the demo mod, Audrey has `mod_id: null` and shows no stage indicator or Story Mods access |
| Chat modes (Quiet/Balanced/Reactive) | Implemented; P0 guards verified |
| Thinking capture + expand/collapse toggle | Implemented |
| Inference thinking toggle (`no_think`) | Implemented |
| Hard stop (input/header/bottom bar) | Implemented |
| Self-prompt after reply | Fixed |
| Message edit / raw Continue / Regenerate / swipes | Implemented |
| Image gen + Image Studio (Krea 2; images leave chat) | Implemented |
| Generated images → Album + Studio (live) | Implemented; isolated test passed |
| Wallpaper persistence | Implemented |
| Album | Preview + set-as-wallpaper + delete implemented |
| Image Studio app | MVP; no video/edit yet |
| Animation Studio (MiniMax H3 i2v) | Implemented + real render verified (app 17) |
| H3 reference image edit | Implemented as `edit_image` tool; real render verified |
| llama-swap Backend app | Crash fixed; user reports it working |
| Model discovery / keyless ComfyUI | Implemented |
| Per-request model params | Implemented: JSON editor in **Global Settings** → `/api/model-params`, merged per request |
| Per-character samplers | Implemented: **[character]'s Chat Settings → Samplers**; temperature, min_p, top_p, nsigma, adaptive_p, top_k, DRY (multiplier/base/allowed length/last n), `reasoning_budget`, `reasoning_budget_message`; merged into chat and Continue requests |
| Global vs character settings | Implemented: LLM provider/model/API key, image gen, model params, post-history, and global instructions are global; chat/branches, samplers, and appearance are per character |
| Prompt stats / post-history instructions | Implemented (header token estimate; Settings textarea appended after history) |
| Cloud defaults blank | Partial |
| Vibe apps from chat | HTML sandbox implemented; apps are owned by the character that created them, with per-character app hiding; compiled React still dev-time; single-click icons |
| Runtime app registration/icons | Implemented for HTML sandbox (dynamic icons/windows) |
| Character card import | Implemented: character + card wallpaper + generated palette |
| Bundled default characters | Aoi + Audrey (Audrey active by default; original card wallpaper; no generated clips) |
| Card greetings / starting-message swipes | Implemented: imported/edited greetings, new-chat swipe before first user turn; LLM-generated starting follow-ups with a toggle |
| Avatar presentation | Implemented: card-only or emotion-animated (Audrey is card-only) |
| Mobile presentation | Implemented: portrait wallpaper, transparent chat, floating bottom bar, Immersion; starts maximized, chat raises above app windows, pull-to-max header drag, fixed-visibility header, transparency + blur, bubble opacity/blur; wallpaper x/y/zoom |
| Character canvas | Implemented: `show_canvas` centered sandboxed overlay + per-character desktop/canvas instructions; each assistant message and each swipe alternative carries its own canvas, with a **Show canvas** button |
| App visibility / scoping | Implemented: generated HTML apps carry `characterId`; Chat Settings → Apps hides any desktop app per character; CyberNews removed |
| llama-swap Backend app | Responsive mobile layout with model-list toggle, scrollable tabs/tables; windows clamp to the viewport |
| Terminal app | Implemented: app 20, xterm.js frontend, local PTY WebSocket (`/api/terminal`); loopback-only by default |
| Settings window | Implemented as standard **app 18** (`/settings`) opened by both gear buttons; no modal overlay or sticky footer bar |
| Reasoning extraction | Implemented for `thinking`/`reasoning`/`thought`, Gemma `<\|channel>thought ... <channel\|>`, and common pipe/start-of-turn thought tags |
| Global system instructions | Implemented: Settings textarea applied to every character (writing style, desktop/canvas conventions) |
| Built-in codegen loop | Not implemented (HTML tool bypasses it) |
| One standalone server (no sidecar) | Implemented: one dev process and one production preview process (dist + APIs) |
| Mobile phone shell | Implemented: full-screen apps; Back/Stop + Home + Chat + Settings + Recents; minimize/restore |
| Transparent character overlay (H3/keying) | Feasibility only |
| Character card → H3 reaction animations | Animation Studio + save-to-emotion mapping (automatic pipeline removed) |
| Dev/prod data model + media limits | Undefined |
| Full test program + model matrix | Executed: 161 unit tests + E2E app/chat/media pass; 8-model matrix (3 upstream failures) |

**Prioritized TODO**

P0 — Chat turn reliability
1. One tool call + one reply per turn in every mode. If a batch has a non-reply tool (e.g.
   `generate_image`), continue and force a `respond_to_user`; if the model returns empty/no tool
   calls, nudge or synthesize a reply.
2. High mode must finish turns: detect tool loops, steer to a terminal reply, never end silently on
   `maxIterations`.
3. Verify multi-turn roleplay reaches the mod stages (e.g. "stage 4") without stilted replies.
4. Regression tests: image-gen-then-reply, app-action-then-reply, stop mid-turn, each mode.
- **Message actions (main chat):** edit, Continue (**raw text completion only**; no prefill
  fallback), swipe, regenerate. Group chats are out of scope.
- **Reactive desktop:** default on now (default mode Reactive; the old binary toggle is now the
  mode button), with the hard stop as the safety. Aggressive loop guards apply to tool/app/codegen
  rounds; plain chat is permissive.
- **Inference thinking toggle:** separate from the display toggle; on by default; off means
  immediate replies (no reasoning request). Loop behavior can be tuned later.

P1 — Character apps (HTML sandbox) — revised
5. Add `create_html_app({title, html})`: store `{id, title, html, actions, events, icon}` and open a
   generic sandbox window instantly. No build, no registry edit, no Vite.
6. Inject a host bridge into the iframe: `vibe.ready(manifest)`, `vibe.setState(state)`,
   `vibe.emit(name, payload)`, `vibe.onAction(fn)`, `vibe.storage.get/set`. Iframe is sandboxed
   (`allow-scripts`, no same-origin); storage is host-mediated.
7. Include sandbox apps in `list_apps` / `app_action` / the runtime registry so the character can
   see and control them. Support `GET_STATE`; forward semantic events to the chat, throttled and
   filtered by chat mode.
8. Keep the original compiled `/vibe` workflow as an optional **developer-time** path (portable
   stage prompts, run via the built-in loop/pi); it is not used by the character's sandbox path.
   Reuse a trimmed analysis → HTML spec for character generation.
9. Test: character builds Snake in one turn; window opens; game-over/high-score events reach the
   character; agent can send START/PAUSE/GET_STATE.
- Backlog: a live observer model (own mode) that monitors desktop state/code and reports to the
  character.
- **Image tool state:** `generate_image` emits queued/generating/done/error and exposes
  cancel/regenerate/set-wallpaper/send-to-album interactions; the character can react in Reactive
  mode. (Blocking progress vs background job TBD.)
- **Exclude Backend:** the llama-swap Backend app does not report reactive events.

P2 — One standalone project
10. Merge the sidecar into one app server (Vite middleware mode in dev; static + `/api` in prod);
    remove `apps/server` as a separate process.
11. Move llm-proxy/session-data/llm-config/characters/mods/codegen/comfy/llamaswap into it; serve
    the app at `/`.
12. Decide the YAML config editor's fate (request-body params are the goal; likely drop it).

P3 — Data & storage
13. Decide prod session model: shared server-side vs per-browser local; implement one.
14. Media storage/quota/cleanup for images and videos.
15. Reset semantics: keep destructive (now confirmed) or preserve media; add Album "Set as
    wallpaper".

P4 — Image/video/character
16. Image Studio: 16:9 default, Krea 2 sane default, generic ComfyUI workflow runner (API JSON +
    dynamic inputs + Generate), video generation (H3), image editing (img2img).
17. Transparent desktop character overlay + chroma key + H3 green-screen workflow.
18. Character-card → H3 reaction-animation app (later) + animation studio.
19. Vision helper: Hy4 Flash EXL3 has vision; test with it.
- **Scene control:** the character can set/reset the scene wallpaper; the user can reset to the
  default; images are kept in galleries with delete. Chat instructions treat images as scene
  changes, not chat attachments.
- **Animation studio:** standing character left; emotion buttons right; prompt → H3 clip →
  accept/regenerate; expandable prompt with regenerate; H3 first+last frame = standing base for
  seamless loops.
- **Theme & wallpaper:** per-character wallpaper (Aoi room by default, not the spaceship);
  Catppuccin Mocha + dark-blue default; open-source theme presets; theme generated from the card
  image with contrast validation and preset fallback. Scope: chat panel + shell.

P5 — Testing program
20. Formalize the isolated test harness (temp HOME + separate port) into scripts.
21. Model matrix: **Hy4 Flash EXL3** (main; vision), Qwen Merlin, Gemma 31B, Gemma 26B,
    Nemotron 120B, GLM Flash, DeepSeek 4.1.
22. Vision: test Hy4 Flash EXL3 and other vision models; flag text-only models.
23. Per backend: one chat + one character image generation is the scope.
24. Overnight/at-work test windows are allowed.
25. All-features smoke: open every app, assert no page errors; static checks.

P6 — Smaller
26. Decide blank-default behavior on provider selection.
27. Verify thinking toggle with a real reasoning model.
28. Offer cleanup of earlier test artifacts in `~/.openroom`.
29. Built-in editor to create a generic assistant starting image — later, user's call.
30. Character-generated images should not render in chat; save them to the wallpaper/galleries
    only (the wallpaper is already set immediately).

**Decisions needed**

1. Prod storage: shared server session, or per-browser local (IndexedDB) with size limits?
2. Reset: destructive (current, now confirmed) or preserve media?
3. Vibe app v1 scope: just a page + icon, or also agent-operable actions/meta?

### User review notes

> **Thinking:** I would like to see the thinking and the toggle while the thinking is generating,
> to be honest.

> **Album:** Need this (a way to set the wallpaper from Album images).

> **Image Studio / workflows:** Need this (video/edit). Also consider being able to add ComfyUI
> workflow JSONs on the fly. If the LLM needs to help add one to the system (reformat the JSON to
> work with the app — not sure how it works), that would be an acceptable hacky fix.

> **Vibe-app interaction:** The LLM should be able to interact with all the vibe apps. I'm not sure
> where that stands.

> **Backend:** Seems to be working.

> **Model discovery / defaults:** We need to not focus on this system and the weird gated-ComfyUI
> quirk. We have standard ComfyUI set up now. Also make sure the app defaults are not my defaults —
> it should be the standard ComfyUI and llama.cpp ports.

> **Runtime app registration:** Can app icons be generated?

> **Character-card flow (H3):** I just tried image recognition and got
> `LLM error 503: {"detail":"#9 chat completion aborted. Maybe the model was unloaded? Please check
> the server console."}`. I switched models to Nemotron EXL3 and it seems to have caused this to
> fail; I suspect it was still set to Hy4 Flash and didn't update, or it needs a full chat reset.
> The flow should be: give card → suggest changing the card ratio with H3 image edit to the
> standing version the default character has → generate all the prompts for emotions → clicking a
> prompt starts image gen using the card as the first and last frame. The official MiniMax H3 video
> guide should be given to the model so it makes the video correctly.

> **Vision:** You will need to test image recognition; Hy4 doesn't have it.

> **Dev/prod:** Focus on dev.

> **P0 harness behavior:** I would like this to work a bit like a normal harness and not fly off
> the handle. This is where model choice comes in, because I'm not sure it wasn't a Hy4 issue. I
> assume things should work like pi — I've never had an issue with pi going crazy and adding too
> many messages. Maybe that's how the app is supposed to work, or maybe it's just how it looks in a
> turn-based chat vs a terminal harness. We'll need to think about this. But High mode should
> probably have parity with the original function of the app. The hard stop should solve any issues
> with that level of "high" now.

> **Turn behavior:** In normal mode she will do something like generate an image but not follow it
> with a message. Even on low, one tool call and one message should work. On high she doesn't seem
> to finish her turns and cannot vibe an app in an agent loop.

> **Roleplay depth:** Follow the conversation for several turns until the character reaches "level
> 4" (or whatever) and make sure the chat isn't stilted. She needs to be able to vibe one app.

> **P0 #2:** See above.

> **YAML config editor:** Yeah, kill this.

> **Prod storage:** We'll stick with server-side until proven otherwise. Focus on dev.

> **Reset:** Keep reset for now. I think reset session should go back to the default wallpaper. Not
> sure what that's about.

> **Model matrix:** It's not "test on a non-Qwen model" — think of it as a scale. Test different
> standard models on this system: Qwen Merlin, Gemma 31B, Gemma 26B, Hy4 Flash, Nemotron 120B, GLM
> Flash, DeepSeek 4.1. Nemotron Super Merlin is a good main test model: middle of the road, has
> vision, and very fast.

> **Backend testing scope:** For the backends, run through a chat and one image generation of the
> character. That's as far as it needs to go. You can test overnight or when I'm at work.

> **Per-browser local:** Let's not focus on per-browser local until the project is done. It might
> just be a nonstarter.

> **Reset goal:** Let's stick with a warning message for now. The end goal will probably be a
> long-term app with customization — like SillyTavern or Open WebUI, not feature parity with them,
> just some functionality. Users, and me, would prefer to keep all data forever and have control
> over what gets deleted.

> **Vibe-app intent:** I would like it to work the way it is intended. I don't see what the intent
> was if the Claude/Codex-only version didn't just make apps and add them to the desktop. If I
> prefer a different setup, we should figure that out after we get feature parity with the Claude
> Code version.

> **Starting image:** Use the built-in editor to make a starting image for a generic assistant
> character. Save for later or I will test myself.

---

## 1. What this fork is trying to be

1. **An optional llama-swap control app on the desktop (hidden by default).** A normal OpenRoom app (`src/pages/Backend/`)
   that lists models, loads/unloads/restarts them, streams logs/activity/in-flight requests, and
   edits per-model request params (stored in OpenBloom's own `models/*.json` and merged on the fly —
   never touching the host's `llama-swap` YAML config file). Plus agent-callable actions for the same.
2. **Background app codegen driven by a swappable harness.** The default is `pi`
   (`@earendil-works/pi-coding-agent`, an npm package — **not** klp, which is a separate
   feature-rich side harness), running against local models through llama-swap. The
   harness must ship with the app or be downloaded as a sidecar, never rely on a global
   binary that only exists on one machine.
3. **Local-first defaults.** Cloud API endpoints (OpenAI, Anthropic, Gemini, MiniMax, …)
   should not be pre-filled. Blank by default; user enters what they need.
4. **Local image generation via ComfyUI.** Replace the OpenAI/Gemini-only image provider
   with a ComfyUI provider (Krea 2 default) that talks to a local ComfyUI.
5. **Better OpenAI-compatible provider UX.** The settings UI should discover the model
   list from the endpoint (`GET /v1/models`) and let the user pick, instead of requiring
   the model id to be typed by hand.

Out of scope: self-swap of the running model (user configures that).

---

## 2. Repo map (verified)

```
OpenRoom/
├── apps/webuiapps/            the entire browser desktop
│   ├── src/components/        Shell (desktop icons), AppWindow, ChatPanel (agent + settings)
│   ├── src/lib/               SDK: llmClient, appRegistry, imageGen*, appGeneratorPlugin,
│   │                          codingAgent + agents/, backend/ (llama-swap client)
│   ├── src/pages/             one folder per app (Music, Chess, …, Backend)
│   ├── src/routers/index.tsx  route table (mostly unused in standalone Shell mode)
│   ├── vite.config.ts         ALL dev-server "/api/*" middleware lives here
│   └── nginx/default.conf     production static server
├── apps/server/               NEW sidecar (Node, :3001): llama-swap proxy + config + params
├── packages/vibe-container/   iframe SDK types; real runtime replaced by vibeContainerMock.ts
├── .pi/prompts/               vibe.md + import.md (pi workflow prompt templates)
├── .claude/                   the staged workflow engine (prompt/rules markdown only)
├── e2e/                       Playwright specs (app.spec.ts, backend.spec.ts)
├── docker-compose.yml         NEW: `server` service + `test` profile
└── trash/                     scratch debug scripts (untracked, ignore/delete later)
```

**There is no backend service in upstream.** Every server-side feature is a Vite
dev-server middleware plugin declared in `apps/webuiapps/vite.config.ts`:

| plugin | route | job |
|---|---|---|
| `llmConfigPlugin` | `/api/llm-config` | persist config to `~/.openroom/config.json` |
| `sessionDataPlugin` | `/api/session-data`, `/api/session-reset` | chat/memory/files under `~/.openroom/sessions/` |
| `llmProxyPlugin` | `/api/llm-proxy` | forwards browser fetch to `X-LLM-Target-URL` (chat + image gen) |
| `appGeneratorPlugin` | `/api/generate-apps` | SSE stream, background codegen |
| `jsonFilePlugin` ×2 | `/api/characters`, `/api/mods` | character/mod collections |
| `logServerPlugin` | `/api/log` | browser logs to `logs/debug-*.log` |

The fork added a real sidecar `apps/server/` (`server.mjs`) that currently covers only:

- `/api/llamaswap/*` → proxies llama-swap control routes (no CORS there),
- `/api/config/*` → read/write one model's YAML entry atomically,
- `/api/model-params` → per-model request params JSON under `~/.openroom/models/`.

Vite proxies those three prefixes to `:3001`. **Nothing else is proxied.**

---

## 3. What is implemented today (as-built)

Status of the earlier phase plan, verified against the code:

- **P0 Sidecar** — `apps/server/` exists with Dockerfile; compose service added.
- **P1 Backend app** — `src/pages/Backend/` registered as `appId 15`, icon `Server`,
  color `#7c3aed`. Actions in `actions/constants.ts`: `LOAD_MODEL`, `UNLOAD_MODEL`,
  `UNLOAD_ALL`, `RESTART_MODEL`, `REFRESH_MODELS`, `SELECT_MODEL`, `CANCEL_INFLIGHT`,
  `GET/SET_MODEL_PARAMS`, `READ/WRITE_CONFIG_ENTRY`.
- **P2 Per-model request params** — `~/.openroom/models/{id}.json`, merged into the request
  body by `llmClient.chatOpenAI()` via `backend/modelParams.ts`. No router restart.
- **P3 Router-entry editor** — scoped YAML read/write, validated, atomic replace.
- **P4 Coding-agent abstraction** — `src/lib/codingAgent.ts` defines `CodingAgent` +
  `AgentConfig`; adapters `agents/piCliAgent.ts` (`pi --mode json`) and
  `agents/claudeAgent.ts`. Factory defaults to `pi`.
- **P5 Summarize** — `appGeneratorPlugin.summarizeApp()` uses OpenAI-compatible
  `/chat/completions` on the router; falls back to the loaded model via `/running`.
- **P6 pi workflow** — `.pi/prompts/vibe.md` + `import.md`; generator appends the workflow
  protocol to each prompt. Card extraction restored as `.claude/scripts/extract-card.mjs`.
- **P7 Tests** — Vitest (client, SSE decoder, params merge, config paths) + Playwright
  (Backend app) + `Dockerfile.test` + compose `test` profile.
- **P8 ComfyUI / Krea 2** — local image generation, `/api/comfy` proxy, keyless local
  config. See 4.2.
- **P9 Model discovery** — `/v1/models` picker in Settings via `fetchAvailableModels()`.
  See 4.4.

Environment facts:
- `pi` is **1.5.0**, published as the npm package `@earendil-works/pi-coding-agent`
  (host install at `/home/vi/.local/bin/pi`). It is **not** a package.json dependency and is
  **not installed in any Docker image** — the codegen portability problem.
- llama-swap v250 on `127.0.0.1:8888`; control routes send no CORS headers, hence the proxy.
- The desktop app and sidecar are meant to run in Docker; dev/test can be bare metal.

---

## 4. The three new problems

### 4.1 "Vibing apps in the container doesn't work — LLM said it made Snake but no icon appeared"

This is not one bug; it's a chain of structural gaps. All verified in code:

**A. Codegen only exists in `pnpm dev`.** `/api/generate-apps` is a Vite
`configureServer` middleware (`appGeneratorPlugin.ts`). The production image
(`apps/webuiapps/Dockerfile`) is a **static nginx build** with no Node process and no
`/api/generate-apps` route at all. In a built/container deployment there is nothing to
call. The sidecar does **not** implement codegen either.

**B. `pi` isn't in the image.** `Dockerfile.test` installs only deps from the lockfile;
the prod Dockerfile is nginx-based; `apps/server/Dockerfile` copies the little Node server.
`PiCliAgent` spawns the `pi` binary from PATH, so inside a container it is `ENOENT`. The
agent reports errors, but a partly-successful or hallucinated run can still make the model
"claim" it generated the app.

**C. Generated files must land in the tree Vite is serving — and be compiled.** Even when
running Vite in a container, `PiCliAgent` writes into the dev-server process CWD. A static
container has no source tree; a dev container only helps if the repo is bind-mounted and
the codegen writes to the mounted path. New `src/pages/Snake/` files do not ship unless
rebuilt or served by the dev server.

**D. App icons are a STATIC TypeScript array.** This is the direct cause of "no icon":
`src/lib/appRegistry.ts` defines `APP_STATIC_REGISTRY` as a compile-time constant. Desktop
icons come from `getDesktopApps()` in `components/Shell/index.tsx`; `AppWindow` maps
`sourceDir → appId` at module load. Nothing scans `src/pages/` for new apps. A generated
page is invisible until its entry is added to that array and the bundle reloads.

**E. The workflow tells the agent it may NOT register the app.** The generator's system
prompt (`appGeneratorPlugin.ts`) says:
> "You may ONLY create and modify files under `src/pages/{AppName}/`."

and `.pi/prompts/vibe.md` says:
> "Write only under `src/pages/{AppName}/` for code stages."

But `.claude/workflow/stages/06-integration.md` instructs the agent to edit
`src/lib/appRegistry.ts` **and** `src/routers/index.tsx`. **Direct contradiction.** The
agent is scoped away from the one file that makes the icon appear. So even in a working
dev environment, the icon will not show up.

**F. Icon names are a fixed subset.** `Shell.tsx` `ICON_MAP` only knows a handful of lucide
icons; anything else falls back to `Circle`. Not fatal (the tile still renders if
registered), but a generated app won't get its intended icon.

**G. "error not found" on the laptop — RESOLVED (2026-11-30, by the user).**
Historically: the prod nginx config only serves `location /webuiapps/` (built with
`base=/webuiapps/` when `BIZ_PROJECT_NAME` is set), so `/` and every `/api/*` route
returned 404 in a static container, and `allowedHosts: true` only fixed Vite dev over LAN.
Marked fixed; retained here as context. The stale assessment that this blocked everything
is no longer current.

**What "fixed" looks like (recommended, in order):**

1. **Make app registration runtime data, not compiled code.** Add a manifest the Shell
   reads at load (and can refresh after codegen) — e.g. `~/.openroom/apps.json` or a
   generated `src/pages/apps.manifest.json` — mirroring how `meta.yaml` is already loaded
   at runtime. Codegen appends to it; Shell renders it; `AppWindow` maps by manifest.
   This removes the rebuild requirement for the icon.
2. **Give codegen a production home.** Either:
   - run `apps/webuiapps` as **Vite dev (not static)** in the container with the repo
     bind-mounted and `pi` installed in the image, or
   - move codegen into the sidecar (`apps/server`) operating on a mounted source tree, and
     trigger a rebuild/watcher.
3. **Install `pi` in the dev/test image** and mount the repo source so generated files are
   real and visible.
4. **Fix the scope contradiction:** allow the agent to write the manifest entry (or have
   the *host* append it after a successful run — safer). Update
   `.pi/prompts/vibe.md` and the system prompt to match stage 06.
5. **Expose the rest of `/api/*` in prod:** nginx `location /api/ { proxy_pass
   http://server:3001; }` and teach the sidecar to serve llm-proxy, llm-config,
   session-data, characters/mods, and generate-apps. Serve the app at `/` (or redirect).
6. **Icon fallback:** extend `ICON_MAP` or accept a color+emoji/svg from the manifest.

### 4.2 Local ComfyUI image generation — DONE (Krea 2, port 8189)

Current image stack:

- `src/lib/imageGenClient.ts` supports exactly `'openai' | 'gemini'`. OpenAI hits
  `/v1/images/generations`; Gemini hits `:generateContent`. Both go through
  `/api/llm-proxy` (dev-only).
- `DEFAULT_CONFIGS` hard-code cloud base URLs and models (`gpt-image-1.5`,
  `gemini-3.1-flash-image-preview`).
- `imageGenTools.ts` `executeImageGenTool()` **rejects when `config.apiKey` is empty**.
- `ChatPanel` Settings only persists the image config when `igApiKey.trim()` is non-empty.

**Verified live on this box (2026-11-30):**

- ComfyUI **0.45.0** on `127.0.0.1:8188`, RTX 5090, started with `--enable-cors-header
  --enable-assets --enable-manager`. CORS is therefore not the obstacle here.
- Krea 2 files are installed: `diffusion_models/krea2_turbo_fp8_scaled.safetensors`,
  `text_encoders/qwen3vl_4b_fp8_scaled.safetensors`, `vae/qwen_image_vae.safetensors`,
  plus the Krea 2 LoRA set. **Checkpoints folder is empty** — Krea 2 uses the split
  UNET/CLIP/VAE loaders, not a single checkpoint.
- Working Krea 2 Turbo graph (8 steps, cfg 1.0, euler/simple):
  `UNETLoader(type)` + `CLIPLoader(type="krea2")` + `VAELoader` → `CLIPTextEncode`
  (positive) / `ConditioningZeroOut` (negative) → `EmptyLatentImage` → `KSampler` →
  `VAEDecode` → `SaveImage`. Optional `LoraLoaderModelOnly` for style LoRAs. No
  `ModelSamplingAuraFlow` needed.
- **A custom node `custom_nodes/imagegen_gate` installs an aiohttp middleware that
  returns 403 on `POST /prompt`, `/queue`, `/interrupt`, `/free`, `/upload/*` unless the
  request carries `X-ImageGen-Token`.** Read-only endpoints (`/object_info`, `/history`,
  `/view`, `/system_stats`) remain open. The gate defers to a separate "ImageGen app" fair
  queue at `http://localhost:8080/forge/*` (MrJackSpade ImageGenerationServer) and its
  header comment explicitly warns that bypassing it has already locked up the GPU once.
- **The ImageGen app is not installed here.** `/mnt/4TBINLAND/COMFY/imagegen/imagegen/bin/`
  is empty (only README/scripts are present), and nothing listens on `:8080`. So today
  there is no permitted enqueue path: direct ComfyUI is gated and the fair-queue app is
  absent.
- The gate token literal is visible in `imagegen_gate/__init__.py`. **Do not use it to
  bypass the queue** — it is a deliberate safety boundary on a shared GPU, and the gate
  note says so explicitly.

**Resolved:** the user launched a second, open ComfyUI on **`:8189`** with Krea 2, so Open
Goon targets that and the `:8188` gate is left untouched.

Implemented:
- `imageGenClient.ts`: `ImageGenProvider` now includes `comfyui`; `buildKrea2Workflow()`
  builds the Krea 2 Turbo API graph (split `UNETLoader` + `CLIPLoader(type="krea2")` +
  `VAELoader`, `ConditioningZeroOut` negative, 8-step `KSampler` euler/simple, optional
  `LoraLoaderModelOnly`). `generateImageComfyUI()` submits `/prompt`, polls `/history`,
  and downloads `/view` as base64.
- Defaults: `http://127.0.0.1:8189`, model `krea2_turbo_fp8_scaled.safetensors`.
- New same-origin proxy `/api/comfy` (target in `X-Comfy-Target-URL`): Vite middleware for
  dev, `apps/server` route (default `COMFY_URL` 8189) for the sidecar; GET/POST and binary
  `/view` responses supported.
- Keyless local: `executeImageGenTool()` no longer requires an apiKey for `comfyui`;
  Settings persists the image config whenever a base URL is set. Default image provider is
  ComfyUI.
- Tests cover the ComfyUI defaults and the Krea 2 graph. Verified end-to-end through the
  proxy against `:8189` (1.18 MB PNG).

### 4.3 Remove cloud defaults; make defaults blank — PARTIAL

Done:
- LLM settings now open on `llama.cpp` with blank `baseUrl`/`model` (no cloud pre-fill).
- Image settings now open on ComfyUI (localhost:8189) instead of Gemini.

Still pre-fills a cloud endpoint when a provider is *explicitly selected*:
- `ChatPanel.handleProviderChange()` calls `getDefaultProviderConfig(p)`; picking OpenAI
  fills `https://api.openai.com/v1`, etc.
- `handleIgProviderChange()` similarly fills OpenAI/Gemini image defaults.
- `llmModels.LLM_PROVIDER_CONFIGS[*]` and `imageGenClient.DEFAULT_CONFIGS` still carry the
  cloud URLs/models as the catalog.

**Plan:** decide whether selecting a provider should stay blank (user types the URL) or
keep filling the catalog value; if blank, stop calling the `getDefault*Config` helpers in
the change handlers while keeping the preset model *names* as suggestions.

### 4.4 Model discovery for OpenAI-compatible endpoints — DONE

- `llmClient.fetchAvailableModels(config)` GETs `<baseUrl>/v1/models` (or `/models` when the
  base already ends in a version) through `/api/llm-proxy`; parses `data[].id` / `models`;
  de-dupes and sorts. Sends Bearer auth, or `x-api-key` + `anthropic-version` for
  Anthropic-shaped providers.
- Fixed `llmProxyPlugin` to omit the body on GET/HEAD (every proxied request previously
  carried a body, which breaks GET).
- Settings: the Model row has a `↻` button that fetches the server's models into a
  dropdown, with loading/error states; presets and manual entry remain the fallback.
- Verified against llama-swap: `GET /api/llm-proxy` → 46 models. Unit tests cover URL shape,
  dedupe/sort, auth headers, blank base, and non-OK responses.

---

## 5. Risks / constraints

- **Control routes have no CORS** on llama-swap v250 (`/running`, `/api/*`, `/logs`,
  `/api/events`); the sidecar is required.
- **Config edits start processes.** Keep scoped entry + YAML validate + atomic write +
  explicit restart.
- **`pi` permissions** are its own model; keep a non-interactive mode (`--mode json
  --no-session --approve`) and a defined tool scope.
- **Concurrency is 1** (deliberate): llama-server entries use `--parallel 1`; one pi
  subprocess per task; Vite watcher is unwatched during a batch.
- **Two call paths** if we keep direct inference + sidecar control; must recheck CORS on
  llama-swap upgrades.
- **Registration authority:** editing shared `appRegistry.ts` is the collision point. A
  runtime manifest is both the icon fix and the concurrency fix.

---

## 6. Open questions

1. Codegen home in prod: Vite-dev container vs sidecar-driven codegen + rebuild?
2. App registry: runtime JSON manifest vs a generated TS file + forced reload?
3. Who writes the manifest — the agent, or the host after a successful run?
4. ComfyUI workflow template: fixed txt2img graph, or selectable per checkpoint?
5. Blank default: no provider selected, or default to a local `llama.cpp`/router entry?
6. Ship a real production container (decides how much of `/api/*` must move into the
   sidecar) or keep the fork dev-first?

---

## 7. Dev / test commands

| Command | Description |
|---|---|
| `pnpm dev` | Vite dev → `http://localhost:3000` (all `/api/*` work) |
| `pnpm build` | Production static build (no `/api/*`) |
| `pnpm lint` / `pnpm pretty` | ESLint --fix / Prettier |
| `pnpm test:e2e` | Playwright at repo root |
| `pnpm --filter @openroom/webuiapps test` | Vitest |
| `docker compose up server` | Sidecar on `:3001` (llama-swap proxy + config + params) |
| `docker compose --profile test up test` | Vitest inside the Playwright test image |

Notes:
- Upstream `CLAUDE.md` sets a high bar: unit tests green, high coverage on touched code,
  e2e for impacted flows.
- `.claude/thinking/` is created at runtime. `.claude/rules/data-interaction.md` exists but
  lives outside `.claude/workflow/rules/`, where the pi prompt looks for rules.
- `packages/vibe-container/` is a stub; the real SDK is `src/lib/vibeContainerMock.ts`.
- **NODE_ENV must be `development` for dev.** An ambient `NODE_ENV=production` makes Vite
  optimize React for production, so `react/jsx-dev-runtime` exports `jsxDEV = undefined`
  and the SPA blank-screens with `TypeError: _jsxDEV is not a function`. `run.sh` and the
  `webuiapps` `dev` script force `NODE_ENV=development`; production builds use a separate
  `node_modules/.vite-build` cache so they cannot poison the dev optimize cache. Clear
  `apps/webuiapps/node_modules/.vite` if a stale cache ever causes the blank screen.

---

## 8. How codegen works: Claude Code vs pi vs a raw API

This is the part worth being precise about, because "pi instead of Claude Code" changes
*where the agent loop runs*, not just which model answers.

### What the original code does

`src/lib/appGeneratorPlugin.ts` runs inside the **Vite dev server** (Node). For each app it:

1. Calls `summarizeApp()` — a direct HTTP `POST /chat/completions` to whatever LLM is
   configured. This is a plain API call; no agent involved. (Upstream called Anthropic
   `/v1/messages`.)
2. Builds a prompt + appends `.pi/prompts/vibe.md` (the staged workflow).
3. Hands that to a **coding agent** and streams its events over SSE to the browser.

The original coding agent is `@anthropic-ai/claude-agent-sdk`'s `query()`:

- It is a **prebuilt agent runtime**, not an API wrapper. It owns the loop: prompt → model
  → tool calls → execute tools → feed results back → repeat until done.
- Tools are real host tools (`Read`, `Write`, `Edit`, `Glob`, `Grep`, `Bash`, `Skill`).
  `permissionMode: 'bypassPermissions'` lets it write files without prompting.
- The model is Anthropic's; the SDK authenticates with an Anthropic-style key/endpoint.
- So "Claude Code as the coding agent" = *Anthropic supplies both the agent harness and the
  model*. The lock is that the harness is imported directly, with no interface.

### What pi is

`pi` (`@key-lime-pi`, host binary at `/home/vi/.local/bin/pi`, v1.5.0) is the **same kind
of thing**: an agent runtime with its own loop, tools, permissions, session handling, and a
CLI (`pi --mode json` emits JSONL events). Crucially, pi is **model-agnostic** — you point
it at any provider (llama-swap, OpenAI-compatible, etc.) and it runs its loop against that.

### How this fork switches agents

`src/lib/codingAgent.ts` defines a tiny interface:

```
CodingAgent.run({ prompt, systemPrompt, cwd, maxTurns, model, signal })
  -> AsyncIterable<CodingAgentEvent>   // text | tool | result | error
```

Two adapters implement it:

- `agents/claudeAgent.ts` — wraps the Anthropic SDK `query()` (the old path).
- `agents/piCliAgent.ts` — `spawn('pi', ['--mode','json','--no-session','--approve', ...])`
  and decodes the JSONL event stream into the same `CodingAgentEvent`s.

`createCodingAgent()` picks one from the `agent` block in `~/.openroom/config.json`
(default `pi`). The generator code is unchanged above the interface: summarize → prompt →
stream events → SSE. So the abstraction is the actual "unlock"; it works with Claude Code,
pi, or any future adapter.

### The three possible model paths (this is the useful mental model)

Think of codegen as **agent harness** × **model backend**:

1. **Cloud harness + cloud model (upstream).** Claude Agent SDK → Anthropic. No local
   anything. Requires an Anthropic key.
2. **Local-capable harness + any model (the fork's pi path).** `pi` runs as a child process
   of the dev server; pi's loop calls whichever provider it is configured for. If pointed
   at llama-swap (`http://127.0.0.1:8888/v1`), the model is local; if pointed at an API,
   it's remote. Claude Code *could* also be pointed at a compatible gateway, but the SDK
   path is Anthropic-shaped.
3. **No harness, raw API (summarize step).** `summarizeApp()` is already this — a single
   `chat/completions` call. It does no tool use; it just produces text. That's why it was
   easy to move to OpenAI-compatible.

### Why the container reproduction failed (ties back to 4.1)

The agent loop runs in the **dev-server process**, not the browser. That has hard
consequences:

- In a **static nginx container** there is no Node process, so there is no agent loop and
  no `/api/generate-apps`. Nothing to run pi (or Claude) from.
- In a **dev container**, `pi` must be installed *inside* the image (it isn't), and it must
  write into the **same mounted source tree** Vite serves. A built `dist/` won't pick up
  new page files.
- Even when files *are* written, the desktop icon comes from the static
  `APP_STATIC_REGISTRY` (4.1 D/E), which the agent is currently forbidden to edit.

So: the pi swap itself is sound and works in `pnpm dev` on the host. The failure is the
**execution environment** (no Node/codegen in prod) plus **static registration**. Fixing
those is what makes "vibe an app in the container" actually surface an icon.

### Practical rule of thumb

- **In-app chat agent** (operating existing apps) = browser → `/api/llm-proxy` → your
  model. No coding harness.
- **App generation** = dev server → `CodingAgent` (pi/claude) → host tools → files.
- **Model choice is orthogonal** to harness choice as long as the harness can speak the
  provider's API. pi gives you that freedom; the Claude SDK binds you to Anthropic's shape.

---

## 9. Work log — 2026-12-01 (bug fixes)

- **Self-prompt loop fixed.** `runConversation` now ends the turn as soon as a
  `respond_to_user` is delivered instead of calling the model again (previously up to 10
  extra calls). Verified with a headless mocked-LLM test: exactly one proxy call per reply.
- **Hard stop.** While generating, a red Stop appears in the Shell bottom bar (plus the
  input's Stop and a header Stop). It aborts the in-flight request, clears the action
  queue, and sets a latch so nothing re-prompts until you send again. Verified headlessly:
  one call, generating state ends, input re-enabled.
- **Backend router manager no longer crashes.** The sidecar died with
  `ERR_HTTP_HEADERS_SENT` when the Backend SSE client disconnected; the proxy now tolerates
  closed responses and the process guards unhandled rejections/exceptions. Verified: models
  load, and `:3001` stays up after the Backend window closes.
- **Wallpaper persists.** `SET_WALLPAPER` already wrote `/wallpaper/state.json`; Shell now
  reads it on mount instead of resetting to the stock wallpaper.
- **`generate_image` works with keyless ComfyUI.** The tool was gated on `apiKey`; it is now
  enabled for `provider: comfyui`.
- **Still open:** generated images aren't added to Album and there is no wallpaper picker
  from Album; the chat agent has no codegen tool, so "ask the character to make a snake
  game" cannot produce a vibe app; fast/small models can still ramble if context fills.

## 10. Chat modes — proposal

The binary "report user actions" toggle is too coarse. Proposed three named modes that
control *how reactive* the assistant is:

| Mode | Reacts to | Turns per event | Tool iterations | Notes |
|---|---|---|---|---|
| Low (Quiet) | only your typed messages | 1 | small (≤3) | no app-event prompts; pure chat + requested tool work |
| Medium (Balanced, default) | explicit actions inside apps | 1 | ~4 | ignores ambient events: window open/close, focus, wallpaper |
| High (Reactive) | everything you do | 1 | up to 10 | can act on ambient events; never re-prompts after a reply |

Implementation sketch:
- Replace the bottom-bar radio toggle with a 3-way mode control (persisted per user).
- Map mode → (a) which `onUserAction` events are enqueued (filter by app/action type:
  OPEN_APP/CLOSE_APP only in High; explicit app actions in Medium/High; none in Low),
  (b) `maxIterations`, (c) optionally reasoning effort.
- Hard rule for every mode: one `respond_to_user` ends the turn (already enforced).
- The hard stop stays independent of mode.

**Implemented (2026-12-01):** the bottom-bar button cycles Quiet → Balanced → Reactive and
persists. Quiet suppresses app-action turns; Balanced ignores OS open/close; Reactive allows all.
Tool iterations are 3 / 4 / 10. A reply still ends the turn; the hard stop is independent.
Default mode: **Reactive** (desktop reactions on), matching the original app.

---

## 11. Work log — 2026-12-01 (round 2)

- **Chat modes implemented** (see §10).
- **Thinking display implemented.** `llmClient` now captures reasoning from
  `reasoning_content` / `reasoning`, ` thinking` blocks, and Anthropic `thinking` blocks. It is
  stored on `DisplayMessage.reasoning` (persisted) and rendered behind a global Brain toggle in
  the chat header (expand/collapse all). Verified headlessly: hidden → shown → hidden.
- **Image Studio app (appId 16).** `src/pages/ImageStudio/` — text-to-image via ComfyUI Krea 2,
  gallery at `apps/imagestudio/data/images/{id}.json`, "Set wallpaper" (persisted via
  `SET_WALLPAPER`), "Send to Album" (`apps/album/data/images`), and a character-card helper that
  asks the configured vision LLM to write a prompt from an uploaded image. Registered with icon
  `Sparkles`; meta/guide seed for the agent. Video and editing are not wired yet.
- **ComfyUI 403 fixed.** ComfyUI rejects cross-origin POSTs that carry `Origin`; `/api/comfy`
  (Vite and sidecar) now strips `origin`. Verified with a real generation.
- **Real-model test (non-Qwen).** App chat against the already-loaded
  `Hy4-flash-W4A16-Merlin`: one model call, no self-prompt, reply rendered, thinking captured.
- **Generated images now reach the galleries.** `generate_image` writes
  `{id, prompt, src, createdAt}` into `apps/album/data/images` and
  `apps/imagestudio/data/images` and fires `openroom-gallery-updated`; Album and Image Studio
  refresh live. Upstream only saved to `generated-images`, which is why they never appeared.
- **Reset safety.** "Reset session" now confirms; it is upstream-destructive (deletes the whole
  session dir, including images). "Clear chat" is the non-destructive option.
- **Isolated gallery test.** With `HOME=/tmp/openbloom-test` on `:3100`, a chat `generate_image`
  (mocked LLM, real ComfyUI) produced Album 0→1 and Image Studio 0→1 live, in 2 model calls with
  no page errors; the real `~/.openroom` was untouched and the test data was removed afterwards.
- Headless results: Image Studio generated a real image, set it as wallpaper, sent it to Album
  (Album showed 1 image), vision helper filled the prompt; chat modes cycled
  MED → HI → LOW → MED; 158 unit tests pass, lint 0 errors, build succeeds.

## 12. Transparent character animations — feasibility

**Yes, feasible, with caveats.** H3 is on the `:8189` ComfyUI endpoint: diffusion
`minimax_h3_fl2va_pruned_int8_convrot`, image `minimax_h3_image_pruned_int8_convrot`, text
encoder `qwen3vl_32b_minimax_h3_*`, video VAE, and 4-step/8-step turbo LoRAs. Nodes include
`MiniMaxH3ImageToVideo`, `MiniMaxH3ReferenceToVideo`, `MiniMaxH3ContextWindows`, and templates
exist (`video_minimax_h3_t2v`, `_i2v`, `_r2v`, …).

H3 returns **RGB video with no alpha**, so transparency must come from keying or matting.

Recommended MVP:
1. **Generate on a flat chroma background.** Prompt for "flat pure green (#00FF00), even light,
   no shadows, static camera, full body, seamless loop", then adapt an H3 i2v/t2v API workflow
   from the bundled template (turbo LoRA, ~768p) to produce short reaction clips.
2. **Desktop overlay.** Add a `DesktopCharacter` layer in Shell: absolutely positioned above the
   wallpaper, below windows and chat. Play the clip muted + looped on a `<canvas>` that keys out
   green per frame (tolerance + despill), or use a WebGL shader for speed.
3. **Emotion mapping.** Reuse `resolveEmotionMedia` to swap clips on emotion changes.
4. **Storage.** Keep clips under session assets and persist the mapping.

Caveats:
- Diffusion greens are not perfectly flat (gradients, shadows, green spill, motion). Keying needs
  tolerance/despill and careful prompts; artifacts are likely.
- H3 generation is slow and VRAM-heavy; each clip is a job, not a button tap.
- A cheaper fallback: a single keyed PNG portrait with subtle CSS idle motion, plus a few short
  keyed clips for major emotions.
- Alternative matte route: run a background-removal pass (RMBG-class) per frame; better edges,
  much heavier.

Bottom line: overlay + chroma-key playback is straightforward; the real work is producing good
green-screen H3 clips and tuning the key. The overlay/keyer can be built first, with H3
generation wired afterward.

## 13. Where data lives (and why tests can touch your session)

OpenRoom is a browser SPA, but in **dev** the Vite server also runs middleware that persists data
to disk. That is the "backend" you noticed:

- `/api/session-data` reads/writes `~/.openroom/sessions/{char}/{mod}/...` (chat.json, memories,
  per-app files, generated images).
- `/api/llm-config` reads/writes `~/.openroom/config.json`.
- `/api/session-reset` deletes `~/.openroom/sessions/{char}/{mod}` recursively.

So chat history, gallery entries, and generated images survive reloads because they are on disk.
A headless test that uses the same dev server and the default character/mod writes into that same
session. Tests must run against an isolated HOME (see §14).

Upstream semantics: **Reset session is destructive.** It removes the whole session directory,
including `apps/album/images`, `apps/imagestudio/images`, and `generated-images`. "Clear chat"
(trash icon) clears only the conversation. Reset now asks for confirmation.

## 14. Testing protocol

Every change is tested at three levels, in this order, before it is called done:

1. **Static**
   - `pnpm --filter @openroom/webuiapps test` (Vitest)
   - `pnpm exec eslint <touched files>` (0 errors)
   - `pnpm --filter @openroom/webuiapps build`
2. **Headless smoke (isolated data)**
   - Start a second dev server with a throwaway HOME so the real session is untouched:
     `HOME=/tmp/openbloom-test pnpm --filter @openroom/webuiapps dev -- --port 3100 --strictPort`
   - Playwright: load `/`, assert no `pageerror`, open each app (Backend 15, Album 8,
     Image Studio 16) and assert its window renders.
3. **Feature checks**
   - **Chat:** mock `/api/llm-proxy` for determinism — one reply ends the turn (no self-prompt),
     the hard stop aborts, thinking shows/hides via the Brain toggle, and chat modes cycle
     Quiet/Balanced/Reactive and gate user-action turns.
   - **Images:** generate via Image Studio and via the chat `generate_image` tool; assert the image
     appears in **both** Album and Image Studio (live via `openroom-gallery-updated`), and that
     "Set wallpaper" persists after reload.
   - **Reset:** verify "Clear chat" keeps images and "Reset session" (with confirm) wipes them.
   - **Backend:** models list loads; the sidecar stays up after the SSE client disconnects.
   - **Real model:** one run against a loaded non-Qwen local model (e.g. Hy4-flash) to catch
     tool-loop/format issues that mocks miss.
4. **Report** the exact selectors/assertions and any failures; never leave test data in
   `~/.openroom`.

Test helpers live in the session scratchpad; durable e2e specs go in `e2e/`.

## 15. Chat management — agreed design

Replaces the one-chat-per-`char × mod` model with proper threads. Server-backed (SQLite),
single-user per instance, cross-device.

### Schema
```
characters(id, name, avatar, config_json, created_at, updated_at)
scenarios(id, character_id, name, config_json)          -- current "mods"
chats(id, character_id, scenario_id, title, model,
      preset_json, pinned, archived, created_at, updated_at, last_message_at)
messages(id, chat_id, seq, role, content, reasoning,
         tool_calls_json, asset_ids_json, parent_id, swipe_index, created_at)
chat_state(chat_id, scenario_state_json)                -- per-chat stage progress
assets(id, scope_type, scope_id, kind, path, mime, size, created_at)
```
`parent_id`/`swipe_index` are added now for future branches/swipes without a schema rewrite.

### UX
- ChatPanel header **Chats** drawer: new chat, search, grouped by character, rename, pin, archive,
  delete, export. A full Chats app comes later.
- Switching chats does **not** close app windows or reset the desktop — only the conversation
  changes.
- New chat: pick character + scenario, seed prologue/opening replies, auto-title from the first
  user message (truncate first; LLM titles later).
- Delete: archive by default; permanent delete behind the existing confirmation.

### Agreed defaults
- App data and wallpaper are **per character**; conversation and scenario progress are **per chat**.
- A chat binds to a character + scenario at creation; changing scenario later starts a new chat or
  resets stage state rather than mutating history.
- Export: native JSON + Markdown first; SillyTavern JSONL later.
- Search: title/message `LIKE` first; SQLite FTS5 later.
- Auto-title: truncate the first user message; LLM-generated titles later.
- Migration: each existing `chat.json` becomes one chat row, titled from its first message.
- Per-chat model/preset fields are stored now; the UI arrives with model control.
- Messages are written per message (append/edit/delete), not whole-chat rewrites.

### Future roadmap (post-v1)
- **Main chat (SillyTavern parity):** message editing, **Continue**, swipes/regenerate, guided
  generations, checkpoints, prompt stats (model + token counts), post-history instructions,
  branches, image upload into chat. No story-string system. Group chats are out of scope.
- **Continue** must use **raw text completion only** (no chat-prefill fallback). It appends to the
  existing message; if the model doesn't hit a stop token, the user stops and edits. No new
  thinking block.
- **Future desktop chat app:** Open WebUI-style branching and multi-model comparisons (regenerations
  belong in the main chat).
- **Customization:** model-rendered HTML in chat (sanitized; XSS risk), and chat bar
  theming/recoloring.
- **Multi-message replies (optional):** a delimiter or a bounded number of `respond_to_user` calls
  per turn, rendered as separate bubbles.
- **Reactive desktop cadence/budget:** the toggle ships now; scheduled/autonomous cadence is later.
- **Remote harness (backlog):** optional terminal app (server-side PTY + xterm.js) so the instance
  can act as a remote harness; auth-gated and sandboxed. May be scrapped.

## 16. Turn model (P0) — locked

A turn = one user message → one or more model/tool rounds → **exactly one user-facing reply**.
- Non-reply tools (`generate_image`, `app_action`, file writes, codegen) do not end the turn.
- `respond_to_user` ends the turn; if several appear in one batch, the **last** wins.
- Forced reply at max rounds, at 3× the same tool signature, or after 3 empty/no-reply rounds:
  nudge the model first, then synthesize a short reply from the last tool result.
- Pre-reply round budgets: Low 3, Medium 4, High 10. One reply regardless; the hard stop aborts.
- Long tools (codegen) block the turn with progress and stay abortable, then the model replies.
- Plain text with no tool calls is the reply; tool errors feed back; each round/tool/result is
  logged.
- Loop guards apply to tool/app/codegen rounds; plain chat is permissive. Manual Continue/swipe/
  regenerate are message actions, not turn loops, and do not consume reply rounds.

## 17. Vibe apps — original intent (clarified)

The upstream README is explicit: the Vibe Workflow runs in **Claude Code CLI**
(`/vibe AppName …`), not the in-app chat. The chat panel is for **operating** existing apps;
creating apps happens in the development environment (Claude Code edits source, registers the
app, and the desktop picks it up after reload/build).

`/api/generate-apps` exists as a Vite middleware (`appGeneratorPlugin`) but **nothing in the
frontend calls it** — a repo-wide grep finds only the plugin definition. It is effectively
orphaned/internal.

So “the character can’t trigger app generation” matches upstream. Character-driven codegen is a
**fork extension**, not parity.

Therefore P1 has two layers:
1. **Parity:** make the `/vibe` workflow work with local models (built-in loop), write the page,
   and register it so the icon appears. This is the upstream intent.
2. **Extension:** expose the same job as a chat tool so the character can trigger it.

Both should share one codegen job API/harness; `/api/generate-apps` can be repurposed for it.

## 18. Character-generated apps — HTML sandbox (decided)

Character-created apps are **single-file HTML/CSS/JS** rendered instantly in a generic sandboxed
window. Compiled React apps remain developer-made (the user asks the coding assistant). This drops
character-driven compiled codegen from scope.

Bridge (host ↔ iframe, via postMessage):
- `vibe.ready(manifest)` — declare title, icon, actions, events, initial state.
- `vibe.setState(state)` — snapshot; host caches; agent can query `GET_STATE`.
- `vibe.emit(name, payload)` — semantic event (e.g. `game_over`, `high_score`); forwarded to the
  character, throttled and filtered by chat mode.
- `vibe.onAction(fn)` — receive agent/host actions (`START`, `PAUSE`, …).
- `vibe.storage.get/set` — host-mediated persistence (opaque-origin iframes can't safely use
  localStorage).

Visibility/control: sandbox apps are included in `list_apps` and `app_action`, with the same
meta/action model as built-ins. State snapshots and events are what let the character “see” a game
or dashboard.

Security: iframe `sandbox="allow-scripts"` (no `allow-same-origin`), postMessage allowlist, no top
navigation; generated code can be anything, but it runs isolated. Storage/actions go through the
host.

Original Claude workflow: the staged prompts are portable markdown; keep them as an optional
developer-time path for compiled apps. For character apps, a trimmed “requirement → HTML” prompt is
enough; no architecture/registry stages.

Backlog: a separate live observer model/mode (Clef/JEV-like) that watches desktop state and running
code and reports to the character. Resource-heavy; opt-in.

## 19. Stateful tools and reactions

- `generate_image` becomes stateful: emit `queued`, `generating` (progress if available), `done`
  (image id/url), `error`. In Reactive mode these reach the character, which can react.
- Character interactions: cancel, regenerate, set wallpaper, send to Album. Whether generation is a
  blocking tool (P0) or a background job with status polling is still TBD; the state events and
  interaction tools are the requirement.
- The llama-swap **Backend app is excluded** from reactive event reporting (loading/unloading
  models shouldn't make the character talk).

## 20. Data layout, backup, and export/import

Canonical data is a **portable directory** (the Docker volume). SQLite is a rebuildable index and
job queue, not the only copy. This refines the earlier “SQLite canonical” idea.

```
DATA_DIR/
  config.json
  characters/{id}/character.json, avatar.*
  scenarios/{id}.json
  chats/{characterId}/{chatId}/chat.jsonl, settings.json, attachments/
  apps/{characterId}/{appId}/app.html, app.json, state.json, data/
  media/generated/{id}.png|mp4
  index.sqlite            # rebuildable (search, queue, metadata cache)
  backups/
```

- **Drag-and-drop:** copy the whole volume. On start, rebuild `index.sqlite` if missing or stale.
  For a consistent snapshot while running, use the backup endpoint (SQLite `VACUUM INTO` / backup
  API) or stop the instance.
- **Individual export:** character bundle (JSON + assets), chat bundle (JSON/JSONL + attachments +
  reasoning/tool calls), vibe app bundle (HTML + manifest + state). Zip downloads.
- **Full export:** logical archive with `manifest.json` (schemaVersion, appVersion, createdAt) plus
  the directory tree. Import validates the manifest and migrates schema.
- **Import:** drop a folder/file, or upload a zip; per-item merge or replace.
- **Secrets:** API keys/tokens are excluded from exports by default; optional include.
- **Writes:** atomic (temp + rename); messages append to `chat.jsonl`; index updates asynchronously.
- Deleting `index.sqlite` is safe; it rebuilds from files.

Tradeoff: file-first storage needs atomic writes and index maintenance, but gives the
drag-and-drop, human-readable data the project wants. Single-user instances make this simple.

## 21. Scenes, ComfyUI workflows, and the animation studio

**Scenes/wallpaper**
- The character can change the scene wallpaper (`SET_WALLPAPER`) and reset it to the default
  (`RESET_SCENE`). Character-chat instructions: generated images are scene changes, not chat
  attachments; set/reset the wallpaper; keep images in the galleries.
- Scene state is per character. The user gets a reset-to-default button/toggle in the Shell.
  Reset session returns to the default wallpaper.
- All images are kept in galleries with delete; backend storage is cheap. Quotas/cleanup later.
- A full-screen presentation/popup can be a future HTML vibe app.

**ComfyUI workflows on the fly**
- Universal: `/object_info` exposes node schemas. Saved workflows depend on the build (client-side
  storage or newer `/userdata`); templates ship in the `comfyui_workflow_templates` package.
- The live ComfyUI endpoint wasn’t responding during this session (000), so the exact
  `/userdata`/template endpoints must be verified when it’s up.
- v1: import/paste an **API-format** workflow JSON; parse literal inputs; render a dynamic form +
  Generate; run via `/prompt`; show image/video. UI-format workflows need conversion to API format
  (or “Save (API Format)” guidance).
- Krea 2 stays the sane built-in default; default resolution **16:9** (e.g. 1280×720).

**Animation studio (compiled app, later)**
- Layout: standing character left; emotion buttons right; clicking an emotion generates a prompt,
  then an H3 image-to-video clip shown to the right; Accept sets that emotion animation;
  Regenerate retries.
- Expandable prompt box under the image with a “Regenerate prompt” button.
- H3 uses **first + last frame = the standing base**, so idle clips start and end on the same pose
  and transition seamlessly.
- Feed the official MiniMax H3 guide to the model so it builds the workflow/prompt correctly.
- Transparent/chroma-key backgrounds later.

## 22. Themes, wallpaper, and card generation — verified

Verified 2026-12-01:
- `audrey.png` is a **400×600 WebP reference image**, not a PNG SillyTavern card (no metadata).
  Converted to PNG for testing.
- **Hy4 Flash EXL3 vision works.** With `reasoning_effort: "no_think"` it returned valid JSON
  (name, description, tags, palette, standing_prompt) in **8.3 s**. The palette is autumn
  orange/brown, matching the image. `reasoning_effort: "none"` is rejected; valid values are
  `no_think`/`high`.
- **Thinking toggle mechanism:** per-model request parameter. For this model, send
  `reasoning_effort: "no_think"` when thinking is off; omit/high when on.
- ComfyUI `:8189` is up. H3 image edit template (`image_minimax_h3_image_edit`) and H3
  first/last-frame template (`api_minimax_h3_flf2v`) exist. Image edit uses
  `minimax_h3_image_pruned_int8_convrot` + `qwen3vl_32b_minimax_h3` + `minimax_h3_image_vae`,
  6 steps; recommends ~16 MP (4 MP minimum) and is heavy. Templates are **UI format**; the runner
  needs API-format graphs (or conversion).

Theme/wallpaper plan:
- Default **Catppuccin Mocha** with a **dark-blue accent**.
- Presets (all open source): Catppuccin (Mocha/Latte/Frappe/Macchiato), Gruvbox, Nord, Dracula,
  Tokyo Night, One Dark, Solarized.
- Scope for this build: **chat panel + shell** (desktop chrome). Full app-wide theming later.
- Per-character theme: preset id or custom palette; generated at character creation from the card
  image (vision palette) with contrast validation and nearest-preset fallback.
- Aoi: Catppuccin blue. Audrey: generated autumn palette.
- Per-character wallpaper: Aoi room by default; new characters get a standing image/theme
  background; scene changes are per character; user can reset to default.

Assessment: themes (chat+shell) + per-character wallpaper + generated palette are reasonable for
this build. The animated-card pipeline is the large piece (H3 image edit + flf2v, heavy GPU); phase
it after the core.

**Update:** the automatic card→H3 pipeline was removed from scope by user decision; Animation Studio
is the manual, tested path (source image + emotion prompt + save-to-emotion).

## 23. Card import fallback, H3 turbo, mobile

- Reference card: `Audrey_1 (1).png` (valid ST PNG with `chara`/`ccv3`; 400×600; name Audrey,
  barista at The Black Cow Cafe). Use it for import/animation tests.
- **Standard import fallback (no H3/video):** a card import sets the card image as the character’s
  background/wallpaper. Cards are often not 16:9; the user can center/position the image
  (object-position, cover/contain, drag) and reset it.
- **H3 speed:** use the H3 **turbo** LoRAs (4-step/8-step) and lower resolution (4 MP) for drafts;
  optional 16 MP final. Image edit recommends 4–20 MP.
- **Mobile:** a phone-screen/mobile layout, primarily the chat interface, is a future goal.

## 24. Work log — P0 turn model + thinking toggle (implemented)

Implemented in `ChatPanel` / `llmClient`:
- Turn model: non-reply tools continue; `respond_to_user` ends the turn; **last reply in a batch
  wins**; empty responses get a system nudge (up to 3) then break; repeated identical tool batches
  (3×) stop; at exhaustion a **forced reply** nudges with tools limited to `respond_to_user`, then
  synthesizes a short reply if needed; plain text is a reply. Budgets: Low/Medium/High = 3/4/10.
- Config retry: 502/503/504 retried with backoff (model load/unload); Anthropic system messages
  are joined so mid-turn nudges work.
- Defaults: chat mode **Reactive (HI)**; ComfyUI default **8188**; Krea 2 default **16:9
  (1280×720)**; character-generated images no longer render in chat (saved to galleries only).
- Inference **thinking toggle**: Zap button in the chat header; off sends
  `reasoning_effort: "no_think"`; on sends nothing; persisted in `localStorage`. The display toggle
  (Brain) remains separate.

Verified in an isolated HOME on `:3100`:
- tool→reply: 2 calls; empty→forced: 5; repeated tool: 4; plain text: 1; multiple replies: last
  wins, 1 call.
- thinking toggle: default mode `HI`; on → no `reasoning_effort`; off → `no_think`.
- 158 unit tests pass; ESLint 0 errors; build succeeds.

Separately: Command Code project taste learning is re-enabled (`taste-learning-project=inherit`),
and a `/reload` fixed the expanded thinking/edit blocks (not a project code change).

## 25. Work log — themes + per-character wallpaper (implemented)

- `lib/themes.ts`: 11 presets — Catppuccin Mocha (blue, **default**), Macchiato, Frappé, Latte,
  Gruvbox Dark, Nord, Dracula, Tokyo Night, One Dark, Solarized Dark/Light — plus
  `themeToCssVars()` and a `themeFromPalette()` seam for card-generated palettes.
- `lib/appearance.ts`: shared default wallpapers (Aoi room still).
- `CharacterConfig`: `theme`, `wallpaper`, `wallpaperFit`, `wallpaperPosition`. Aoi defaults to
  Catppuccin Mocha (blue) + the Aoi room wallpaper.
- **Shell:** applies the active character's theme as `--cc-*` CSS variables, uses the character's
  wallpaper/fit/position, listens for `openroom-character-changed`, and adds a **Reset Scene**
  button (bottom bar) that restores the character's wallpaper and persists it.
- **ChatPanel:** dispatches character changes; ChatPanel + Shell styles now consume `--cc-bg`,
  `--cc-bg-2`, `--cc-surface`, `--cc-text`, `--cc-text-muted`, `--cc-accent`, `--cc-danger`.
  White/accent alpha values are derived from `--cc-text-rgb` / `--cc-accent-rgb` so presets keep
  correct opacity.
- **Character editor:** theme dropdown, wallpaper URL, fit (cover/contain), position
  (center/top/bottom/left/right).

Verified headless: default `--cc-bg #1e1e2e` / `--cc-accent #5b8def`; a stored character with
`gruvbox-dark` + `https://example.com/wp.jpg` + `contain/top` applies `#282828`/`#d79921`, the
custom wallpaper, and the fit/position; Reset Scene present; no page errors. 158 tests, lint 0,
build succeeds.

Not yet: auto-generating the palette from a card on import, card-image-as-wallpaper fallback, and
light-theme polish. (All three are addressed in §26.)

## 26. Work log — card import, image states, message actions, HTML sandbox apps

**Card import + generated themes**
- Uploading a PNG/CharX card now imports a **character** (name + persona) in addition to generating
  the mod: the card is saved under `apps/uploaded-cards/`, set as that character's wallpaper, and a
  chat palette is derived client-side (`lib/palette.ts`: 64×64 canvas, quantized buckets, dark/light
  detection, accent from the most saturated bucket). Saved as `themePalette` and resolved by Shell.
- Character editor gained **Generate from avatar**; saving falls back to the avatar as wallpaper
  when no scene wallpaper is set. Unit tests cover dark/light/empty palettes (161 tests total).

**Image generation states**
- `generate_image` emits `openroom-image-state` (`queued` → `generating` → `done`/`error`); ChatPanel
  shows a status pill (prompt preview, error text, auto-dismiss). Tool description now says images go
  to Album/Image Studio, not inline chat.

**Message actions**
- **Continue** uses a raw `POST /v1/completions` (no assistant-prefill) and appends the returned text
  to the existing assistant message. **Edit** user messages inline (display + chat history).
  **Regenerate** drops the last assistant turn and re-runs the conversation. Verified headless:
  completion hit `.../v1/completions`, appended in place with one assistant message, edit persisted,
  regenerate replaced the reply.

**HTML sandbox apps**
- `lib/sandboxApps.ts` (localStorage registry, ids from 1000), `create_html_app(title, html)` tool,
  dynamic desktop icons, and `AppWindow` renders a sandboxed `<iframe>` (`allow-scripts`, no
  same-origin). Injected bridge exposes `window.openroom.emit(event,payload)` and `setState(state)`;
  app events feed ChatPanel's Reactive action queue.
- Verified headless: stored app icon appears, window opens, iframe renders, bridge emits
  `{appId, event, payload}` to the host; tool call created and opened an app then replied in 2 calls.

**Export**
- Header Download button writes a versioned JSON bundle (`schemaVersion`, character, messages,
  chatHistory, suggestedReplies) for per-chat backup/transfer.

Build passes; ESLint 0 errors (warnings only). Remaining: swipes/branching, chat management drawer,
image cancel, model matrix, mobile.

## 27. Work log — sidecar merged into the single dev process

- `apps/server/src/server.mjs` now exports `handleServerRequest(req, res)` and only starts a
  standalone listener when run directly. The route logic (health, llama-swap proxy, config
  info/model read+write, model params) is unchanged.
- `vite.config.ts` added the `openroom-llama-api` plugin, which serves those routes in-process from
  the same Vite middleware stack. The `/api/llamaswap`, `/api/config`, `/api/model-params` proxies to
  `:3001` were removed.
- `run.sh` no longer spawns or traps a sidecar; it runs one foreground process. `PORT` is no longer a
  sidecar setting.
- Verified: web `:3000` 200; `/api/health` reports llama-swap/config; `/api/config/info` returns 50
  models; `/api/model-params` returns `{}`; `/api/llamaswap/v1/models` proxies 200; nothing listens on
  `:3001`; production build loads the config and succeeds.
- `apps/server/` remains as an optional standalone compatibility entry point (same handler) but is
  not started by the app. A production static+API server for built assets is still pending; the dev
  app is now one process.

## 28. Work log — multi-chat management

- `lib/chatStore.ts`: per-session chat index (`chat/chats.json`) + snapshots (`chat/{id}.json`).
  Migrates the legacy `chat/chat.json` into a chat on first use. Auto-titles from the first user
  message; rename/delete helpers; the active chat id is stored per session in localStorage.
- ChatPanel now loads the index and active snapshot, persists the debounced chat into the active
  snapshot, and exposes a **Chats drawer** (header list button): New, switch, Rename, Export, Delete.
  Clear-chat clears the active snapshot; Reset-session recreates a chat after wiping the directory.
- Verified headless on an isolated HOME: one chat after first message; New creates a second and
  switches; switching back shows the first reply and not the second; rename updates the list; export
  downloads a JSON file; delete leaves the remaining chat; no page errors. Tests/build pass, lint 0
  errors.
- Still pending: swipes/branching (message trees), draggable/reorderable chat list, import.

## 29. Work log — phone layout

- ChatPanel `@media (max-width: 820px)`: full-viewport panel (`100dvh`), avatar column hidden, compact header
  with horizontally scrollable actions, 92% message width, 16px input (prevents iOS focus zoom), full-width
  chat drawer.
- Shell `@media (max-width: 820px)`: tighter desktop padding, wrapping icon grid with smaller icons,
  scrollable bottom bar, and the bottom bar is hidden while chat is open so it does not cover the input.
- Verified at 390×844: panel width 390, avatar `display:none`, bottom bar hidden, message send + reply works,
  no page errors. Desktop 1280×800 still shows the 640px panel and avatar column. Build/tests pass.

## 30. Work log — swipes, image cancel, chat import, Album wallpaper

- **Swipes:** regenerating keeps the previous reply as an alternative on the last assistant turn
  (`swipe` in the snapshot: history index, selected index, contents). ‹ / › controls switch replies
  in place; the selection and alternatives persist across reloads and chat switches. Verified
  headless: 2/2 after regenerate, previous/next switch correctly, single assistant bubble, survives
  reload.
- **Image cancel:** `generateImage`/ComfyUI polling accept an `AbortSignal`; the image status pill
  has a Cancel button and the chat stop button aborts the in-flight ComfyUI request. Verified with a
  stalled mocked ComfyUI: status showed generating, cancel produced "Image failed: cancelled", no
  follow-up model call.
- **Chat import:** the Chats drawer has Import (JSON export bundle); imports create a new chat and
  make it active. Verified exporting a chat then importing it into a new chat.
- **Album:** full-preview toolbar now has **Set as wallpaper**, using the OS `SET_WALLPAPER` action
  (same path as Image Studio).

## 31. Work log — production single-process server

- `vite.config.ts` collects the API plugin instances (`apiPlugins`) and adds `previewApiPlugin`, whose
  `configurePreviewServer` hook re-registers every dev API middleware on the preview server. The
  production build therefore serves `dist` and `/api/*` from one process.
- `package.json` preview script now binds `0.0.0.0:3000`; `run-prod.sh` builds then runs preview.
- Verified on a production preview at `:3200`: `/` 200; `/api/health`, `/api/config/info`,
  `/api/llm-config`, `/api/characters`, and `/api/session-data?action=list` all 200.
- Note: the codegen dev middleware (`appGeneratorPlugin`) is intentionally dev-only; runtime chat,
  data, image, model-control, and gallery APIs are present in preview.
- `apps/server/` is still an unused standalone compatibility entry; it can be deleted once no one
  needs the old 3001 process.

## 32. Work log — per-request model params editor

- Settings now has a **Request Params (JSON)** editor for the selected model. It loads from
  `/api/model-params?id=…`, saves via POST, validates that the value is a JSON object, and shows a
  Saved/error status. Params are merged into every chat/completion request by `mergeModelParams`
  (model/messages/stream are protected).
- Verified the API round-trip in dev: POST `{"id":"test-params","params":{"temperature":0.5}}` → GET
  returns `{"temperature":0.5}`. Build/tests pass.
- This is the "type the config" path: no YAML edits, no model reload; the next request uses the body.

## 33. Work log — prompt stats, post-history, chat search, album delete

- Header shows an approximate prompt size (`characters / 4`, hidden on phones) computed from chat history.
- Settings has **Post-History Instructions**, persisted in localStorage and appended as a system message
  after the chat history on every turn (ST-style). Saved immediately; no model reload.
- Chats drawer has a **Search chats…** filter over titles.
- Album preview has **Delete image** (metadata) alongside Set as wallpaper; Image Studio already had delete.
- Build/tests pass, lint 0 errors.

## 34. Work log — real card import (verified)

- Uploaded the user's actual `Audrey_1 (1).png` card through the shell on an isolated HOME with a mocked
  mod-generation LLM. Result: a second character **Audrey** is created and activated; `themePalette`
  exists (`bg #411d0a`, accent `#e96723`), `theme` is `custom-<id>`, and the wallpaper is the saved
  uploaded card under `apps/uploaded-cards/`.
- Shell theme variables picked up the generated palette (`--cc-bg #411d0a`), and ChatPanel switched to
  Audrey's header (added a `openroom-character-changed` listener so imports update the chat immediately).
- Note: `scratchpad/audrey_ref.png` is a plain reference image with no PNG card metadata; the real card
  is the `Audrey_1 (1).png` file.

## 35. Work log — Animation Studio (MiniMax H3)

- Converted the installed ComfyUI `video_minimax_h3_i2v.json` workflow to API format via the ComfyUI
  frontend (`app.loadGraphData` + `app.graphToPrompt`), then committed a patched template
  (`lib/h3Workflow.ts`): H3 turbo LoRA (8 steps), first frame = last frame, 16:9.
- `lib/videoGenClient.ts`: uploads the source image to ComfyUI, patches prompt/seed/length/aspect,
  submits, polls `/history`, downloads the result through `/api/comfy`, and supports AbortSignal.
- New **Animation Studio** app (id 17, `Video` icon): source image (file/URL/character avatar), five
  emotion prompt presets, editable prompt, seconds, Generate/Cancel/Regenerate, video preview,
  Save to `apps/videos/`, Download. Verified UI: icon opens, 5 emotions, prompt preset, no page errors.
- **Real H3 render verified:** 864×480, 4.46 s, 107 frames, 24 fps, 152 s wall time, `video/mp4`
  (624 KB) from the Krea 2 coffee-shop frame with first = last frame and the turbo graph. Frame
  extracted with ffmpeg matches the source scene (Audrey/barista, autumn light).
- Client plumbing was also verified against a mocked ComfyUI: upload → prompt → history → view, then a
  `<video>` element with Ready state and no page errors.
- **H3 reference edit verified:** converted `image_minimax_h3_image_edit.json` to API format, disabled
  its LLM prompt-expander (`ComfySwitchNode` false), and patched prompt/reference/seed. A real run
  produced 1664×928 in 128 s; the orange sweater became emerald while the woman, pose, shop and autumn
  light stayed consistent. Shipped as the `edit_image(prompt, image_url?)` tool (defaults to the active
  character image), with queued/generating/done/error states, gallery copies, AbortSignal cancel.
- **Save-to-emotion:** saving a clip appends its URL to the active character's
  `character_meta_info.emotion_videos[emotion]` (max 3 per emotion) and dispatches the character-change
  event, so chat emotion switching can use the new H3 clip. Verified with the mocked ComfyUI flow:
  clip saved under `apps/videos/` and mapped to `happy` for Aoi.

## 36. Work log — model matrix + real image/video generation

**llama-swap matrix** (direct `:8888/v1/chat/completions`, 10-min cap):

| Model | Basic | Tool call | Vision |
|---|---|---|---|
| Hy4-flash-EXL3 | 200 `PONG` | `respond_to_user` | 200, correct description |
| Hy4-flash-W4A16-Merlin | 200 `PONG` | `respond_to_user` | 400 `hy4flash is not a multimodal model` |
| Qwen3.8-27B-W4A16-Merlin | 200 `PONG` | `respond_to_user` | 200 but truncated (`She has`) |
| Gemma-4-31B-EXL3-6bpw | 500 upstream exited prematurely | — | 500 |
| Gemma-4-26B-A4B-vLLM-5090 | 500 upstream exited prematurely | — | 500 |
| Nemotron-3.5-Super-VL-120B-A12B-W4A16-Merlin | 200 `PONG` | `respond_to_user` | 200 but empty visible content |
| GLM-5.3-Flash-GM-RP-v3 | 500 upstream exited prematurely | — | — |
| Deepseek-v4.1-Flash-1017-EXL3 | 200 `PONG` without `reasoning_effort`; 400 with `no_think` | — | — |

Focused retests: GLM repeats the upstream crash; Deepseek works normally once `reasoning_effort` is
omitted (its template accepts low/medium/high/max, not `no_think`).

- Model-specific "thinking off": DeepSeek/vLLM requires `low`/`medium`/`high` (not `no_think`);
  GLM rejects the field. `chatOpenAI` now maps: DeepSeek → `low`, GLM → omit, others → `no_think`.
  A per-model `reasoning_effort` in the JSON params editor wins over the family default.
- **Real Krea 2 image:** 1280×720, 8 steps, 68 s, 1.05 MB PNG; visually correct autumn coffee-shop.
- **Real H3 video:** see §35.

## 37. Test pass — issues found and patched

E2E tests ran against an isolated `HOME`/server; the model/media tests used the real
llama-swap/ComfyUI. Fixes made during this pass:

1. **Chat header overflow:** with the added controls, Clear/Reset were pushed outside the 640px
   panel at desktop width. Header actions now wrap (`max-width: 74%`), so every button is reachable;
   mobile keeps the horizontal-scroll variant.
2. **Settings before config load:** opening Settings immediately after reload initialized `model=""`,
   so the per-model params editor loaded `{}`. The modal now syncs LLM/image fields when the async
   config arrives; params load after the model id settles.
3. **Sandbox storage:** generated iframes threw `SecurityError` on `localStorage` (no same-origin
   sandbox). The bridge now installs memory-backed `localStorage`/`sessionStorage`; an app writing
   and reading a key works. Sandbox events are de-duplicated within 1.2 s to avoid double reactions
   from duplicate listeners.
4. **Image bloat/data loss:** Image Studio stored generated images as base64 inside gallery JSON and
   used data URLs for wallpaper; Album had the same legacy issue. New images save binaries under the
   app data dir and galleries use `/api/session-data` URLs; legacy data URLs are migrated on
   wallpaper/send-to-Album. Verified wallpaper state is a short URL and the gallery JSON is rewritten.
5. **Character wallpaper edits:** changing a character's wallpaper did not apply until Reset Scene
   because Shell only reacted to character-id changes. Shell now also applies a changed wallpaper
   field immediately; theme-only saves do not override the current scene.
6. **Asset lifetime:** imported card images and H3 clips were stored under the current
   character/mod session, so resetting that session deleted them. Cards now live under
   `_characters/assets/apps/uploaded-cards/` and clips under `_characters/<charId>/apps/videos/`;
   verified the card URL still returns 200 after resetting the old session.
7. **Generation races:** switching chats, renaming/deleting/importing chats, or saving character/mod
   changes while a reply is streaming could cross-contaminate state. Those actions are now guarded
   while `loading` (stop first).
8. **Chat export** now includes the swipe alternatives.

**Coverage verified:** all 13 built-in app windows open without page errors; chat send/stop,
edit, Continue, Regenerate, swipes + reload, multi-chat new/switch/rename/delete/export/import/search,
clear/reset; settings params + post-history persistence; 503 retry; sandbox create/bridge/React/reload;
real card import → palette/wallpaper; theme presets incl. Catppuccin Latte; scene reset; mobile
390×844; production preview boot + APIs; real Krea 2 image; real H3 video via Animation Studio +
emotion mapping; real H3 reference edit; 8-model llama-swap matrix.

**Real app turn:** with the actual Hy4-flash-EXL3 model and real ComfyUI, the character called
`generate_image`, Krea rendered, both galleries received the image, and the model delivered one short
reply — no mocks, no page errors.

## 38. Work log — phone navigation and minimize/restore

- `useIsMobile()` (`max-width: 820px`) is used by Shell/AppWindow.
- **Full-screen apps on phones:** every app window (including sandbox iframes) renders at
  `100vw × calc(100dvh - 56px)`, at 0,0, with drag/resize disabled and the resize handle removed.
  Desktop windows keep their old geometry and drag/resize.
- **Phone navigation bar:** fixed bottom 56px bar with:
  - **Back** — closes Recents, else minimizes the top visible app, else closes chat.
  - **Home** — minimizes all apps, closes chat, closes Recents.
  - **Recents** — list of open/minimized windows; tap to restore/focus.
  Single-tap opens desktop icons on phones; double-click still opens them on desktop.
- Chat panel height is `calc(100dvh - 56px)` on phones so the nav never covers the input; the
  floating bottom bar moved to `bottom: 64px` and is hidden while a full-screen app is open
  (Home/back brings it back).
- **Minimize is now recoverable on desktop too:** a bottom-bar "Open windows" button (LayoutGrid)
  opens the same list at bottom-right; minimized windows restore from it.
- Verified at 390×844: chat 788px high, nav 57px, Home shows desktop, app 390×788 full-screen,
  minimize → Recents → restore, Back minimizes; no page errors. At 1280×800 the mobile nav is
  absent, chat stays 640px, and Album still opens 640×440 with its resize handle.
- Build/tests: 161 passed, ESLint 0 errors, production build succeeds.
- **Login/auth remains deferred**; the mobile shell is still unauthenticated.

## 39. Work log — bundled Audrey + mobile Stop/Settings/Chat

- Bundled Audrey asset under `apps/webuiapps/public/audrey/`:
  - `audrey-card.png` — the real `Audrey_1 (1).png` ST card (492 KB)
  - The generated coffee-shop scene and H3 idle clip were removed: they did not match the card.
- `lib/audreyCharacter.ts` defines `DEFAULT_AUDREY` from the extracted card persona + generated
  palette (`bg #411d0a`, accent `#e96723`). The **original card** is the avatar, chat image and
  wallpaper (`contain`/center); there are no emotion videos. `DEFAULT_COLLECTION` now contains Aoi +
  Audrey with **Audrey as the active default**.
- One-time migration `defaultsVersion: 2` adds Audrey to existing collections, refreshes her screen
  to the original card, removes the generated `emotion_videos`, and switches a default (Aoi/Audrey)
  selection to Audrey. A custom active character is preserved, and the version marker prevents a
  deliberately deleted Audrey from reappearing.
- Mobile bottom nav now contains **Back (or Stop while generating), Home, Chat, Settings, Recents**.
  Stop replaces Back only during generation, so it sits in the same reachable bar as the chat and
  settings shortcuts. Chat toggles the panel; Settings opens the chat settings modal via
  `openroom-open-settings`.
- Verified: fresh collection opens as Audrey; a v1 collection migrates to version 2, switches to
  Audrey, uses `/audrey/audrey-card.png` with `contain`/center, and no longer has `emotion_videos`;
  the merged collection is POSTed to `/api/characters`; the theme is `#411d0a`; mobile nav shows
  Stop during generation, stopping works, and Back returns afterward; Chat/Settings buttons work.
  161 tests, lint 0 errors, build includes only the public Audrey card.

## 40. Character presentation & Studio notes (design; not implemented)

**Naming**
- **Bottom bar** = the floating quick bar (wallpaper, mode, chat, etc.).
- The **mobile navigation bar** (Back/Stop, Home, Chat, Settings, Recents) is separate and stays as-is.
- **Automatic mod** = the LLM-generated scenario/mod (prologue, opening replies, stages) that the
  current card-upload path creates in addition to the character. It is separate from the character
  import; the manual-import change removes this automatic LLM step (or moves it behind an explicit
  "Generate mod" action). Audrey starting with Aoi's line is the default mod's prologue, not her card
  greeting.

**Manual card import**
- Upload PNG/CharX. If it is a character card, import the character and open the editor prefilled with
  name, persona/prompt, first message, alternate greetings, and the card image. The user reviews and
  saves. No automatic mod generation, wallpaper/idle generation, theme extraction, or animation.
- If it is just an image, create a blank character with the image as card/avatar and let the user fill
  the fields manually.
- Editor actions: **Use card as wallpaper** (card-only presentation); optional generated/alternate
  images later. The card is the default avatar/base unless replaced.
- Editor upload slots (with URL fallback): **Card/avatar**, **Desktop wallpaper (landscape)**, and
  **Idle base (portrait)**. Store assets per character in stable character asset paths.

**Theme**
- One dropdown: **Auto** (default), built-in presets, and generated/custom.
- Auto re-derives at startup and whenever the character or its presentation image changes (not just
  on a button press). Implementation is code-only: the existing canvas extractor in `lib/palette.ts`
  samples the image and builds the palette; no LLM is involved. Cache by image URL/version so startup
  does not flicker; if the image is CORS-blocked or fails, fall back to the last palette or a preset.
- Assumption: Auto uses the current presentation image if one is set (wallpaper, else card/avatar);
  selecting a preset overrides Auto. A **Generate from avatar** action can force a refresh.

**Greetings**
- Import `firstMessage` + `alternateGreetings`; make them editable in the character editor.
- A new chat starts on greeting 0 and can swipe left/right before the first user message, like
  SillyTavern. Sending a user message locks the choice. Characters without greetings fall back to the
  active mod's prologue. (Audrey has 1 first message + 2 alternates; the current app wrongly shows
  Aoi's mod prologue.)

**Presentation modes (per character)**
1. **Card only** — card as wallpaper, no animations. Cheapest and simplest.
2. **One idle loop** — a portrait idle video/clip, fixed background, no emotion changes.
3. **Emotion-reactive clips** — portrait idle clips change with emotion; more GPU/storage cost.
4. **Alternate base image** — generate/import a different portrait base.
- Mobile wallpaper: idle clip when available, otherwise the portrait idle base/card.
- Desktop wallpaper: the landscape wallpaper, with card/base fallback.
- Animations are produced in **Animation Studio** from the idle base; clips live in the database and
  are attached/removed from the character later. Import does not auto-create or auto-attach them.

**Mobile presentation**
- Portrait character wallpaper above; **chat is transparent and occupies the bottom one-third** of
  the screen. Desktop layout stays as-is. Add a readability scrim behind text.
- The floating **bottom bar floats above the open chat** so its controls stay reachable.
- **Immersion** toggle in the bottom bar hides app icons only. Simple on/off, not remembered per
  character; mobile navigation bar unchanged.

**Live wallpaper**
- Keep the current toggle/mechanism for now. It may later become a full-bleed idle/video wallpaper;
  the exact video-source mechanism is intentionally deferred.

**Studio notes**
- Studio is the asset factory: import/generate idle base variants, produce emotion/idle clips, preview
  accept/regenerate, and persist the results in the database.
- The character editor attaches selected clips; no implicit attachment at import.
- Presentation choice is explicit per character; the same card can run card-only or animated.

## 41. Work log — centered character canvas + desktop instructions

- `lib/canvasTools.ts`: `show_canvas(title, html)` tool with a 200 KB cap. It is not an app: no
  desktop icon, no app registry entry, and no persistence as a window.
- ChatPanel renders the canvas as a centered sandboxed iframe over the chat with a close button.
  Desktop size is 760×560; mobile is 92vw × 62vh centered above the mobile nav. Settings/chat
  overlays can sit above it; the mobile nav stays on top.
- `CharacterConfig.desktop_instructions` and an editor textarea; the text is injected into the system
  prompt as “How {name} should use the desktop, tools, and canvas.” A general prompt line also tells
  characters when to prefer the canvas (menus, diagrams, whiteboards, notes).
- Audrey's default instructions tell her to render The Black Cow Cafe menu as a chalkboard-style
  canvas, with doodles and warm autumn styling.
- Verified with a mocked model: the tool call shows a sandboxed canvas containing the menu HTML,
  no app icon is registered, Audrey's instructions appear in the system prompt, and closing removes
  the canvas. Desktop overlay measured 762×562; mobile overlay 361×525 with the nav still present.
  Build/tests pass.

## 42. Work log — global system instructions

- There was already a **hardcoded global guide** in `buildSystemPrompt`: the app workflow
  (list_apps → read meta/guide → file tools → app_action), canvas guidance, and the respond_to_user
  rule. This is always present for every character.
- Added a user-editable **Global System Instructions** textarea in Settings. It is saved to
  localStorage (`openroom-global-instructions`) and appended to every character's system prompt
  before the per-character `desktop_instructions`. Use it for shared writing style, tone, and
  desktop/canvas conventions.
- Ordering: character context → global instructions → per-character desktop/canvas instructions →
  mod stage reminder → built-in tool guide → memories.
- Verified: the text appears in the outgoing system prompt and survives reload. 161 tests pass,
  lint 0 errors, build succeeds.

## 43. Work log — greetings, static avatars, mobile presentation

- **Greetings:** `CharacterConfig.greetings` stores first + alternate messages. Card import fills them
  from `firstMessage`/`alternateGreetings`; the character editor has an editable “Starting Messages”
  field (`---` separates alternates). New chats start on greeting 0 and reuse the existing swipe
  controls; sending a user turn locks it. Audrey has 3 greetings. An untouched chat that still holds
  the old mod prologue is replaced with the character greeting on load; chats with user messages are
  left alone.
- **Static avatar:** `avatar_mode` (`card` | `animated`) plus editor control. Audrey is `card`, so the
  avatar side always shows her card and never an emotion video. `defaultsVersion: 3` adds greetings
  and the card mode to existing Audrey data.
- **Mobile:** chat panel is now a translucent bottom `34dvh` panel (`min 240px`, gradient scrim) over
  the portrait wallpaper; avatar side stays hidden. The floating bottom bar is visible while chat is
  open and floats above the chat at `56px + 34dvh + 10px`. The mobile navigation bar is unchanged.
- **Immersion:** floating-bottom-bar toggle hides the app icon grid only; not persisted per character.
- **Stop:** removed the duplicate Stop from the floating bottom bar. Stop remains in the chat
  header/input and the mobile nav (replacing Back while generating).
- Verified at 1280×800 and 390×844: card greetings swipe `1/2`, no Aoi prologue, no avatar video for
  Audrey, mobile chat 288px high at bottom 788, floating bar above it, nav present, Immersion hides
  the icon grid, no page errors. 161 tests, lint 0 errors, build succeeds.
- **Still pending:** Auto theme rederive on startup, manual card-import flow (automatic mod still
  runs), and Studio idle-clip attachment/presentation modes.

## 44. Work log — settings split, samplers, appearance, per-message canvas

- **Global vs per character.** The old single Settings modal is now **Global Settings** (provider,
  base URL, API key, model, image generation, model params JSON, post-history instructions, global
  system instructions). A new **[character]'s Chat Settings** modal owns three tabs: **Chat &
  branches**, **Samplers**, and **Appearance**. Both the desktop Settings button and the mobile
  Settings nav button open the character modal; a **Global LLM settings** button inside it opens the
  global modal. This stops the model choice from silently changing per character.
- **Per-character samplers.** The Samplers tab writes `CharacterConfig.sampler_overrides` and the
  request layer merges it after global model params (reserved keys `model`, `messages`, `prompt`,
  `stream` are protected). Exposed keys: `temperature`, `min_p`, `top_p`, `nsigma`, `adaptive_p`,
  `top_k`, `dry_multiplier`, `dry_base`, `dry_allowed_length`, `dry_penalty_last_n`,
  `reasoning_budget`, `reasoning_budget_message`. Blank fields are omitted. The same overrides are
  used for normal chat and raw **Continue** completion. Exact llama.cpp body-key naming can be
  adjusted if the server expects different names.
- **Appearance.** Per character: chat transparency `0–100` (fully transparent allowed), chat blur
  `0–30px`, wallpaper horizontal `0–100%`, vertical `0–100%`, and zoom `1.0–3.0×`, plus reset.
  The Shell applies x/y as `background-position`, and zoom via `background-size`.
- **User bubble.** User messages now use the fixed theme accent (`--cc-accent`) with dark theme text
  (`--cc-bg-2`), not a translucent white scrim, so a fully transparent chat does not erase them.
- **Full-screen chat.** The mobile maximize button now expands the chat to `100dvh - 56px` (full
  screen above the unchanged mobile nav) and restores to `34dvh`. Dragging the **chat header** itself
  resizes the chat instead of the old handle (buttons inside the header are excluded); the handle was
  removed. Transparency/blur remain active in full screen.
- **Per-message canvas.** `show_canvas` still opens the centered sandbox immediately, but its payload
  is attached to the assistant reply (`DisplayMessage.canvas`). Closing the canvas minimizes it, and
  that message gets a **Show canvas** button, so earlier canvases can be reopened after later turns.
  The header reopen shortcut was removed in favor of the message button.
- **Audrey width.** The duplicate carried the card in both the avatar panel and wallpaper. The fix
  hides the avatar side for `avatar_mode: 'card'`, so the chat side legitimately expands to fill the
  panel; it is not an overlay. Wallpaper centering/zoom is now user-controlled per character.
- **Single-click apps.** Desktop vibe-app icons now open on one click; the double-click handler and
  “Double-click to open” tooltip were removed. Mobile already used one click.
- Verified at 1280×800 and 390×844 with a mocked model: the character modal has no provider control,
  Global Settings does, sampler overrides arrive in the request body (`temperature: 0.42`,
  `top_k: 40`, `reasoning_budget: 512`, message), full transparency yields scrim `0`, wallpaper
  position `20% 80%` and size `150%`, the user bubble is theme accent `rgb(91,141,239)`, full-screen
  chat measures 789px of 844px (nav remains), the mobile settings modal is 390×844, header drag
  changed chat height 288→428px, the canvas reopened from its message button, and one-click app icons
  opened on the first click. 161 tests, lint 0 errors, production build succeeds.
- **Still pending:** a real branch tree (swipes only cover the current reply), auto theme rederive on
  startup/image change, and the fully manual card-import flow.
## 45. Work log — drag, regen swipes, global tab, suggestions, nav

- **Header drag.** The mobile header now has `touch-action: none` and takes pointer capture, so the
  browser no longer cancels the gesture as a scroll. Dragging continuously resizes; dragging to the
  top edge maximizes to `100dvh - 56px`. The separate maximize button was removed.
- **Regeneration / swipes.** Regeneration was appending the new assistant to the **old** chatHistory
  because the trimmed state had not committed. It now commits the exact regenerated history, so
  swipe arrows appear on the second alternative (`1/2`, `2/2`) instead of after three messages.
  `ChatSwipe.canvases` stores the canvas for each alternative; swiping back restores the first
  generation's canvas. Canvas tool calls during regen attach to the regenerated message.
- **Global settings.** Global LLM/image/model params/post-history/instructions are now a labeled
  **Global settings** tab inside `[character]'s Chat Settings`, not a gear/button footer. The
  embedded global form keeps its Save/Cancel footer pinned while the body scrolls.
- **Starting follow-ups.** Card greetings no longer reuse the mod's `opening_rec_replies` (Aoi's
  "Why are you here", etc.). Three short suggestions are generated with one LLM call at chat start,
  guarded against late arrival after the first user turn. The Chat tab has a **Starting follow-up
  suggestions** toggle; turning it off skips generation and hides the chips. Untouched old chats
  with only the mod suggestions are cleared/replaced; saved custom suggestions are kept.
- **Bubble appearance.** Appearance now has **message bubble opacity** (0–100) and **message bubble
  blur** (0–30px) in addition to chat transparency/blur. Bubbles use `color-mix` with the theme
  colors; the user bubble remains theme-accent based.
- **Assistant editing.** The Edit action is available on assistant messages as well as user
  messages. Saving updates the matching role/index in chatHistory; verified the edit survives a
  reload and the original text is gone.
- **Desktop card-only sizing.** With the avatar panel hidden, the desktop panel is constrained to
  the original 360px chat width instead of expanding to 640px. Mobile is unaffected.
- **Mobile nav.** Removed Back entirely; Settings is the leftmost button, followed by Home, Chat,
  and Recents. Stop appears as an extra button only while generating. The English/Chinese toggle was
  removed from the floating bar.
- Verified at 1280×800 and 390×844 with mocked suggestions and canvas turns: no Aoi suggestions,
  generated 3 chips, global tab has provider controls, bubble computed `0.55` opacity + `6px` blur,
  first canvas C1, regen canvas C2, swipe row `2/2`, previous returns C1, assistant edit persists,
  card-only panel 361px, no Back/language/max buttons, settings first in nav, chat drag 288→789 and
  back to 181, global footer stays at y=733 after scrolling. 161 tests, lint 0 errors, build
  succeeds.

## 46. Work log — locked header, per-character apps, mobile layout

- **Header visibility.** The chat header now uses a fixed 84% background plus `blur(14px)` so it stays legible regardless of chat background transparency. The chat list button is the leftmost header control; the stage indicator moved to the horizontal center of the header. Message action buttons and suggested replies use the bubble opacity/blur variables so they visually track the message bubbles.
- **Mobile default.** Mobile chat now starts maximized (`100dvh - 56px` above the nav). Pulling the header down restores a smaller size; pulling it to the top maximizes again.
- **Labels.** Appearance controls are now **Chat background transparency** and **Chat background blur**; message bubble opacity/blur remain separate.
- **App scoping.** `SandboxApp.characterId` is set when the character creates an HTML app. The desktop only shows apps owned by the active character (legacy owner-less apps remain global), and `CharacterConfig.disabled_apps` hides any app per character. Chat Settings has an **Apps** tab listing built-in and generated apps with checkboxes.
- **CyberNews removed.** Removed from the static registry, route, and source directory entirely.
- **llama-swap Backend app.** Added a model-list toggle in the header; list is hidden by default on narrow screens, opens as an overlay drawer, and the stats tabs/table scroll horizontally. Mobile header wraps and the app uses the full window without horizontal document overflow (390px viewport, scrollWidth 390). Windows opened on desktop are clamped to the viewport (900×700 → 876×628).
- Verified at 390×844 and 900×700: mobile chat starts at 789px, header background is 84% + 14px blur, chat-list button sits 10px from the left edge, CyberNews icon absent, Audrey-owned app visible, Aoi-owned app hidden, legacy app retained, Apps tab lists 14 apps, disabling/enabling Backend removes/restores its icon, model list toggles, no page errors. Tests/lint/build pass.

## 47. Work log — chat over apps, Gemma thinking, Settings app

- **Chat over apps.** The mobile Chat button no longer toggles a hidden panel blindly; it sets `chatOpen`, closes Recents, and claims a new z-index. Chat now renders over the full-screen Backend app (verified z 103 vs 102) while keeping the app running behind the transparent chat.
- **Gemma reasoning.** `llmClient` now recognizes `thinking`, `reasoning`, `<|channel>thought … <channel|>`, `|thought|…|end_of_thought|`, and `<start_of_turn>thought … <end_of_turn>` in addition to Qwen `think` tags. Added a unit test proving the channel text is stripped from content and returned as `reasoning`; the UI reasoning toggle shows it.
- **Settings app.** Added app 18 (`/settings`, source `Settings`) and a page that mounts the embedded `ChatSettingsModal` with the active character/config. Both the desktop floating gear and mobile nav gear open this app window instead of the in-chat modal. The app is hidden from desktop icons. Manage-chats dispatches `openroom-open-chat-list` and closes the Settings window.
- **Footer bars removed.** Chat Settings has a title-row close button instead of a bottom Close bar; the global form’s Save/Cancel is now static at the end of the form (verified `position: static`) rather than a sticky full-width bar. The settings app uses the standard app title bar for closing.
- Verified at 390×844: opening Backend then pressing Chat shows the chat above it (`elementFromPoint` chat), Settings opens `app-window-18` with no `chat-settings-overlay`, Chat tab has zero footer actions, Gemma reasoning is hidden by default and visible after the thinking toggle, no page errors. 162 tests, lint 0 errors, build succeeds.

## 48. Work log — per-character story mods

- Added `CharacterConfig.mod_id?: string | null`. Aoi defaults to `space_adventure`; Audrey is explicitly `null`. Existing collections migrate at `defaultsVersion: 4`: Aoi receives the demo mod, Audrey is set to no mod, and other characters without an explicit `mod_id` default to no story mod.
- ChatPanel resolves the active mod from the character (`characterModEntry`) instead of the global active mod. `modManager` is recreated on character/mod change and is `null` when the character has no mod.
- When `modManager` is null: no stage reminder in the system prompt, no centered stage indicator, and no Story Mods entry point. Prologue/greeting fallback and opening replies use the character's mod only.
- Verified at 390×844: Audrey header is just “Audrey” with zero stage elements; Aoi shows “Stage 1/4”; a custom character with no `mod_id` shows no stage. No page errors. 162 tests, lint 0 errors, build succeeds.

## 49. Work log — mobile appearance sliders + Settings minimize

- **Slider stability.** Chat background transparency/blur now keep local slider state and debounce character writes by 80 ms (immediate commit on pointer-up), instead of writing the full character collection on every range tick. Background blur is capped at 20px on mobile to reduce full-screen `backdrop-filter` repaint pressure. Appearance labels still update live.
- **Settings updates.** The Settings app no longer dispatches character updates from inside a state updater; it computes the updated collection once, then saves/dispatches, avoiding repeated cross-window updates during a drag.
- **Home behavior.** Verified the Settings app is a normal window: mobile Home minimizes it (window count 0/not visible), and tapping the gear restores the same window. Desktop leaves it open as a normal window.
- Verified at 390×844 with rapid transparency/blur changes: no page errors or console errors, Settings remains alive, Home minimizes and gear reopens it. 162 tests, lint 0 errors, build succeeds.

## 50. Work log — mobile startup, nav stop, safe area

- **Mobile startup.** Mobile now opens on the desktop with chat closed; desktop still opens with chat visible. The Chat nav button opens chat and dispatches `openroom-chat-fullscreen`, so it always returns to full-screen even if the user had resized it, and always raises above app windows.
- **Bottom stop removed.** Removed the redundant mobile-nav Stop button (it sat in the safe-area zone and could be clipped). Stop remains in the chat header and the input area.
- **Safe-area gap.** The mobile nav is now `box-sizing: border-box` with height `56px + safe-area-inset-bottom`; chat/AppWindow heights and bottom offsets use the same inset. This prevents the nav/chat from leaving a gap or sliding under the home indicator. Chat bottom and nav top now meet exactly (gap 0 in test).
- Verified at 390×844: initial chat count 0 with app icons visible; Chat opens at 789px; resizing to 299px then pressing Chat returns to 789px; Home returns to desktop; no nav gap. Tests/lint/build pass.

## 51. Work log — remembered chat size, dock stop, nav height

- **Remembered chat size.** `mobileChatHeight`/`mobileChatFull` persist to `openroom-mobile-chat-size` on every change. Mobile still opens to the desktop, but the Chat button now restores the last size instead of forcing full screen. First visit defaults to full.
- **Stray plus removed.** The floating upload/plus circle is hidden on mobile.
- **Dock Stop restored.** The floating dock has a hard Stop button (`dock-stop`) only while generating. On mobile it remains visible above the nav even with an app open, so High/Reactive users can fully stop the turn until sending again.
- **Nav height correction.** Removed safe-area padding/height from the fixed nav and all chat/AppWindow offsets; the nav is exactly 56px and the chat bottom meets it with gap 0. Kept `100dvh` shell sizing and a translateZ compositing hint.
- Verified at 390×844: chat size 299px survives reload (279px restored in an earlier run), plus button hidden, dock Stop visible while generating and gone after stopping, chat-to-nav gap 0. Tests/lint/build pass.

## 52. Work log — Home minimizes without remounting apps

- AppWindow previously returned `null` for minimized windows, which unmounted the app and reset Settings tab/state. It now stays mounted and uses `display: none` when minimized; the same component instance is restored by the gear/recents.
- Verified at 390×844: Settings opened on Appearance (`before: true`), Home left the window mounted but hidden (`display: none`), and reopening the gear restored the same Appearance tab (`after: true`) without a restart. Tests/lint/build pass.

## 53. Work log — dock Stop pill

- The permanent dock Stop is now a labeled **Stop** pill (red, 58px minimum) rather than a circular icon. It still appears only while `aiGenerating` and remains hidden otherwise. Removed the unused Square icon import.

## 55. Work log — floating dock emergency stop

- Reverted the mobile-nav Stop. The floating dock now has a permanent circular red-square **Stop** control, matching desktop and visible over open apps on mobile.
- It dispatches the existing hard stop: aborts the active request, clears queued reactive actions, and latches `hardStopRef` until `handleSend` resets it. High/Reactive auto-actions are ignored while latched; sending a new user message restores normal behavior. Send→Stop in the input still works while chat is open.
- Removed the dock’s `mobileAppHidden` behavior so the emergency Stop is reachable from the desktop/app view. Verified: dock Stop visible at home and over the Backend app; after stopping a delayed generation, request count held at 3; sending again incremented to 4 and generated normally. Tests/lint/build pass.

## 56. Work log — visible bubble blur

- Bubble blur is a backdrop effect, so at 100% opaque bubbles it was invisible. The rendered `--bubble-opacity` is now capped as blur rises (`100 - blur*1.5`, floor 15%), keeping the user slider intact while making the frosting visible. Added `-webkit-backdrop-filter` alongside `backdrop-filter` for Safari/iOS bubbles, suggestions, action buttons, header, and mobile panel.

## 57. Work log — actual bubble blur fix

- Root cause: `.panel` had `backdrop-filter`, creating a backdrop root that isolated descendant bubbles; bubble `backdrop-filter` only saw the panel surface and appeared to do nothing. Moved the chat background blur to `.panel::before`, a sibling layer, while panel children sit above it. Bubble/action/suggestion backdrop filters now sample the app/wallpaper and visibly blur.
- Kept the effective-opacity cap so the frosting is visible even at 100% bubble opacity, and retained `-webkit-backdrop-filter`.
- Verified with pixel comparison: bubble blur 0 vs 20 differs by 48,136 pixels; chat background blur 0 vs 20 still differs by 235,604 pixels. Tests/lint/build pass.

## 58. Work log — dock vs full-screen apps

- Restored hiding the floating dock whenever a mobile app window is open; it no longer overlays app content.
- Added an emergency Stop button to the mobile app title bar (`window-stop-<id>`) whenever generation is active. Stop can be pressed while an app is open; it dispatches the same latched hard stop.
- Verified: dock hidden over Backend while idle and generating; app title Stop visible while generating; pressing it held the request count. Bubble blur and chat blur fixes remain in place.

## 59. Work log — canvas as a floating per-character app

- Replaced the modal canvas overlay with a draggable fixed window (z 150000). Desktop and mobile use the same window; mobile sizing is 92vw × 62vh above the nav, floating rather than full-screen. Dragging is clamped to the viewport.
- Added per-character canvas persistence in `lib/canvasStore.ts` (`openroom_canvases_<characterId>`). Every `show_canvas` creates a new version, opens it, and adds it to history.
- Canvas header now has a hamburger history menu with per-entry delete, a Download HTML button, and Close. When closed, a header canvas button reopens the current/latest canvas and its history. Removed the per-message **Show canvas** buttons.
- Canvas interactions use the existing sandbox bridge: `window.openroom.emit(event, payload)` is caught from the canvas iframe and queued as `[Canvas interaction] ...` for the model, so choosing options/prototypes can drive the next response.
- Updated the canvas tool/system prompt to describe the persistent draggable window, versions, image URLs, and `window.openroom.emit`.
- Verified at 390×844 with a mocked model: window 361×525 at x=16/y=133, header drag moved it, an in-canvas button triggered a `[Canvas interaction]` model call, download produced `Canvas-1.html`, history rendered, and no page errors. Tests/lint/build pass.

## 60. Work log — canvas desktop icon + Audrey menu

- Replaced the chat-header canvas button with a **Canvas desktop icon** (special app id 19, not an AppWindow route). It dispatches `openroom-open-canvas`; ChatPanel can render the canvas window even when the chat panel is hidden, so the icon works from the mobile desktop. With no saved canvas it opens a simple placeholder.
- Audrey’s desktop instructions now require a chalkboard menu whose items call `window.openroom.emit("menu_choice", { item, price })`; her next response reacts to the `[Canvas interaction]` and can update the canvas. Added defaults migration v5 to apply the instruction to existing Audrey installs.

## 61. Work log — stop canvas redraws every turn

- Audre's desktop instructions now explicitly say to call `show_canvas` only when the user asks for a visual or the visual content changes; ordinary replies/greetings/acknowledgements must leave the canvas alone. The global canvas prompt/tool description now says the same.
- Added defaults migration v6 to apply the instruction change to existing Audrey installs.

## 63. Work log — simplify Audrey canvas prompt

- Removed the instruction that told Audrey to redraw/update the canvas after every menu choice. She now creates the interactive menu when asked, reacts to `menu_choice` in chat, and leaves the canvas alone unless the user asks for a changed menu/order view. Added a suggestion to use an HTML app for things that need repeated iteration.
- Dropped the code-level duplicate-canvas guard; this is a prompt behavior change only. Migration v7 applies the new instruction to existing Audrey installs.

## 64. Work log — local terminal app

- Added **Terminal**, app 20 (`/terminal`, source `Terminal`), with vendored xterm.js + FitAddon in `public/vendor/xterm` so no runtime CDN is needed.
- `terminalServer.mjs` attaches a WebSocket server for `/api/terminal` in both Vite dev and preview. On Linux it runs the shell through `script` for a real PTY; otherwise falls back to a plain shell pipe. Input/output are base64 JSON frames; closing the socket kills the child.
- **Security:** the endpoint is loopback-only unless `OPENROOM_TERMINAL_ALLOW_REMOTE=1` is explicitly set. This matters because authentication is still deferred; exposing the app publicly with the terminal enabled would be a remote shell.
- Shell starts in `OPENROOM_TERMINAL_CWD` or `$HOME`, with initial rows/cols from the client. Resizing the window fits the display but does not yet send a PTY resize (known limitation).
- Verified in Chromium: Terminal app opens, shows `Connected`, `echo terminal_ok` executes, and output appears. Tests/lint/build pass.

## 65. Work log — terminal disabled by default

- The terminal is now **off by default**. `/api/terminal` returns 503 unless `OPENROOM_TERMINAL_ENABLED=1`. Remote clients also require `OPENROOM_TERMINAL_ALLOW_REMOTE=1`; otherwise 403.
- Terminal UI now shows “Terminal disabled or unavailable on this host” instead of hanging on Connecting when the socket is refused or closes before opening.
- Added both env flags to the `run.sh` / `run-prod.sh` headers. Remote terminal remains unsafe until authentication exists.

## 66. Work log — local remote-terminal override

- `run.sh` and `run-prod.sh` now source an optional gitignored `.env.local` before applying defaults. Created `.env.local` with `OPENROOM_TERMINAL_ENABLED=1` and `OPENROOM_TERMINAL_ALLOW_REMOTE=1` for this machine's build.
- The committed defaults remain terminal-off. Restart the dev/prod launcher for the override to take effect. Auth is the next task.

## 67. Work log — terminal IP allowlist / remote diagnostics

- `terminalServer.mjs` now auto-loads the repo `.env.local`, so remote flags apply even when launching Vite without `run.sh`.
- Added `OPENROOM_TERMINAL_ALLOWED_IPS` (comma-separated exact IPv4 or IPv4 CIDR). Remote access requires `ALLOW_REMOTE=1` and, when the list is non-empty, a matching IP. Added `/api/terminal-status` and `/api/terminal-settings`.
- Settings → Global → **Terminal Access** can enable/disable, allow remote, and edit allowed IPs. POSTs are host-loopback-only; remote clients get read-only fields.
- Terminal UI checks status first and reports the exact reason (disabled, remote disabled, IP not allowlisted) instead of hanging on Connecting. Fixed terminal spawn fallback if `$HOME` is missing.
- Verified `/api/terminal-status` from loopback and LAN; LAN allowlist match, fake non-listed IP denied with reason, remote settings POST 403; remote WebSocket ran `echo remote_ok`. If a reverse proxy is in front, it must forward WebSocket Upgrade for `/api/terminal`.

## 68. Work log — password auth

- Added `authServer.mjs`: single-user password auth with scrypt hashes stored in `~/.openroom/auth.json`, HMAC-signed HttpOnly session cookies (30 days), and auth APIs (`/api/auth/status|setup|login|logout`).
- First-run setup is **host-loopback only**. If `OPENROOM_AUTH_PASSWORD` is set in `.env.local`, that password configures auth directly and remote users can log in without host setup.
- `authMiddleware` now protects document routes, all non-auth APIs, and terminal WebSockets. Unauthenticated HTML requests redirect to `/login`; APIs return 401. Login page supports setup and normal sign-in.
- Terminal WebSocket handshake now requires a valid session cookie. Remote terminal still requires `ALLOW_REMOTE=1` plus a non-empty IP allowlist match; empty allowlist now fails closed.
- Verified with temp HOME: unauth `/` → 302 `/login`, `/login` renders, host setup sets cookie, authenticated `/` 200, unauth API 401, terminal WS without cookie 401, browser login → Shell → Terminal `Connected`. Tests/lint/build pass.

## 69. Work log — Characters app, card import, tags, and search

- Added **Characters** as app 21 (`/characters`, source `Characters`) with a desktop/mobile icon. The app embeds the existing `CharacterPanel`; the floating `+` now opens this app, and the old Shell upload modal was removed.
- Card import moved to `lib/characterImport.ts`: PNG/CharX cards create a character, save the card image, derive a palette, and dispatch `openroom-character-changed`.
- If the card-image upload fails, the character still imports without an image and the app shows a warning with the server status/body. Extraction failures remain hard errors.
- Character cards now import `data.tags` (array or comma string). The editor has a **Tags** field; the list shows clickable tag chips and a search box matching name, description, and tags.
- The shared panel styles use `--cc-*` theme variables, so Characters and Mod panels follow the active theme. Removed the duplicate inner close button; the app window is the only close. List action is **Select** (saves and closes); editor action is **Save** (persists) with **Back** to discard.
- Verified: imported `audrey-card.png` and a tagged test card; tag search and chips; Catppuccin Latte panel colors; Select closed the app and changed the active character. Tests/lint/build pass.

## 70. Work log — character versioning and approval-gated AI edits

- Added version history at `~/.openroom/character-history.json` (`/api/character-history`). Saves record the new state; same-day edits increment points (`1.0 → 1.1 → 1.2`), a new local day starts the next major (`2.0`), capped at 40 versions per character. The editor's **History** dialog restores any version; restoring creates a new version.
- Added a per-character **“Let this character see and edit the Characters app”** toggle, default off. Opening/selecting characters reports `OPENED`/`SELECTED` only when enabled; these still respect Quiet/Balanced/Reactive chat modes.
- The AI cannot open or close the Characters app (`USER_ONLY_APP_IDS` in `vibeContainerMock`). It can only act while the user has the app open. `UPDATE_CHARACTER` and `CREATE_CHARACTER` are documented in `Characters/meta_en/meta.yaml`.
- AI edits are **staged drafts**, not saves. The action fills the editor and returns “staged”; nothing is written until the user presses **Save**. **Back** discards the draft. AI-created characters do not enter the list until saved.
- Verified: baseline `1.0` → edit `1.1` → restore `1.2`; simulated previous-day history → `2.0`; AI update staged and unchanged in storage until Save; AI create staged then saved; Back discarded; AI open/edit while closed rejected; `OPENED`/`SELECTED` events emitted. Tests/lint/build pass.

## 71. Work log — mobile nav, recent-app icons, shared HTML apps, Manage chats

- Mobile nav order is now Recent apps, Home, Chat, Settings; the bar is 64px tall with 50px buttons. Recent apps list shows each window's app icon. The chat button toggles open/closed; a `+` beside the chat-list button starts a new chat.
- HTML apps were only in `localStorage` (`openroom_html_apps`), so a game created on the phone did not appear on desktop. They now persist to `~/.openroom/html-apps.json` through `/api/html-apps`, with localStorage as a cache. Startup merges the host list with local apps (migrating existing browser apps); focus/visibility refresh pulls host changes. App-id collisions are renumbered during merge.
- Settings → **Manage chats** now opens the chat panel and chat list instead of doing nothing when the chat was closed.
- Host-local: added `192.168.1.157` to the terminal allowlist in `~/.openroom/terminal.json` (not a repo change).
- Verified: mobile nav order/size, recents icon, chat toggle, new-chat button; created an HTML app, confirmed `/api/html-apps`, cleared localStorage and reloaded to see it return from the host; delete removed it from host/cache/icons; Manage chats opened the list. Tests/lint/build pass.

## 72. Work log — character trash, favorites, and explicit saves

- Character deletion is now a **trash bin**. The row action marks a character `trashed` and persists immediately; the list hides it and the Trash button shows the count. The trash view restores individual characters; **Empty Trash** requires a second click (`Empty Trash` → `Confirm Empty Trash`) and then permanently removes them. Trashing the active character switches active to the first remaining character and persists that switch.
- Added a favorite star per row. Favorites sort to the top immediately and persist without Select.
- **New Character** now opens a draft; nothing is added to the collection until the editor's **Save**. **Back** discards it.
- List actions no longer rely on **Select** to persist. Select only persists the active-character choice and closes the app. Field edits still save from the editor; imports still persist on import.
- Verified: favorite moved Sakura to the top and persisted; trashing a non-active row hid it and persisted; active trash switched active; restore worked; two-step empty removed the row from storage; New → Back added nothing; New → Save added the character; Select changed active and closed. Tests/lint/build pass.

## 73. Work log — gender removal, image preview, and uploads

- Removed the `character_gender_desc` field from the character type, bundled defaults, card import, editor, list, search, prompt, and AI update/create actions. Existing JSON fields are ignored.
- The editor avatar preview now uses a 360px square viewport with `object-fit: contain` and center positioning, so card images are no longer cropped/zoomed by default.
- Added **Upload** buttons for the default avatar and scene wallpaper. Uploads are saved under `_characters/assets/apps/character-assets/` through `/api/session-data` and fill the URL field with the host URL. Pasting any image URL still works; uploaded and card images are host files, not embedded in `characters.json`.
- Verified: Gender absent from the editor/search; preview computed `object-fit: contain`; avatar and wallpaper uploads produced `/api/session-data?path=.../character-assets/...` URLs and saved with the character. Tests/lint/build pass.

## 74. Work log — HTML app list/read/update tools

- Added `list_html_apps`, `read_html_app({app_id})`, and `update_html_app({app_id, title?, html?})` alongside `create_html_app`. The assistant can now find existing sandbox apps by appId, read their source, rename them, or replace their HTML without recreating them.
- Renaming updates the desktop icon and any open window title through `renameWindow`; replacing HTML refreshes an open sandbox iframe. `list_html_apps` reports appId, title, size, and owner.
- Updated Sakura's desktop instructions to use `list_html_apps` → optional `read_html_app` → `update_html_app` for renames/edits.
- Verified: created appId 1000, listed it, renamed it (window title changed), read the source, replaced the HTML (iframe showed v2). Tests/lint/build pass.

## 75. Work log — HTML app versions, download, import, and delete

- HTML apps keep up to 20 snapshots per app in `~/.openroom/html-app-history.json`, recorded on create, AI/update, restore, and import. The local cache is merged with the host so a just-made edit is visible immediately.
- A hamburger button in the **top-left** of a sandbox app title bar opens the version list with timestamps, source, size, and per-version Download, Delete, and Restore. The current version cannot be deleted. Restoring updates the title and HTML and reloads the iframe.
- The title bar has **Download HTML** on the left (saves the current source as `<title>.html`); the right side keeps only Minimize and Close. A red trash button at the top of the version list deletes the whole app after a modal warning.
- The desktop has an **Import HTML** icon. It accepts a local `.html` file, validates it like `create_html_app`, creates a sandbox app with the filename as its title, and opens it. Invalid files show a short error toast.
- Verified: imported `import-test.html`, downloaded it (correct filename/content), restored versions, and deleted it (app/window/history gone). Tests/lint/build pass.

## 76. Work log — desktop recents popover

- On desktop, the Open windows menu is now a fixed popover anchored 8 px above the recents button and horizontally centered on it, clamped to the viewport. Clicking outside still closes it; the mobile bottom sheet is unchanged.
- Verified: panel `position: fixed`, 8 px gap above the button, centered within 1 px, transparent overlay, outside click closes.

## 77. Work log — remove the redundant chat header stop

- Removed the stop icon from the chat header while generating. The send button already becomes Stop, so the header icon was redundant and too easy to hit by mistake. The image-generation status bar keeps its Cancel action.
- Verified: header actions are thinking, model thinking, export, minimize; sending turns the send button into Stop with no header stop present.

## 78. Work log — Backend app layout and config view

- Moved the model-list toggle (hamburger) to the far left of the Backend header.
- Selecting the Logs or Activity tab now closes the model list/drawer.
- Router status is green when up, red when down, and yellow (“model loading”) while any running model reports `starting`.
- The Config tab is now read-only: the path and full config entry are shown in a scrollable `<pre>`. The broken textarea editor and Save button were removed.
- Verified: toggle at the header’s left edge, Logs/Activity hide the list, mocked `starting` turns the dot yellow, and Config shows content with no textarea or Save button. Tests/lint/build pass.

## 79. Work log — Files app

- Added a **Files** app (appId 22) rooted at `OpenRoom/files/`, an empty, gitignored workspace created on startup. The app cannot see or modify the OpenRoom application files. The `/api/files` API supports list, read, download, write, mkdir, rename, delete, and raw upload. Every path is resolved against the root, and `..` plus symlink escapes are rejected.
- The UI has a breadcrumb, folder/file list, text editor with Save, download, multi-file upload, new folder/file, inline rename, and delete with confirmation. Text reads are capped at 1 MB and uploads at 50 MB; binary/large files offer download instead of editing.
- Verified: created a folder/file, edited and saved, uploaded, renamed, downloaded, and deleted a folder; traversal attempts returned 403. Tests/lint/build pass.

## 80. Work log — app theming and matching guide

- Added theme aliases in `themeToCssVars()` and moved the app palettes onto the shared theme variables. App windows now inherit the active character theme instead of each app carrying its own dark palette.
- Backend, Files, Album, Email, Twitter, Music Player, Image Studio, Terminal, Evidence Vault, Gomoku, Animation Studio, Home, Login, and the shared Characters/Settings panels follow the theme. Chess, FreeCell, and Diary keep their intentional game/paper canvases; their accents use the theme where it does not hurt readability.
- Terminal’s xterm colors are read from the inherited theme at startup.
- Double-check pass with the `ui-design` skill: app-window title/controls now use theme text, window controls are 24×24, low-opacity loading/secondary text was replaced with `--cc-text-muted`, and every theme palette’s `text`, `textMuted`, and `accent` now reach 4.5:1 against `bg`, `bg-2`, and `surface`. A browser audit of 11 apps under Catppuccin Latte and Mocha found no remaining text-contrast issues outside the intentional game canvases.

### How to make an app match the theme

Themes live in `apps/webuiapps/src/lib/themes.ts`. `themeToCssVars()` writes these variables onto the Shell root, so every app window inherits them. Use them directly; do not copy palette hex values into an app.

| Variable | Use |
| --- | --- |
| `--cc-bg` | App canvas / page background |
| `--cc-bg-2` | Sidebars, toolbars, headers |
| `--cc-surface` | Raised cards, active rows, inputs |
| `--cc-border` | Dividers, input borders |
| `--cc-text` | Primary text and icons |
| `--cc-text-muted` | Secondary text, placeholders, metadata |
| `--cc-accent` | Primary buttons, links, focus, selection |
| `--cc-danger` / `--cc-success` / `--cc-warning` | Errors, online/success, loading/warnings |
| `--cc-bg-rgb`, `--cc-text-rgb`, `--cc-accent-rgb` | Translucent overlays, e.g. `rgba(var(--cc-text-rgb), 0.06)` |
| `--cc-danger-rgb`, `--cc-success-rgb`, `--cc-warning-rgb` | Translucent semantic backgrounds |

The same values are exposed as short aliases for older app styles: `--bg-1`, `--bg-2`, `--bg-3`, `--surface`, `--border`, `--fg`, `--muted`, `--accent`, `--danger`, `--success`, `--warning`, plus `--bg-rgb`, `--text-rgb`, `--accent-rgb`.

Rules:

1. Root container: `background: var(--cc-bg, #121214); color: var(--cc-text, #e6e6e6);`
2. Panels/headers: `background: var(--cc-bg-2, ...); border-color: var(--cc-border, ...);`
3. Cards, inputs, selected rows: `var(--cc-surface, ...)`.
4. Hover/selection overlays: `rgba(var(--cc-text-rgb, 255, 255, 255), 0.06)` or `rgba(var(--cc-accent-rgb, ...), 0.12)`.
5. Primary controls and focus rings: `var(--cc-accent, ...)`. For hover, use `filter: brightness(0.9)` instead of hardcoding a darker accent.
6. Always include a fallback color so the page still renders in Login/standalone builds.
7. Do not use `:global(html)`, `:global(body)`, or hardcoded app-wide backgrounds. The app lives inside the Shell and should fill its window, not the document.
8. Keep genuinely game-specific colors (chess wood/pieces, FreeCell felt/cards, Diary paper) but theme the surrounding chrome and accents. Do not force theme text onto a fixed dark or light canvas if it hurts contrast.
9. Check at least `catppuccin-latte` and `solarized-light` as well as the default dark theme. Verify the app root, panels, inputs, modals, hover states, and status colors, not just the chat panel.
10. Palette constraint: `text`, `textMuted`, and `accent` must each reach 4.5:1 against `bg`, `bg-2`, and `surface`. When adding a theme, run that check before shipping it. Use `--cc-text-muted` for secondary text instead of low-opacity text.

## 81. Work log — Durable server jobs, HTML app persistence, multi-user hosting, and cleanup

- **Durable server-side streaming & background jobs (`serverJobs.mjs`, `serverMedia.mjs`, `serverJobsClient.ts`):**
  - Chat replies stream with real `stream: true` (OpenAI + Anthropic, CRLF-safe, live `respond_to_user` + live thinking streaming) and commit directly to disk on the server so mobile tab sleep or closing the browser never interrupts generation.
  - Non-UI chat tools (`create_html_app`, `update_html_app`, `list_html_apps`, `read_html_app`, `file_*`, `save_memory`, `show_canvas`, `generate_image`, `edit_image`) execute directly on the server; client-only UI tools (`app_action`, `list_apps`, `finish_target`) bridge when a tab is attached and fall back cleanly when offline.
  - Image Studio and Animation Studio (MiniMax H3) now submit background server jobs that survive tab closes and re-attach on reopen.
  - Removed the superseded local `wip/chat-jobs-streaming` experiment branch.
- **Persistent HTML vibe apps (`sandboxBridge.ts`, `sandboxStorage.ts`, `/api/html-app-storage`):**
  - Sandboxed HTML apps now get a persistent per-app `localStorage` shim cached locally and synced per user to the host (`<userDataDir>/html-app-storage/<appId>.json`), plus loosened playground iframe flags (`allow-downloads`, `allow-popups`, `allow-popups-to-escape-sandbox`, `clipboard-write`, `fullscreen`) while keeping `allow-same-origin` off.
- **Default-hidden admin apps & seamless opt-in multi-user (`dataStore.mjs`, `authServer.mjs`):**
  - Backend (15) and Terminal (20) are hidden by default (`hiddenByDefault`, `adminOnly`); solo dev mode (`./dev.sh`, default Quick Start) stays single-user with zero extra UI clutter.
  - Compiled hosting mode (`./start.sh`) unlocks opt-in multi-user accounts with auto-created isolated folders (`OPENROOM_DATA_DIR/users/<username>/`), per-guest Files sandbox, 500 MB default guest storage quota (`OPENROOM_GUEST_QUOTA_MB`), optional shared LLM/Image endpoint with secret redaction, guest SSRF protection, admin-only Terminal/Backend/codegen locks, and login rate limiting.
- **Mobile chat & thinking UX polish:**
  - Fixed mobile keyboard dismiss whiteout and fullscreen scroll overflow using `interactive-widget=resizes-content`, dark root overflow locking, and live `window.visualViewport` sizing.
  - Removed the duplicate lightning bolt button; header **Brain** icon now toggles inference thinking ON/OFF, and tapping a thinking block expands only that individual block.
- **Removed host `llama-swap` YAML config editing subsystem:**
  - Deleted `/api/config/*`, `LLAMA_SWAP_CONFIG`, and the Backend Config tab; all per-model overrides live cleanly as on-the-fly request params in `models/*.json`.

## 82. Work log — Doom app

- Added a **Doom** app (appId 23) that loads the open-source Freedoom Phase 2 build of Chocolate Doom compiled to WebAssembly. It runs in a same-origin iframe inside an app window, so pointer lock, fullscreen, audio, and IndexedDB saves stay scoped to the game.
- Vendored the static build under `public/vendor/freedoom/`: `doom.js`, `doom.wasm`, `doom.data` (Freedoom Phase 2), a game-only English shell, licenses, and the corresponding source. No network requests or CDN dependencies.
- First load is about 31 MB. Controls: WASD move, mouse look, click/Ctrl fire, Space use, Shift run, 1–7 weapons, F2 save, F3 load, Esc menu/release mouse.
- Verified: app opens, Play starts the engine, pointer lock engages inside the iframe, save status reaches IndexedDB, and the shell reloads cleanly. Build/lint/tests pass.

## 83. Work log — Mobile slider bar, desktop floating chat, notifications, live video wallpaper & yt-dlp (2026-12-05)

- **Mobile keyboard & chat slider overhaul:**
  - Hides bottom nav bar deterministically on editable input focus + `visualViewport` baseline tracking (fixing `interactive-widget=resizes-content` Android Chrome detection).
  - Replaced floating mobile dock bar with an always-on slim single-row chat bar (`47px`, square borders) flush above `.mobileNav`, with `[☰] [status dot] [active model]` left, centered dock controls (`Stop`, `Reset`, `Chat mode`, `Immersion`), and `[+] [🧠]` right.
  - Added two-stage flick physics (light flick up -> ~34% minimal partial height; longer flick / second flick up -> full screen; flick down -> collapsed) and preserved partial height when opening the mobile keyboard.
  - Replaced character name in chat header with active model name; removed header Download & Minimize buttons and moved Export into the Chats menu.
- **Desktop floating translucent chat, dock clock/notifications, & window tiling:**
  - Desktop chat is now an inset floating rounded translucent card (`12px` inset, `16px` radius, backdrop blur) with a left-edge width resize handle and draggable header that snaps back to default right-docked width/position.
  - Added a live time/date pill in the desktop dock that morphs into typing status / clickable 1-line notifications + unread badge when desktop chat is closed.
  - Added desktop tiling layout modes (`Floating`, `2 Columns`, `3 Columns`, `2 Rows`, `4 Grid`) in `windowManager.ts` / `Shell`.
- **Full-bleed live video wallpaper & self-managed `yt-dlp`:**
  - Removed the Live Wallpaper dock button; any video wallpaper (`.mp4`/`.webm`/`.mov`/`.ogg`/`.m4v`) now plays automatically full-bleed with an **"Allowed to play background audio"** toggle on the Character Card editor (off by default) and `loop` vs auto-revert on end.
  - Added `ytdlpManager.mjs` (self-managed `<OPENROOM_DATA_DIR>/bin/yt-dlp` + `250 MB` LRU cache + Range streaming at `/api/yt/*`) and `search_video` / `set_video_wallpaper` tools.
- **Proxy bug fix:**
  - Fixed `/api/llm-proxy` and `/api/comfy` premature `AbortError` (`502`) caused by listening on `req.on('close')` instead of `res.on('close')` in Node 22; live model discovery against `llama-swap` (`:8888`) verified (43 models).

## 84. Active Staged Roadmap — Patch Fixes + SillyTavern / Open WebUI Alignment

Designed to avoid data-model lock-in or rework across stages (referenced against local `refs/sillytavern` and `refs/open-webui`):

### Stage 1 — Patch-Notes Bugfixes & Shell Polish (fast stabilization pass)
- Fix `yt-dlp` clip download reliability (fallback to single-file muxed MP4 when `ffmpeg` is absent; surface stderr cleanly).
- Fix mobile toast firing on initial tab open for already-seen messages; give mobile notifications a fixed balanced semi-translucent glass opacity.
- Desktop dock stays centered on screen and only nudges left when the open chat panel would actually overlap it.
- Desktop window tiling switches to **drag-into-zone** snapping (windows open floating so desktop icons aren't covered; dragging into a layout zone snaps them cleanly) + full OS window edge resizing (left, right, bottom, bottom-left, bottom-right).
- Auto-expanding chat composer `<textarea>` (desktop & mobile) instead of 1-line scrollbar.
- Theme-matched scrollbars and number-input spinners globally; Settings -> Apps list fills full pane height.
- HTML app prompt checklist update (guard canvas dimensions before resize, wrap game loops in `try/catch`, avoid NaN draws).
- Backend (`llama-swap`) touch-ups: auto-select model on Run/Load; universal always-visible router log stream.
- Clean separation of solo/admin mode vs multi-user hosting UI; local loopback terminal enabled by default with explicit remote-access warning.
- Stage 1.5 polish: removed legacy stray floating Characters shortcut beside desktop dock (`.addBtn`); added `"Full"` 1-zone tiling layout filling the available tiling space; added UI font selector in Settings -> Appearance (`uiFonts.ts`) with curated free open-source fonts (including Japanese neo-grotesk picks M PLUS 1p, Zen Kaku Gothic New, Noto Sans JP) plus Custom/Installed font-family input.

### Stage 2 — Mobile Immersion, Glass Navbar & Unified Chat Architecture (DONE — 2026-12-05)
- **Custom font uploads & terminal hint:** `/api/fonts` supports uploading `.otf` / `.ttf` / `.woff2` / `.woff` fonts synced across devices via `@font-face` + `/api/fonts/prefs`; remote Terminal Access settings now explicitly instruct opening `http://localhost:<port>` on the host PC.
- **YouTube instant 1080p stream proxy + Video Library:** `ytdlpManager.mjs` resolves direct 1080p full-length streams at `/api/yt/stream/<token>.mp4` (Range proxy or zero-reencode `ffmpeg -c copy` fragmented MP4) plus persistent `<userDataDir>/videos/` library (`/api/yt/library`, `list_video_library`, `save_to_library`) with live `video_state` progress bars in chat.
- **Single-source-of-truth message & branch data model** (SillyTavern-aligned, Open WebUI multi-model ready):
  - Every message editable/deletable/branchable at any time (updating both display & LLM history); real chat **branches** (`parentChatId`, `branchPointMessageId`, `Branch` badge) in reworked **Chats & Branches** manager with search; `SwipeVariant` carries `modelId`; per-chat System Prompt override & SillyTavern Author's Note (with configurable depth).
- **Mobile Glass Navbar, Left-Edge Drawers & Immersion Mode:**
  - 3-button glass `.mobileNav`: **Recents · Home · Stop**.
  - **Productivity (Non-Immersion) Mode:** Swipeable left-side Apps drawer open by default (with compact Immersion / Reset scene / Reactivity strip), swipeable left to clear the character portrait/future Live2D view and pullable back from the left edge.
  - **Immersion Mode:** All desktop app icons hidden; chat sits at the bottom (~52dvh, draggable top fade edge) fading smoothly into full transparency; swiping right from the left edge (upper half) slides out a vertical glass Quick Dock (`Immersion · Reset scene · Reactivity`).
  - **Non-immersion top bar:** Minimal clickable **Model switcher** + **token counter** (hidden when collapsed).
  - **Composer flanking controls (SillyTavern style):** Left `☰` hamburger menu (`Thinking`, `Chats & branches`, `New chat`, `Correction / Guided gen…`, `System prompt & Author's note…`); Right `⚙` Settings gear.
- **Chat Bubble & Message Actions Overhaul (desktop & mobile):**
  - Grouped circular avatar + author name on first bubble of each speaker run; inline expandable `"Thinking"` / live `"Thinking…"` inside assistant bubbles; top-right `⋯` expanding horizontally into icon actions (`Regenerate`, `Edit`, `Copy`, `Branch`, `Delete`, `Continue` [fixed raw text completion with system prompt & chat-only fallback], `Correction / Guided Generation`), plus repeatable `"Actions taken"` inside bubbles.
- **Stage 2.6 Mobile Polish (DONE — 2026-12-06):**
  - Symmetrical 5-button glass `.mobileNav`: **Recents · Close App · Home · Chat · Stop** (Home centered; Chat raises/lowers chat in both regular & immersion modes; Stop in dark crimson `#c9343c`).
  - Slim collapsed glass chat strip (`~28–35px`) above `.mobileNav` in both modes; removed left/right side edge pill handles and immersion top dots; swiping left-to-right anywhere closes the Right Quick Dock.
  - Right Quick Dock & Wallpaper/Scene Menu upgrades: re-iconed Reset to **Wallpaper** (`Image`), added video wallpaper media controls (**Play/Pause, Skip -15s / +15s, Mute/Unmute, Volume 0–100%**) and **Delete** buttons for Recent Wallpapers & Saved Video Library items.
  - Compact glass **Chats & Branches** popup (replacing full-screen takeover) + **Switch model** entry inside the composer `☰` hamburger menu.

### Stage 3 — User Personas (Tab inside Characters App) (DONE — 2026-12-06)
- Added a **Personas** tab inside the **Characters** vibe app (`PersonasTab.tsx`, `personaManager.ts`, `/api/personas`): create/edit/delete user personas (name, avatar upload/URL, description, default persona, per-character lock).
- Injects active persona (`{{user}}` + description) into prompts and displays persona avatar + name on user chat bubbles.

### Stage 4 — Model Manager & Custom Models Vibe App + Text Completion & Per-Backend Samplers (DONE — 2026-12-06)
- Standalone **Models / Model Manager** vibe app (`appId: 24`, `/models`, `src/pages/Models/`, `src/lib/modelRegistry.ts`, `/api/models-config`):
  - Open WebUI-style **multi-API connection manager**: add/edit/test/enable/delete multiple API backends (`llama.cpp` / `llama-swap`, `TabbyAPI`, `vLLM`, `OpenAI`, `Anthropic`, `OpenRouter`, `Custom`) and discover **all models across every enabled API simultaneously** in one searchable list.
  - Create/edit/duplicate/delete named **Custom Models** wrapping any discovered base model (with API bound automatically from the model selection), custom system prompt, per-backend sampler preset (replacing broken `adaptive_p` with `adaptive_target` + `adaptive_decay` and auto-migrating legacy values), and SillyTavern-style **Text Completion mode** (ChatML, Llama 3, Gemma, Mistral, DeepSeek, Alpaca, and Raw instruct templates, custom stop strings, and streaming `/v1/completions` in `serverJobs.mjs`).
  - All LLM provider/API settings removed from Global Settings; **Settings** (`appId: 18`) is now a dedicated desktop/mobile vibe app for Apps, Fonts/UI, Image Gen, and System/Terminal, while the composer `⚙` gear opens floating glass **Appearance** & **Samplers** popups (docked at top of screen in Immersion Mode).

### Stage 5 — Final Mobile/Desktop Layout, Chat Manager Tree, Lorebooks, Multi-Model Compare & Interactive Live2D Stage (DONE — 2026-12-06)
- **Final Mobile & Desktop Layout:** Removed left/right edge swipe drawers; mobile non-immersion shows a fixed-height scrollable app pane in the bottom half (unobstructed character top half); mobile Immersion hides desktop icons and turns **Recents** into a centered floating glass card (`Apps` scrollable grid · `Immersion / Wallpaper / Music / Reactivity` quick controls · `Recent apps` bars), with `Music` opening a compact glass media pane; desktop apps constrained to a scrollable left 1/3 column; mobile `Home` minimizes apps and collapses chat; fixed Immersion bubble blur by removing the `mask-image` backdrop-root isolator; removed `⋯` bubble popup in favor of left-aligned bottom inline actions (`Edit, Copy, Branch, Delete, Continue`), spacious two-field Edit Message glass popup (`Reasoning` + `Message`), Character Name + Token Count header, and SillyTavern-style `x/y` horizontal swipe-to-regenerate.
- **Chat Manager & Per-Message Telemetry (`appId: 25`, `/chats`, `src/pages/Chats/`):** Interactive branching tree, cumulative token history bar chart, and per-message telemetry inspector (`modelId`, `backend`, `completionMode`, `promptTokens`, `completionTokens`, `durationMs`, exact `samplers` snapshot).
- **Lorebooks Vibe App (`appId: 26`, `/lorebooks`, `lorebookManager.ts`, `/api/lorebooks`):** SillyTavern-compatible World Info with global & character-linked books, primary/secondary keys, selective logic, regex, constant entries, insertion position/depth, scan depth, token budget, and ST JSON import/export wired into prompt assembly.
- **Multi-Model Compare (Open WebUI style):** Select 2+ models/custom models in non-immersion chat to fan out in parallel side-by-side compare columns and commit the winner while preserving alternates as swipes.
- **Interactive Live2D Cubism 4 Stage + DeepSeek-chan (`Live2DStage/`, `live2dManager.ts`, `deepseekWhaleCharacter.ts`, `/api/live2d`):** Self-hosted vendored PixiJS 6 + Cubism 4 Core + `pixi-live2d-display` runtime serving both local non-commercial DeepSeek Whale models (`whale-girl-live2d` `c_0120` and `deepseek-chan-live2d` `大肥鱼`) with automatic expression/motion injection, global pointer gaze tracking, direct headpat/body-tap reactions, app-window & chat-activity awareness, streaming lip-sync, and live model/expression controls.
