# Backend

Control app for the local llama-swap router.

## What it shows

- Models: every model in `/v1/models`, with state (`ready`, `starting`, `stopping`, `stopped`), the
  loaded model from `/running`, and server health.
- Model detail tabs: `logs` (that model's upstream output), `activity`
  (`/api/metrics/activity?model=...`), `inflight` (requests currently running, each with a cancel
  button), `params` (stored request parameters as JSON).

## Actions

- `LOAD_MODEL` / `UNLOAD_MODEL` / `RESTART_MODEL` with `modelId`.
- `UNLOAD_ALL` to stop every model.
- `REFRESH_MODELS` to re-read the model list and running state.
- `SELECT_MODEL` to open one model's detail view.
- `CANCEL_INFLIGHT` with `requestId`.
- `GET_MODEL_PARAMS` / `SET_MODEL_PARAMS` with `modelId`; params is a JSON object merged into
  requests. This changes sampling and reasoning settings without restarting the router.

## Notes

- Loading or unloading the model that serves this session ends the session.
