# OpenBloom

OpenBloom 是一个面向本地模型与角色的自托管桌面环境，是
[MiniMax-AI/OpenRoom](https://github.com/MiniMax-AI/OpenRoom)（MIT）的分支。项目围绕 llama-swap、llama.cpp、TabbyAPI、vLLM 以及其他 OpenAI 兼容后端构建，而不是依赖云端 API。

- 仓库：<https://github.com/Ganju0/openbloom>
- 上游：<https://github.com/MiniMax-AI/OpenRoom>
- 设计与功能记录：[PROJECT.md](./PROJECT.md)
- 变更记录：[CHANGELOG.md](./CHANGELOG.md)

## 这个分支做了什么

- **本地模型优先。** 通过 base
  URL 接入 llama.cpp/llama-swap、TabbyAPI、vLLM 或任意 OpenAI 兼容端点。模型列表从 `/v1/models`
  获取；每个模型的请求参数保存在 `~/.openroom/models/{model}.json`。
- **llama-swap 控制应用。**
  Backend 应用可以列出模型、加载/卸载/重启、查看日志和进行中的请求、编辑模型请求参数，以及读写 llama-swap 配置条目。Agent 也可以调用同样的动作。
- **角色驱动聊天。**
  内置 Sakura、Audrey、Aoi；支持 SillyTavern 角色卡导入、每个角色的壁纸/主题/应用/采样器/剧情模组、开场白、头像模式、记忆、建议回复、消息编辑、原生 Continue、重新生成/切换回复，以及思考内容的捕获与推理开关。
- **可被模型操作的桌面。**
  内置应用向 Agent 暴露结构化动作；角色生成的单文件 HTML 应用运行在沙箱中，并通过宿主桥接上报状态和事件。
- **本地图像与视频。** ComfyUI 图像生成（默认 Krea 2）、Image Studio、Animation Studio（MiniMax
  H3 图生视频）以及 Album 集成。生成的图片进入 Album 和 Image
  Studio，可以显示在画布或 HTML 应用中；除非用户明确要求，否则不会改变壁纸。
- **单进程。** 开发与预览模式下由 Vite 同时提供前端和全部 `/api` 路由，没有独立 sidecar 进程。
- **单用户密码认证。** 首次设置只允许从宿主机本地完成；也可以通过 `OPENROOM_AUTH_PASSWORD` 配置。
- **本地终端，默认关闭。**
  通过 WebSocket 提供真实 PTY；默认只允许 loopback，开启远程访问并配置 IP 白名单后才允许远程连接。

## 快速开始

需要 Node.js 18+ 和 pnpm 9+。

```bash
git clone https://github.com/Ganju0/openbloom.git
cd openbloom
pnpm install
./run.sh
```

打开 <http://localhost:3000>。首次运行时在宿主机上设置密码，然后在 **Settings**
中把 LLM 提供商指向你的后端。

生产构建与预览：

```bash
./run-prod.sh
```

`run.sh` 和 `run-prod.sh` 会读取 `.env.local` 并强制正确的 `NODE_ENV`。如果依赖 `/api`
中间件，请使用这两个脚本，而不是直接运行 `pnpm dev`。

## 后端

在 **Settings → Global settings** 中选择提供商；模型字段旁的刷新按钮会请求 `/v1/models`。

| 后端                                                 | 提供商      | Base URL 示例               |
| ---------------------------------------------------- | ----------- | --------------------------- |
| llama-swap                                           | `llama.cpp` | `http://127.0.0.1:8888`     |
| llama.cpp server                                     | `llama.cpp` | `http://127.0.0.1:8080`     |
| TabbyAPI                                             | `OpenAI`    | `http://127.0.0.1:5555/v1`  |
| vLLM                                                 | `OpenAI`    | `http://127.0.0.1:9999/v1`  |
| OpenAI                                               | `OpenAI`    | `https://api.openai.com/v1` |
| DeepSeek、Z.ai、Kimi、OpenRouter、Anthropic、MiniMax | 内置提供商  | 提供商默认值                |

TabbyAPI 的模型加载模式可以直接使用：设置
`inline_model_loading: true`，聊天请求会按模型名自动加载。vLLM 和 llama.cpp 只需填写 base URL。

**思考开关。** 聊天头部的模型思考开关默认开启。开启时不发送任何推理提示，由后端/模板决定；关闭时对
`llama.cpp` 发送 `reasoning_effort: no_think`，对 `deepseek` 发送
`low`，其他 OpenAI 兼容后端不发送该字段。如果后端需要特定值，请在 **Request Params** 中显式设置。

## 环境变量

| 变量                             | 默认值                  | 用途                                                                                            |
| -------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------- |
| `LLAMA_SWAP_URL`                 | `http://127.0.0.1:8888` | llama-swap 控制与聊天端点                                                                       |
| `LLAMA_SWAP_CONFIG`              | 本地配置路径            | Backend 应用编辑的 YAML 文件；请设置为你的 llama-swap 配置                                      |
| `COMFY_URL`                      | `http://127.0.0.1:8189` | `/api/comfy` 代理使用的 ComfyUI 端点；Settings 中的图像 base URL 默认为 `http://127.0.0.1:8188` |
| `OPENROOM_AUTH_PASSWORD`         | 未设置                  | 单用户密码；未设置时首次运行从宿主机设置                                                        |
| `OPENROOM_TERMINAL_ENABLED`      | 关闭                    | 设为 `1` 启用终端应用                                                                           |
| `OPENROOM_TERMINAL_ALLOW_REMOTE` | 关闭                    | 设为 `1` 允许非 loopback 终端客户端                                                             |
| `OPENROOM_TERMINAL_ALLOWED_IPS`  | 空                      | 允许使用远程终端的 IP/CIDR，逗号分隔                                                            |
| `OPENROOM_TERMINAL_CWD`          | `$HOME`                 | 新终端会话的起始目录                                                                            |

把覆盖项写在仓库根目录的 `.env.local`；启动脚本以及认证/终端服务都会读取它。

## 数据

所有持久化数据位于 `~/.openroom`：

- `config.json` — LLM 与图像生成设置
- `characters.json`、`mods.json` — 角色与剧情模组集合
- `sessions/{character}/{mod}/` — 聊天记录、记忆、生成文件
- `models/{model}.json` — 每个模型的请求参数
- `auth.json`、`terminal.json` — 密码哈希与终端访问设置

聊天记录和生成媒体由开发/预览中间件写入磁盘，因此刷新后仍然存在。重置会话是破坏性操作。

## 角色

- **Sakura**（默认）— 樱花壁纸，简洁的助手人格，包含内置应用与 HTML 应用的详细操作说明。
- **Audrey** — 内置咖啡店角色卡与场景。
- **Aoi** — 带 `space_adventure` 剧情模组的演示角色。

支持从 SillyTavern 角色卡导入，并可按角色设置主题、壁纸、隐藏应用、采样器、开场白和剧情模组。Agent 也可以创建单文件 HTML 应用，应用归属于创建它的角色。

## 内置应用

Album、Animation Studio、Backend、Chess、Diary、Email、Evidence Vault、FreeCell、Gomoku、Image
Studio、Music、Settings、Terminal、Twitter 和 Home。角色生成的 HTML 应用会在运行时出现在桌面上。

上游的 `/vibe`
工作流仍保留，作为开发期生成编译型 React 应用的方式；角色运行时的应用路径是 HTML 沙箱。

## 架构

```
apps/webuiapps/            浏览器桌面、聊天、应用与全部 /api 中间件
  src/lib/                 LLM 客户端、角色、模组、动作、llama-swap 客户端
  src/pages/               每个内置应用一个目录
  vite.config.ts           开发/预览模式下所有 /api 路由的中间件
apps/server/src/server.mjs llama-swap 代理、配置编辑、模型参数（由 Vite 使用）
packages/vibe-container/   iframe SDK 类型；运行时使用 vibeContainerMock.ts
e2e/                       Playwright 测试
.claude/ .pi/              开发期应用生成工作流
```

正常运行时没有独立后端：`run.sh` 启动 Vite，服务器模块作为同一进程的中间件挂载。`apps/server`
仍可单独运行用于开发。

## 开发

```bash
pnpm install
./run.sh                                      # 开发模式 :3000
./run-prod.sh                                 # 构建 + 预览 :3000
pnpm build                                    # 仅生产构建
pnpm --filter @openroom/webuiapps test        # Vitest
pnpm test:e2e                                 # Playwright
pnpm lint                                     # ESLint --fix
pnpm pretty                                   # Prettier
```

## 许可证

MIT。OpenBloom 是 [MiniMax-AI/OpenRoom](https://github.com/MiniMax-AI/OpenRoom)
的分支；上游版权归 MiniMax 所有。
