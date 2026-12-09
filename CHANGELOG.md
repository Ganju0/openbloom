# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project adheres to
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Bundled Sakura character (cherry blossom wallpaper, assistant persona, built-in app and HTML app
  instructions), now the default selection.
- Chat text size slider in the character Appearance settings (11–20 px, applied to messages and the
  input box).

### Changed

- Character-generated images no longer change the wallpaper by default; show them on the canvas or
  in an HTML app instead.

### Fixed

- HTML wallpapers now render at a capped 30 fps and 1x pixel ratio, so a busy animated wallpaper no
  longer pins the GPU while sitting behind the app.
- On page load the chat model now follows the model llama-swap has loaded, so the first message no
  longer unloads it. Selecting a different model still sends requests to that model.
- OpenAI-compatible endpoints (TabbyAPI, vLLM, OpenAI) no longer receive the llama.cpp-only
  `reasoning_effort: no_think` value, which TabbyAPI rejected with HTTP 400.

## [0.1.0] - 2026-03-03

### Added

- Initial open-source release
- Desktop environment with draggable, resizable app windows
- AI Agent chat panel with LLM-powered tool calls
- Built-in apps: Music, Chess, Gomoku, FreeCell, Email, Diary, Twitter, Album, CyberNews
- Vibe workflow for generating new apps via Claude Code
- IndexedDB-based local file system
- i18n support (English, Chinese, Japanese)
- iframe communication SDK (`@gui/vibe-container`)
- Design token system with CSS variables
- CI pipeline (lint + build)
