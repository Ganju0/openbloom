# OpenBloom — Model + media test results

Environment: llama-swap `http://127.0.0.1:8888`, ComfyUI `http://127.0.0.1:8189`
(ComfyUI dir `/mnt/4TBINLAND/COMFY/krea2-fresh`). Direct API tests, 2026-12-02.

## llama-swap matrix

Request: `/v1/chat/completions`, `max_tokens` 64–256, `reasoning_effort: no_think` where accepted.

| Model | Basic | Tool call | Vision |
|---|---|---|---|
| Hy4-flash-EXL3 | 200 `PONG` (604 ms) | `respond_to_user` | 200; correct hair/clothing description |
| Hy4-flash-W4A16-Merlin | 200 `PONG` (803 ms) | `respond_to_user` | 400 `hy4flash is not a multimodal model` |
| Qwen3.8-27B-W4A16-Merlin | 200 `PONG` (181 ms) | `respond_to_user` | 200, but visible answer truncated (`She has`) |
| Gemma-4-31B-EXL3-6bpw | 500 `upstream command exited prematurely` | — | 500 |
| Gemma-4-26B-A4B-vLLM-5090 | 500 `upstream command exited prematurely` | — | 500 |
| Nemotron-3.5-Super-VL-120B-A12B-W4A16-Merlin | 200 `PONG` | `respond_to_user` | 200, empty visible content |
| GLM-5.3-Flash-GM-RP-v3 | 500 `upstream command exited prematurely` | — | — |
| Deepseek-v4.1-Flash-1017-EXL3 | 200 `PONG` **without** `reasoning_effort`; 400 with `no_think` (template wants low/medium/high/max) | — | — |

Notes:
- `reasoning_effort` mapping in the app: DeepSeek → `low`; GLM → omit; others → `no_think`.
- Gemma and GLM failures happen upstream in llama-swap before the model answers (not an app error).
- Not every "vision 200" is useful: Qwen truncated and Nemotron returned no visible text in this probe.

## Krea 2 image

- Workflow: Krea 2 Turbo, UNET `krea2_turbo_fp8_scaled`, CLIP `qwen3vl_4b_fp8_scaled` (`type=krea2`),
  VAE `qwen_image_vae`, 8 steps, euler/simple, 1280×720.
- Result: success, 68 s, 1,054,709-byte PNG, visually correct autumn coffee-shop scene.

## MiniMax H3 video (i2v)

- Workflow converted from `video_minimax_h3_i2v.json` via ComfyUI `app.loadGraphData` +
  `app.graphToPrompt`; turbo LoRA (`minimax_h3_fl2v_turbo_8step...`), 8 steps, first = last frame,
  16:9.
- Result: success, 864×480, 4.46 s, 107 frames, 24 fps, 152 s wall time, 624,266-byte MP4.
- Extracted frame matches the source scene (barista/Audrey, autumn coffee shop).

## MiniMax H3 reference edit

- Workflow converted from `image_minimax_h3_image_edit.json`; LLM prompt-expander disabled
  (`ComfySwitchNode` false), direct prompt, reference image, 1.5 MP.
- Result: success, 1664×928, 128 s. Prompt: change the barista's orange sweater to emerald.
  Output changed both knit sweaters to green while preserving the woman, pose, shop and lighting.
- Shipped as the `edit_image` tool; UI is the tool path (no dedicated edit page yet).

## Commands

- Image: `node scratchpad/test_krea.mjs`
- Video: `node scratchpad/test_h3_video.mjs scratchpad/h3_i2v_api.json`
- Edit: `node scratchpad/test_h3_edit.mjs scratchpad/h3_edit_api.json`
- App tests: `pnpm --filter @openroom/webuiapps test && pnpm --filter @openroom/webuiapps build`

## App integration pass

All 13 built-in app windows opened without page errors on an isolated HOME.

- Chat: send/reply, stop mid-generation, edit, Continue (raw `/v1/completions`), Regenerate + swipes,
  multi-chat new/switch/rename/delete/export/import/search, clear, reset.
- Settings: model discovery (50 models), per-model JSON params merged into requests, post-history
  instructions appended after history, persistence across reload.
- Cards: real `Audrey_1 (1).png` import → active Audrey, orange palette, stable card wallpaper; the
  card survives resetting the previous session.
