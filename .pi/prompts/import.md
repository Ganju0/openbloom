---
description: Import a SillyTavern character card and generate its apps
argument-hint: "<card.png|card.charx|card.zip>"
---
# ST Card Import (pi)

Arguments: `$ARGUMENTS` is the path to a `.png`, `.charx`, or `.zip` card.

## 1. Extract

```bash
node .claude/scripts/extract-card.mjs "$ARGUMENTS"
```

Capture the JSON output. On error, report it and stop.

## 2. Summarize

Report the card source, character name, app count, lore count, regex script count, and each app's comment, keywords, format and tags.

## 3. Choose apps

If the request does not name apps, generate every app in the manifest. If it names apps, generate only those.

## 4. Generate

For each selected app, run the workflow in `.pi/prompts/vibe.md` with:

- App name: PascalCase from the app `comment`.
- Description: the app's scenario, tags, resources and example from the manifest.

Write only under `src/pages/{AppName}/`. Do not read or modify other App directories.
