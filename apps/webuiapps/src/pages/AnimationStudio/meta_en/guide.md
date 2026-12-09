# Reaction Studio — Official MiniMax H3 Prompting & Chroma-Key Guide

Reaction Studio turns static character portraits into looping **Idle** and **Emotion Reaction**
videos (for either the **Chroma-Keyed Foreground Character Stage** over any wallpaper, or
**Full-Scene Animated Wallpapers**), alongside an **Image Gen** tab for portraits and 16:9 / 9:16
wallpapers.

> **Human-Only Save Rule:** The AI can inspect the board (`GET_BOARD`), write prompts
> (`SET_EMOTION_PROMPT`), stage wallpapers/portraits (`STAGE_VISUALS`), and start renders
> (`GENERATE_REACTION`), but **only the user can press "Save to Character"** so character cards are
> never accidentally overwritten.

---

## Official MiniMax H3 I2VA Prompt Format (HuggingFace Spec)

MiniMax H3 treats prompts as structured multimodal production specs. Every Image-to-Video (I2VA)
prompt **must** follow this exact two-part layout (alignment line → blank line → 3 mandatory
fields):

```text
For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.

integrated_multimodal_description: [Shot 1] (0.00s - 4.00s) The scene opens directly matching the character, lighting, and solid chroma green (#00FF00) background of <Picture 1>. Her facial structure, hair, outfit, and art style remain strictly locked to <Picture 1>. Only her expression, gentle breathing, subtle hair sway, and blinking animate. She breaks into a warm, genuine smile with a slight head tilt, keeping a relaxed posture. The camera remains completely locked and static for a seamless loop.
overall_soundscape: Quiet room tone with no speech.
non_diegetic_music: N/A
```

### First-and-Last-Frame (FL2VA) Alignment Line (when using 2 reference images)

```text
How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the 4.00-second mark of the target video.
```

---

## Key MiniMax H3 Prompting Rules

1. **Asset Locking:** Explicitly state what stays locked from `<Picture 1>` (facial bone structure,
   eyes, hair, exact garment design, art style) and what animates (micro-expressions, blinking,
   breathing, subtle posture shift).
2. **No Negative Prompts:** MiniMax H3 uses CFG 1 with no negative prompt branch — state what
   _should_ happen cleanly instead of using negative keywords.
3. **Anti-Lens-Stare Rule:** If you don't want the character staring directly into the lens (e.g.
   `shy` or `peaceful`), explicitly anchor their gaze
   (`"She glances slightly downward to the side, avoiding direct eye contact with the camera lens"`).
4. **Silent Character Loops:** For desktop avatar loops, keep
   `overall_soundscape: Quiet room tone with no speech.` and `non_diegetic_music: N/A` so H3 doesn't
   invent dialogue or background music.
5. **Spoken Dialogue & On-Screen Text (when wanted):** Wrap spoken dialogue in `<d>...</d>` tags
   inside `integrated_multimodal_description`, and verbatim on-screen text in English double quotes
   `"..."`.

---

## Chroma-Keyed Avatar Stage Tips

- To float a reaction video over **any** desktop/mobile wallpaper (like Live2D), first generate or
  edit the character portrait onto a **flat, evenly lit solid chroma-key background** (bright green
  `#00FF00` — or blue `#0000FF` if the character wears green!).
- Specify **locked static camera**, **even studio lighting**, and **solid flat chroma green
  background (#00FF00)** in every emotion prompt so the real-time WebGL chroma-key shader strips the
  background cleanly without edge flicker.