- Sandbox: stored app icon, iframe open, bridge emit → Reactive model call, reload persistence,
  memory-backed localStorage works.
- Themes: Catppuccin Mocha/Latte, per-character Gruvbox switch, wallpaper edit applies immediately,
  Reset Scene persists.
- Mobile 390×844: 390px panel, hidden avatar/bottom bar, drawer 390px, send/reply.
- Production preview: dist boots, health/config/session APIs 200, Animation Studio/Image Studio open.
- Real media: Krea 2 1280×720 (68 s); H3 864×480/4.46 s (152 s); H3 edit 1664×928 (128 s).
- 161 unit tests, ESLint 0 errors, production build succeeds.

Fixes found: header overflow, Settings async sync, iframe storage shim, image data-URL bloat and
legacy migration, character wallpaper application, stable `_characters` asset paths, generation
race guards, and swipe data in chat export.

## Real app integration (Hy4 + Krea)

Isolated HOME, real llama-swap `Hy4-flash-EXL3` and real ComfyUI `:8189`, no mocks:

- Prompt: "Call generate_image … then respond_to_user with one short sentence."
- Result: one assistant reply ("Nice view."), image status "saved to Album & Image Studio",
  matching entries under `apps/album/data/images/img-*.json` and
  `apps/imagestudio/data/images/img-*.json`, no page errors.
- This validates the full chat → tool call → ComfyUI → gallery → reply turn in the actual app.

## Phone shell pass

390×844 mobile viewport:

- Chat panel 788px high; bottom nav 57px; chat input stays above the nav.
- Home closes chat and shows the desktop; single-tap app icon opens a 390×788 full-screen window.
- Minimize hides the app; Recents lists it and restores it; Back minimizes the top app.
- No page errors. Desktop 1280×800 remains unchanged (no nav, 640px chat, 640×440 Album window with
  resize handle).

- Bottom-bar controls are hidden while a phone app is full-screen and return on Home; verified.

## Bundled Audrey

- Real card `Audrey_1 (1).png` copied to `public/audrey/audrey-card.png`; the generated scene and H3
  clip were removed because they did not match the card.
- Fresh collections open with **Audrey active**, theme `#411d0a`, and the original card as the
  wallpaper (`contain`, centered). No `emotion_videos` are configured.
- A v1 collection migrates once (`defaultsVersion: 2`): Audrey becomes active, her wallpaper becomes
  the card, generated clips are removed, and the merged collection is POSTed.
- Mobile nav: Stop replaces Back while generating; Stop, Home, Chat, Settings, Recents all in the
  bottom bar; Settings opens the modal; Chat toggles the panel.

## Centered character canvas

- `show_canvas` returns a centered sandboxed iframe, not an app icon.
- Desktop overlay ~762×562; mobile 361×525 above the 56px nav; close removes it.
- Per-character `desktop_instructions` appear in the system prompt; Audrey's menu/chalkboard
  instruction was present.

## Global system instructions

- Settings textarea (`openroom-global-instructions`) is appended to every character's system prompt
  before per-character `desktop_instructions`.
- Verified the text reaches the model request and persists across reload.
- Built-in tool/desktop/canvas guide remains hardcoded and always present.

## Greetings, static avatars, mobile presentation

- Card greetings: first + alternate messages seed a new chat; swipe 1/2 worked; Aoi's prologue was
  absent. Existing untouched prologues are replaced; chatted histories are preserved.
- `avatar_mode: card` kept Audrey's avatar image-only (0 videos, 1 image) even with old clip data.
- Mobile 390×844: transparent chat panel 288px high at bottom 788; floating bottom bar above it;
  mobile nav present; Immersion hid the icon grid.
- Floating duplicate Stop removed; mobile nav Stop remains while generating.

## Chat settings / mobile controls / canvas reopen

- Top Settings/Reset/Clear removed; bottom Settings and drawer Clear/Reset present.
- `{character}'s Chat Settings` full-screen on mobile (390×844), Cancel works, transparency 100%
  sets scrim to 0.
- Chat drag handle resized 288→412px; Maximize reached 659px; bottom bar follows.
- Card-only character hides the avatar panel (no duplicate card).
- Canvas close minimizes; header reopen button restores the sandboxed canvas.
