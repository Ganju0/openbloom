---
description: Build or change a VibeApp through the staged workflow
argument-hint: "<AppName> [Description]"
---
# VibeApp Workflow Orchestrator (pi)

Arguments: `$ARGUMENTS` in the form `{AppName} [Description]`.

- Description present, app does not exist → creation mode.
- Description present, workflow already completed → change mode.
- App name only → resume from the last interruption point.
- `{AppName} --from=XX` → reset stage `XX` and all later stages to `pending`.

## State

Read `.claude/thinking/{AppName}/workflow.json`.

- Missing file (creation mode): create `.claude/thinking/{AppName}/outputs/`, then write `workflow.json` with `mode: "create"`, all stages `pending`, `currentStage: "01-analysis"`, and the description.
- Exists, description present, all stages completed (change mode): set `mode: "change"`, replace stages with the four change stages, all `pending`, `currentStage: "01-change-analysis"`, record `changeDescription`.
- Exists, no description (resume mode): continue from `currentStage`.

Creation stages:

```
01-analysis      outputs/requirement-breakdown.json
02-architecture  outputs/solution-design.json
03-planning      outputs/workflow-todolist.json
04-codegen       (no artifact)
05-assets        outputs/asset-manifest.json
06-integration   (no artifact)
```

Change stages:

```
01-change-analysis      outputs/change-analysis.json
02-change-planning      outputs/change-todolist.json
03-change-codegen       (no artifact)
04-change-verification  (no artifact)
```

## Stage loop

For `currentStage`, until every stage is completed:

1. Read `.claude/workflow/stages/{currentStage}.md`; parse frontmatter `requires_rules`, `requires_outputs`, `produces`.
2. Read each rule from `.claude/workflow/rules/{rule}` and each artifact from `.claude/thinking/{AppName}/outputs/{output}`.
3. Execute the stage instructions. Write only under `src/pages/{AppName}/` for code stages.
4. If `produces` is set, confirm the artifact exists under `outputs/`.
5. Update `workflow.json`: current stage `completed`, next stage `in_progress`, `currentStage` to the next ID, `updatedAt` to now.

On failure: record the error in the thinking directory and leave the current stage `in_progress`.

## Rules

- Follow `.claude/workflow/rules/app-definition.md`, `meta-yaml.md`, `guide-md.md`, `responsive-layout.md`.
- Do not hardcode container dimensions.
- Do not read or modify other App directories under `src/pages/`.
- Finish with a short report: app name, route, artifacts directory, stage status.
