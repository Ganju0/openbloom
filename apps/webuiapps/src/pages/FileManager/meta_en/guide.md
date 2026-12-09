# Files App Guide

The **Files** app (`appName: files`, `appId: 22`) browses the user's real Files folder on disk.

## Important: Two Separate Storage Roots

1. **User Files app folder** — accessed via top-level tools:
   - `list_user_files({ directory? })` — list files/folders in the Files app.
   - `read_user_file({ path })` — read a UTF-8 text/markdown/JSON/code file from the Files app (up
     to 200 KB).
   - `write_user_file({ path, content })` — write/overwrite a file in the Files app and get a
     downloadable URL (`/api/files/download?path=...`).
   - Requires the character's **File writes** permission (`allow_file_writes`, enabled by default in
     Assistant mode).

2. **Per-character session workspace** — accessed via `file_list`, `file_read`, `file_write`,
   `file_delete`:
   - Scoped to the active character's session (`apps/{appName}/...`).
   - Do **not** look for `write_user_file` output via `file_list("user-files")` — always verify with
     `list_user_files()` and `read_user_file({ path })`.

## Opening the UI

Use OS-level `OPEN_APP` with `app_name: "files"` to open the Files window for the user.
