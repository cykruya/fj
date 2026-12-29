# Jan - 开源 ChatGPT 替代方案

<img width="2048" height="280" alt="github jan banner" src="https://github.com/user-attachments/assets/f3f87889-c133-433b-b250-236218150d3f" />

<p align="center">
  <a href="README.md">English</a> ·
  <strong>中文</strong> ·
  <a href="README.ja.md">日本語</a>
</p>

<p align="center">
  <!-- ALL-CONTRIBUTORS-BADGE:START - Do not remove or modify this section -->
  <img alt="GitHub commit activity" src="https://img.shields.io/github/commit-activity/m/janhq/jan"/>
  <img alt="Github Last Commit" src="https://img.shields.io/github/last-commit/janhq/jan"/>
  <img alt="Github Contributors" src="https://img.shields.io/github/contributors/janhq/jan"/>
  <img alt="GitHub closed issues" src="https://img.shields.io/github/issues-closed/janhq/jan"/>
  <img alt="Discord" src="https://img.shields.io/discord/1107178041848909847?label=discord"/>
</p>

<p align="center">
  <a href="https://jan.ai/docs/desktop">快速开始</a>
  - <a href="https://discord.gg/Exe46xPMbK">社区</a>
  - <a href="https://jan.ai/changelog">更新日志</a>
  - <a href="https://github.com/janhq/jan/issues">问题反馈</a>
</p>

这是 [Jan](https://github.com/janhq/jan) 的离线分支：Windows 上的本地 AI，不会主动连接任何您没有要求它连接的地址。

## 与原版 Jan 的区别

- **安装包是完整的。** llama.cpp 引擎（CPU、Vulkan，以及 CUDA 11、12、13 及各自的运行库）、WebView2 96、Visual C++ 运行库、Bun、uv、Node.js 12.20.1 及默认列表中的四个 MCP 服务器、Jan Browser 浏览器扩展，以及首次启动时用于测试的超小嵌入模型，全部包含在内。安装和启动都不需要联网。聊天模型本身不包含在内。CUDA 11 只在驱动太旧时使用，llama.cpp 官方已不再发布它，目前也还没有在真实显卡上验证过。
- **模型只能导入，不能下载。** 模型中心已删除。请在 设置 > 模型提供商 > Llama.cpp 中点击“导入”，选择您已有的 GGUF 文件。初次启动的引导最后一步也会跳转到这里。
- **帮助是本地文件。** 文档以 `Jan.chm` 的形式随安装包提供。
- **网页搜索是一张表单。** 由您填写搜索服务的地址和 API 格式。Exa、Tavily、YaCy、DuckDuckGo、Bing、Yandex 等都是预设，只负责填表。
- **llama.cpp 是唯一内置的模型提供商。** OpenAI、Anthropic、Gemini 等都是预设，只负责填写“添加提供商”表单。所有在线提供商走同一套代码。
- **没有统计上报，不检查更新，也不自动更新。**
- **使用 Visual Studio 2019 编译**，支持 Windows 10 1809 及以上版本。

本地 API 服务器和 MCP 服务器与原版一致。

## 安装 (Installation)

运行 `Jan_<版本>_x64-setup.exe`。它由 [Windows offline installer](.github/workflows/windows-installer.yml) 工作流生成，您也可以[自行编译](#编译-windows-安装包)。

## 核心功能 (Features)

- **本地 AI 模型**：用 GGUF 文件运行大语言模型（Llama, Gemma, Qwen, GPT-oss 等）
- **云端集成**：通过 OpenAI 连接 GPT 模型，通过 Anthropic 连接 Claude 模型，以及 Mistral, Groq 等
- **自定义助手**：为您的任务创建专门的 AI 助手
- **兼容 OpenAI 的 API**：在 `localhost:1337` 运行本地服务器，供其他应用程序调用
- **模型上下文协议 (MCP)**：集成 MCP 以实现 Agent 自动化能力
- **隐私优先**：当您需要时，所有内容均在本地运行

## 源码构建 (Build from Source)

适合喜欢探索过程的用户：

### 前置要求 (Prerequisites)

- Node.js ≥ 20.0.0
- Yarn ≥ 4.5.3
- Make ≥ 3.81
- Rust (用于 Tauri 构建)

### 使用 Make 运行

```bash
git clone https://github.com/janhq/jan
cd jan
make dev
```

这将处理所有步骤：安装依赖、构建核心组件并启动应用程序。

**可用的 make 命令：**
- `make dev` - 完整的开发环境设置与启动
- `make build` - 生产版本构建
- `make test` - 运行测试和 lint 检查
- `make clean` - 清除所有生成文件并重新开始

### 手动构建命令

```bash
yarn install
yarn build:tauri:plugin:api
yarn build:core
yarn build:extensions
yarn dev
```

### 编译 Windows 安装包

先以管理员身份在 PowerShell 中运行一次：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\install-build-tools.ps1
```

它会安装 Visual Studio 2019 生成工具、Vulkan SDK，以及 CUDA 11.8、12.9、13.2 的编译器。Git、Node.js 20、Rust、CMake 和 Ninja 需要事先安装并加入 `PATH`。然后运行：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\build.ps1
```

编译过程会下载依赖；生成在 `src-tauri\target\release\bundle\nsis` 中的安装包不会下载任何东西。

## 系统要求 (System Requirements)

**获得良好体验的最低配置：**

- **macOS**: 13.6+ (3B 模型需 8GB RAM，7B 需 16GB，13B 需 32GB)
- **Windows**: 10+，支持 NVIDIA/AMD/Intel Arc GPU 加速
- **Linux**: 大多数发行版均可，支持 GPU 加速

有关详细的兼容性说明，请查看我们的[安装指南](https://jan.ai/docs/desktop/mac)。

## 故障排除 (Troubleshooting)

如果运行出现问题：

1. 查看我们的[故障排除文档](https://jan.ai/docs/desktop/troubleshooting)
2. 复制您的错误日志和系统规格信息
3. 在我们的 Discord `#🆘|jan-help` 频道寻求帮助：[Discord](https://discord.gg/FTk2MvZwJH)


## 贡献 (Contributing)

欢迎参与贡献！请参阅 [CONTRIBUTING.md](CONTRIBUTING.md) 以获取完整信息。

## 相关链接 (Links)

- [文档](https://jan.ai/docs) - 建议阅读的操作手册
- [API 参考](https://jan.ai/api-reference) - 供开发者参考
- [更新日志](https://jan.ai/changelog) - 了解修复和变更内容
- [Discord](https://discord.gg/FTk2MvZwJH) - 社区所在地

## 联系我们 (Contact)

- **Bug 反馈**: [GitHub Issues](https://github.com/janhq/jan/issues)
- **商务合作**: hello@jan.ai
- **人才招聘**: hr@jan.ai
- **综合讨论**: [Discord](https://discord.gg/FTk2MvZwJH)

## 许可证 (License)

Apache 2.0 - 因为分享即是关爱。

## 致谢 (Acknowledgements)

站在巨人的肩膀上构建：

- [Llama.cpp](https://github.com/ggerganov/llama.cpp)
- [Tauri](https://tauri.app/)
- [Scalar](https://github.com/scalar/scalar)
