# Jan - Open-source ChatGPT replacement

<img width="2048" height="280" alt="github jan banner" src="https://github.com/user-attachments/assets/f3f87889-c133-433b-b250-236218150d3f" />

<p align="center">
  <strong>English</strong> ·
  <a href="README.zh.md">中文</a> ·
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
  <a href="https://jan.ai/docs/desktop">Getting Started</a>
  - <a href="https://discord.gg/Exe46xPMbK">Community</a>
  - <a href="https://jan.ai/changelog">Changelog</a>
  - <a href="https://github.com/janhq/jan/issues">Bug reports</a>
</p>

This is an offline fork of [Jan](https://github.com/janhq/jan): local AI for Windows that contacts nothing you did not ask it to.

## What is different from Jan

- **One complete installer.** The llama.cpp engine (CPU, Vulkan, and CUDA 11, 12 and 13 with their runtimes), WebView2 96, the Visual C++ runtime, Bun, uv, Node.js 12.20.1 with four of the default MCP servers, the Jan Browser extension, and the small embedding model that the first start tests with are all inside. Installing and starting need no network. Chat models are not included. CUDA 11 is for old drivers only and has not been tested on a graphics card yet: llama.cpp itself no longer releases it.
- **Models are imported, never downloaded.** The Hub is gone. Use Settings > Model Providers > Llama.cpp > Import with a GGUF file you already have. The setup guide ends there.
- **Help is a local file.** The documentation ships as `Jan.chm`.
- **Web search is a form.** You enter the address and the API format of a search service. Exa, Tavily, YaCy, DuckDuckGo, Bing, Yandex and others are presets that fill in the form.
- **llama.cpp is the only built-in provider.** OpenAI, Anthropic, Gemini and others are presets that fill in the "add provider" form. Every online provider runs through the same code.
- **No telemetry, no update check, no update.**
- **Built with Visual Studio 2019**, for Windows 10 1809 and later.

The local API server and MCP servers work as they do in Jan.

## Installation

Run `Jan_<version>_x64-setup.exe`. The [Windows offline installer](.github/workflows/windows-installer.yml) workflow builds it, or you can [build it yourself](#building-the-windows-installer).

## Features

- **Local AI Models**: Run LLMs (Llama, Gemma, Qwen, GPT-oss etc.) from GGUF files
- **Cloud Integration**: Connect to GPT models via OpenAI, Claude models via Anthropic, Mistral, Groq, MiniMax, and others
- **Custom Assistants**: Create specialized AI assistants for your tasks
- **OpenAI-Compatible API**: Local server at `localhost:1337` for other applications
- **Model Context Protocol**: MCP integration for agentic capabilities
- **Privacy First**: Everything runs locally when you want it to

## Build from Source

For those who enjoy the scenic route:

### Prerequisites

- Node.js ≥ 20.0.0
- Yarn ≥ 4.5.3
- Make ≥ 3.81
- Rust (for Tauri)

### Run with Make

In a clone of this repository:

```bash
make dev
```

This handles everything: installs dependencies, builds core components, and launches the app.

**Available make targets:**
- `make dev` - Full development setup and launch
- `make build` - Production build
- `make test` - Run tests and linting
- `make clean` - Delete everything and start fresh

### Manual Commands

```bash
yarn install
yarn build
yarn dev
```

### Building the Windows installer

In PowerShell, as administrator, once:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\install-build-tools.ps1
```

This installs the Visual Studio 2019 Build Tools, the Vulkan SDK and the compilers of CUDA 11.8, 12.9 and 13.2. Git, Node.js 20, Rust, CMake and Ninja have to be on `PATH` already. Then:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\build.ps1
```

The build downloads its dependencies. The installer it leaves in `src-tauri\target\release\bundle\nsis` downloads nothing.

### Developing on Windows

Run `make dev` from **Git Bash** (installed with Git for Windows) — make dispatches its recipes through `sh`, so a plain `cmd.exe` won't work.

The bundled llama.cpp engine builds with Ninja and the compiler that Visual Studio's command prompt puts on `PATH`, so start Git Bash from the "x64 Native Tools Command Prompt for VS 2019". What has to be installed:

- Visual Studio 2019 Build Tools (MSVC v142 x64 + Windows 10 SDK)
- Ninja
- CMake
- CUDA Toolkit — only for `JAN_ENGINE_VARIANT=cuda12`/`cuda13` builds

Engine variants are picked with `JAN_ENGINE_VARIANT` (tokens: `cpu`, `vulkan`, `metal`, `cuda12`, `cuda13`, `hip`/`rocm`, joined by `-`), e.g.:

```bash
make dev JAN_ENGINE_VARIANT=cuda13
```

**"nvcc fatal : Could not open output file ...fattn-...cu.obj.d"** during `tauri-plugin-llamacpp(build)` means the build path crossed Windows' 260-character `MAX_PATH` limit — nvcc does not honor the long-path opt-in. The build script now detects this and automatically relocates the llama.cpp build tree to a short directory under `%LOCALAPPDATA%\jan-engine`. If you hit path-length errors anyway, set `JAN_ENGINE_BUILD_DIR` to a short path (e.g. `C:\jb`) or move the checkout closer to the drive root.

## System Requirements

**Minimum specs for a decent experience:**

- **macOS**: 13.6+ (8GB RAM for 3B models, 16GB for 7B, 32GB for 13B)
- **Windows**: 10+ with GPU support for NVIDIA/AMD/Intel Arc
- **Linux**: Most distributions work, GPU acceleration available

For detailed compatibility, check our [installation guides](https://jan.ai/docs/desktop/mac).

## Troubleshooting

If things go sideways:

1. Check our [troubleshooting docs](https://jan.ai/docs/desktop/troubleshooting)
2. Copy your error logs and system specs
3. Ask for help in our [Discord](https://discord.gg/FTk2MvZwJH) `#🆘|jan-help` channel


## Contributing

Contributions welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the full spiel.

> **Note:** Please [sign your commits](CONTRIBUTING.md#signed-commits) so we can verify your contributions.

## Links

- [Documentation](https://jan.ai/docs) - The manual you should read
- [API Reference](https://jan.ai/api-reference) - For the technically inclined
- [Changelog](https://jan.ai/changelog) - What we broke and fixed
- [Discord](https://discord.gg/FTk2MvZwJH) - Where the community lives

## Contact

- **Bugs**: [GitHub Issues](https://github.com/janhq/jan/issues)
- **Business**: hello@jan.ai
- **Jobs**: hr@jan.ai
- **General Discussion**: [Discord](https://discord.gg/FTk2MvZwJH)

## License

Apache 2.0 - Because sharing is caring.

## Acknowledgements

Built on the shoulders of giants:

- [Llama.cpp](https://github.com/ggerganov/llama.cpp)
- [Tauri](https://tauri.app/)
- [Scalar](https://github.com/scalar/scalar)
