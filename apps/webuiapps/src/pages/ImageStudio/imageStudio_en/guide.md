# Image Studio — ComfyUI Workflows & Character Wallpaper Guide

Image Studio runs local ComfyUI workflows (images & videos), auto-converts UI-format graphs and
subgraphs into API prompts, saves all outputs to Image Studio and the Album, and supports raw
ComfyUI API JSON execution.

## Core Workflow Loop (Always Follow)

1. **`LIST_WORKFLOWS`** — discovers saved presets and live workflows on the connected ComfyUI server
   (e.g. `image_krea2_turbo_t2i.json`, `image_minimax_h3_image_edit.json`,
   `video_minimax_h3_i2v.json`, etc.). There is **no hardcoded ComfyUI default**; pick the workflow
   that fits the task.
2. **`SELECT_WORKFLOW`** (`workflow_id`) — loads & converts the chosen workflow and returns its
   `nodeTypes` and `detectedBindings`.
3. **`INSPECT_WORKFLOW`** _(optional, for debugging or custom edits)_ — returns the full converted
   API JSON, detected parameter bindings, current settings, and `lastError`.
4. **`GENERATE`** — runs the active workflow (accepts optional `workflow_id`, `prompt`, `width`,
   `height`, `steps`, `cfg`, `seed`, `batch_size`, `frames`, and `image_url`).
5. **`RUN_RAW_WORKFLOW`** — submits any raw ComfyUI API-format JSON string (`workflow_json`)
   directly to `/prompt` with optional `prompt` and `image_url`.
6. **`view_image`** — after generation succeeds, call `view_image(url)` to visually inspect the
   result!

---

## Recipe: Turn a Character Portrait into Desktop (16:9) & Mobile (9:16) Wallpapers

1. Grab the character's portrait URL via `Characters` → `LIST_CHARACTERS` (look at `avatar_url`) or
   `list_album_images`.
2. Call `ImageStudio` → `LIST_WORKFLOWS` and pick an image-editing / reference workflow (prefer
   `image_minimax_h3_image_edit.json` or `krea2_anypaint_workflow.json` /
   `api_krea2_style_reference.json`).
3. **Widescreen Desktop Wallpaper (`1280×720` or `1344×768`):**
   - Call `GENERATE` with `image_url: <portrait_url>`, `width: 1280`, `height: 720`.
   - Prompt explicitly to **preserve the exact character identity, face, hair, and outfit from
     `<Picture 1>`** while **expanding the background naturally horizontally to fill a cinematic
     16:9 widescreen frame** (leaving comfortable breathing room for desktop UI/chat on the right).
4. **Vertical Phone Wallpaper (`720×1280`):**
   - Call `GENERATE` with `image_url: <portrait_url>`, `width: 720`, `height: 1280`.
   - Prompt to **preserve the exact character from `<Picture 1>`** while **extending the scene
     vertically to fill a 9:16 portrait frame**, placing the character cleanly in the upper-middle
     third so the mobile chat sheet doesn't cover their face.
5. Call **`view_image`** on both outputs to verify quality, framing, and identity consistency.
6. Stage them into the character editor via `Characters` → `UPDATE_CHARACTER` (or
   `CREATE_CHARACTER`) with `avatar_url`, `desktop_wallpaper`, and `mobile_wallpaper` — **the user
   reviews and presses Save**.

---

## MiniMax H3 Image Edit Prompting Rules (Official Spec)

- **No Negative Prompts:** MiniMax H3 runs CFG 1 with no negative prompt branch. Always describe
  what _should_ appear positively.
- **Explicit Identity Lock:** State explicitly what stays locked from `<Picture 1>` (facial
  structure, eyes, hair, exact outfit, art style) vs. what changes (camera framing, expanded
  background, lighting, pose).
- **Explicit Resolution:** Always set target `width` and `height` before generating (`1280×720` /
  `1344×768` landscape, `720×1280` portrait, `1024×1024` square).
- **Avoid Cloud API Nodes for Local GPU:** Workflows named `api_*` (e.g. `api_krea2_t2i.json`) may
  use Comfy.org cloud nodes; prefer local GPU workflows (`image_krea2_turbo_t2i.json`,
  `image_minimax_h3_image_edit.json`, etc.).

## Data Storage

- Image Studio entries: `apps/imagestudio/data/images/{id}.json`
- Album entries: `apps/album/data/images/{id}.json`
