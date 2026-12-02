# Image Studio

Generate images with the local ComfyUI (Krea 2) and manage the gallery.

## Data

Each generated image is stored as JSON at:

```
apps/imagestudio/data/images/{id}.json
```

Shape:

```json
{
  "id": "abc123",
  "prompt": "a red fox in a snowy forest",
  "src": "data:image/png;base64,...",
  "createdAt": 1730000000000
}
```

## Actions

- `REFRESH` — reload the gallery from disk.

## Notes

- "Send to Album" writes the same `{id, src, createdAt}` entry to
  `apps/album/data/images/{id}.json`.
- "Set wallpaper" dispatches the OS `SET_WALLPAPER` action and persists
  `/wallpaper/state.json`.
