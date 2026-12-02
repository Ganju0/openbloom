# 后端

本地 llama-swap 路由器控制应用。

## 显示内容

- 模型：`/v1/models` 中的全部模型，带状态（`ready`、`starting`、`stopping`、
  `stopped`）、`/running` 中的已加载模型和服务器健康状态。
- 模型详情标签页：`logs`（该模型上游输出）、`activity`
  （`/api/metrics/activity?model=...`）、`inflight`（当前在途请求，可取消）、
  `config`（该模型的 YAML 块）、`params`（已保存的请求参数 JSON）。

## 动作

- `LOAD_MODEL` / `UNLOAD_MODEL` / `RESTART_MODEL`，参数 `modelId`。
- `UNLOAD_ALL` 停止所有模型。
- `REFRESH_MODELS` 重新读取模型列表和运行状态。
- `SELECT_MODEL` 打开某个模型的详情视图。
- `CANCEL_INFLIGHT`，参数 `requestId`。
- `GET_MODEL_PARAMS` / `SET_MODEL_PARAMS`，参数 `modelId`；params 是合并进请求的
  JSON 对象。可在不重启路由器的情况下修改采样和推理设置。
- `READ_CONFIG_ENTRY` / `WRITE_CONFIG_ENTRY`，参数 `modelId`；entry 是该模型的
  YAML 块，缩进两个空格。写入会校验且只作用于该模型。配置变更需要重启生效。

## 注意

- 加载或卸载当前会话所依赖的模型会结束会话。
- 配置编辑会校验；无效 YAML 会被拒绝，文件保持不变。
