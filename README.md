# OpenScale

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](./LICENSE)
[![CI / CD](https://github.com/Aletsis/OpenScale/actions/workflows/ci.yml/badge.svg)](https://github.com/Aletsis/OpenScale/actions/workflows/ci.yml)

Open-source (**Apache-2.0**) cross-platform suite for managing, integrating, and diagnosing **Avery Berkel** retail scales (**XS / M-Series** and **XTi / XTRA**). Architected as a modular Rust core + Tauri v2 desktop application designed to scale from local single-store management to multi-store deployments (Cloud + Local Agent) and future scale brands.

---

## Table of Contents

- [Key Features](#key-features)
- [Supported Hardware & Network Ports](#supported-hardware--network-ports)
- [Installation (Pre-built Binaries)](#installation-pre-built-binaries)
- [Prerequisites (Building from Source)](#prerequisites-building-from-source)
- [Implementation & Development Guide](#implementation--development-guide)
- [Testing & Quality Checks](#testing--quality-checks)
- [Architecture & Monorepo Layout](#architecture--monorepo-layout)
- [Configuration, Data & Logs](#configuration-data--logs)
- [Documentation](#documentation)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

---

## Key Features

- **Scale Discovery & Health Monitoring**: Automatic LAN discovery via UDP broadcast, persistent TCP actor pool (one actor per scale), serial-number identity tracking, and automatic IP change / conflict detection.
- **Local Master Catalog & Delta Sync**: Embedded SQLite (WAL) database for instant UI responsiveness, selective import with preview from physical scales, delta synchronization to multiple scales, and batch price changes.
- **Master Tables & Branch Management**: Manage PLUs, Departments, Tares, Tax Rates, Stored Texts, multi-branch PLU assignments, and per-branch XS Operators (`1–99`).
- **Visual Label Designer & Barcode Editor**: WYSIWYG label preview with field-byte preservation, MxBusiness-style `#748` scale banks visual editor, and a visual barcode format builder with live SVG preview and multi-scale deployment.
- **Service Console & Diagnostics (`XsServicePort`)**: Live weight readings, zero/balance actions, remote LCD display & keypad control, `#748` scale settings, machine parameters, diagnostic log retrieval, and an in-app log viewer.
- **Sales Reports**: Capture and review sales snapshots per scale.
- **Internationalization (i18n)**: Full English (`en`) and Spanish (`es`) UI support powered by `i18next`.

---

## Supported Hardware & Network Ports

| Scale Family | Data Port (TCP) | Service Port (TCP) | Discovery Port (UDP) | Protocol Spec |
|---|---|---|---|---|
| **Avery Berkel XS / M-Series** | `3001` | `28822` (`XsServicePort`) | `23452` | [XS / M-Series Protocol](./docs/protocolo-xs-mseries.md) |
| **Avery Berkel XTi / XTRA** | `3002` | — | `23453` | [XTi / XTRA Protocol](./docs/protocolo-xti-xtra.md) |

> **Network Note:** Ensure your workstation and scales are reachable on the local network (LAN) and that local firewall rules allow outbound TCP connections on the ports above as well as UDP broadcast traffic for automatic scale discovery. Scales can also be registered manually by IP address.

---

## Installation (Pre-built Binaries)

Download the latest installer for your operating system from the [GitHub Releases](https://github.com/Aletsis/OpenScale/releases) page:

| Platform | Architecture | Available Formats |
|---|---|---|
| **Windows** | x64 | `.exe` (NSIS installer), `.msi` |
| **Linux** | x64 | `.deb`, `.rpm`, `.AppImage` |
| **macOS** | Universal (Apple Silicon & Intel) | `.dmg` |

On Linux, if using the `.AppImage` package, make it executable first:

```bash
chmod +x OpenScale_*.AppImage
./OpenScale_*.AppImage
```

---

## Prerequisites (Building from Source)

To build, run, or contribute to OpenScale from source, install the following tools:

### Core Toolchains

- **Rust** (stable toolchain, **1.85+** required for Rust Edition 2024) installed via [rustup](https://rustup.rs/), with `rustfmt` and `clippy`:
  ```bash
  rustup update stable
  rustup component add rustfmt clippy
  ```
- **Node.js** `>= 22.0.0` LTS
- **pnpm** `>= 9.0.0` (the workspace specifies `pnpm@12.21.0`; enable via Corepack with `corepack enable`)

### Platform-Specific Tauri v2 Dependencies

Because the desktop application is built with **Tauri v2**, native system libraries are required:

- **Linux (Debian / Ubuntu):**
  ```bash
  sudo apt-get update
  sudo apt-get install -y \
    build-essential \
    curl \
    wget \
    file \
    libwebkit2gtk-4.1-dev \
    libappindicator3-dev \
    librsvg2-dev \
    patchelf \
    libxdo-dev \
    libssl-dev \
    libgtk-3-dev \
    libfuse2
  ```
- **Windows:**
  - [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (select the *"Desktop development with C++"* workload)
  - Microsoft Edge WebView2 (pre-installed on Windows 10/11)
- **macOS:**
  - Xcode Command Line Tools:
    ```bash
    xcode-select --install
    ```

---

## Implementation & Development Guide

### 1. Clone the Repository

```bash
git clone https://github.com/Aletsis/OpenScale.git
cd OpenScale
```

### 2. Install Workspace Dependencies & Build Shared Packages

```bash
pnpm install
pnpm build
```

This installs all TypeScript workspace packages and compiles `@openscale/i18n`, `@openscale/client`, `@openscale/ui`, and the desktop frontend bundle.

### 3. Run the Desktop Application in Development Mode

Launch the Tauri v2 desktop app with hot-reloading Vite frontend (`http://localhost:1420`) and automatic Rust recompilation:

```bash
pnpm --filter @openscale/desktop tauri dev
```

*(Optional)* To run only the frontend dev server without the Tauri native shell:

```bash
pnpm --filter @openscale/desktop dev
```

### 4. Build Production Desktop Installers

Build the workspace packages and generate native installers for your current OS:

```bash
pnpm build
pnpm --filter @openscale/desktop tauri build
```

Platform notes:
- **Linux AppImage** (inside containers or headless environments): prefix with `APPIMAGE_EXTRACT_AND_RUN=1`.
- **macOS Universal Binary** (Apple Silicon + Intel):
  ```bash
  rustup target add aarch64-apple-darwin x86_64-apple-darwin
  pnpm --filter @openscale/desktop tauri build --target universal-apple-darwin
  ```

Built bundles are output to `apps/desktop/src-tauri/target/release/bundle/`.

---

## Testing & Quality Checks

### Rust Workspace

```bash
# Formatting check
cargo fmt --all -- --check

# Linting (warnings treated as errors)
cargo clippy --workspace --all-targets -- -D warnings

# Unit & protocol tests (100% deterministic, no physical hardware required)
cargo test --workspace

# Code coverage (requires cargo-llvm-cov; CI enforces >= 80% line coverage)
cargo llvm-cov --workspace --lcov --output-path lcov.info
```

### TypeScript & Frontend

```bash
# Lint & format check (Biome)
pnpm lint
pnpm lint:fix

# TypeScript type-checking
pnpm typecheck

# Unit tests & coverage (Vitest; CI enforces >= 80% coverage)
pnpm test
pnpm test:coverage

# Mutation testing (Stryker)
pnpm test:mutation
```

### End-to-End Tests (Playwright)

```bash
# Install Chromium browser binaries once
pnpm exec playwright install --with-deps chromium

# Run E2E test suite
pnpm test:e2e
```

### Opt-in Physical Scale Integration Tests

Unit tests never require physical hardware. To run non-destructive integration tests against real Avery Berkel scales on your LAN, set the following environment variables before running `cargo test`:

| Variable | Description |
|---|---|
| `OPENSCALE_TEST_XS_IP` | IP address of an Avery Berkel XS / M-Series scale |
| `OPENSCALE_TEST_XTI_IP` | IP address of an Avery Berkel XTi / XTRA scale |
| `OPENSCALE_TEST_PLU` | Reserved test PLU number for read/write/restore verification |

---

## Architecture & Monorepo Layout

OpenScale decouples all business logic, protocol drivers, and persistence into pure Rust crates (`crates/`), allowing the same core to run embedded inside the Tauri desktop app today and behind an HTTP/WebSocket daemon (`openscaled`) in future phases.

```text
OpenScale/
├── apps/
│   └── desktop/                   # Tauri v2 + React desktop application (@openscale/desktop)
│       ├── src/                   # React UI views (PLUs, Labels, Barcodes, Operators, Service Console)
│       └── src-tauri/             # Tauri v2 Rust host, IPC commands, logging & native bundler
├── crates/
│   ├── openscale-domain/          # Pure domain models, PluKey, MoneyCents, RBAC & errors
│   ├── openscale-driver/          # ScaleDriver trait, DriverCapabilities & connection events
│   ├── openscale-driver-xs/       # Avery Berkel XS / M-Series driver (TCP 3001, 28822, UDP 23452)
│   ├── openscale-driver-xti/      # Avery Berkel XTi / XTRA driver (TCP 3002, UDP 23453)
│   ├── openscale-storage/         # SQLx SQLite (WAL) migrations & PostgreSQL-ready repositories
│   └── openscale-app/             # Application services (ScaleManager, SyncEngine, Discovery, Catalog)
├── packages/
│   ├── i18n/                      # English (en) & Spanish (es) translations (i18next)
│   ├── client/                    # TypeScript domain types, label/barcode renderers & OpenScaleTransport
│   └── ui/                        # Shared React + Tailwind CSS v4 + TanStack UI kit
├── e2e/                           # Playwright E2E test harness and specs
├── docs/                          # Master architecture plan and validated protocol specifications
├── Cargo.toml                     # Root Cargo workspace (Rust Edition 2024)
├── package.json                   # Root pnpm workspace scripts & tooling
└── CONTRIBUTING.md                # Contribution guidelines and hardware testing policy
```

---

## Configuration, Data & Logs

When running the desktop application (`org.openscale.desktop`), OpenScale automatically initializes its local SQLite database and structured log files inside your OS application data directory:

- **SQLite Database**: `<app_local_data_dir>/openscale.db` (WAL mode, migrations run automatically on startup)
- **Log Directory**: `<app_local_data_dir>/logs/` (can be overridden by setting the `OPENSCALE_LOG_DIR` environment variable)

Typical `<app_local_data_dir>` locations:
- **Linux**: `~/.local/share/org.openscale.desktop/`
- **Windows**: `%LOCALAPPDATA%\org.openscale.desktop\`
- **macOS**: `~/Library/Application Support/org.openscale.desktop/`

Logs can also be inspected directly inside the application via the built-in log viewer.

---

## Documentation

- [Implementation Plan & Architecture](./docs/plan-implementacion.md)
- [XS / M-Series Protocol Specification](./docs/protocolo-xs-mseries.md) (TCP `3001`, `XsServicePort` TCP `28822`, UDP `23452`)
- [XTi / XTRA Protocol Specification](./docs/protocolo-xti-xtra.md) (TCP `3002`, UDP `23453`)
- [Contributing Guide](./CONTRIBUTING.md)

---

## Roadmap

OpenScale follows a phased implementation plan (detailed in [docs/plan-implementacion.md](./docs/plan-implementacion.md)):

1. **Phase 1 — Standalone Desktop App (Current)**: Embedded Rust core + Tauri v2 desktop app with full XS/XTi management, visual editors, delta sync, and service console.
2. **Phase 2 — `openscaled` Daemon & API**: Standalone Axum REST + WebSocket + OpenAPI 3.1 service for remote desktop connections and multi-store local agent deployments.
3. **Phase 3 — Mobile App**: Flutter (Android & iOS) companion app for store-floor operations.
4. **Phase 4 — Web SPA**: Browser-based management console reusing `@openscale/ui` over HTTP/WebSocket.
5. **Phase 5 — Language SDKs**: OpenAPI-generated clients for PHP, C#/.NET, JS/TS, and Python.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) for the development workflow, coding standards, and non-destructive physical hardware testing guidelines.

---

## License

Licensed under the [Apache License, Version 2.0](./LICENSE).
