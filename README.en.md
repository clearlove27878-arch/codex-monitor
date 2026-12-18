# Codex Monitor

[中文说明](README.md)

A Windows x64 overlay for the Codex desktop app. See your remaining 5-hour and weekly quotas, estimated context usage and average output speed without leaving the conversation. The interface is in Chinese.

![Title bar with sample data](docs/sample-bar.png)

The overlay follows Windows location events during moves and resizes. After you activate Codex, its bar stays visible beside other apps and follows Codex's stacking order. Enable **切换应用时保持置顶** in the right-click menu to keep it above other apps for this run. Minimizing Codex hides the bar. Pages without a matching conversation still show account quotas.

Click the bar for reset times, token counts, cache hit rate, time to first token and estimated API costs. Right-click the bar or tray icon to move, pause, quit or opt into starting at sign-in.

<img src="docs/sample-panel.png" alt="Expanded panel with synthetic data" width="424">

## Build and run

Use Windows x64 with .NET Framework 4.8 and PowerShell. Cost reports require Node.js and npm. Tested with Node.js 24. Run from the repository root.

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
.\build.ps1
.\CodexMonitor.exe
```

Keep the executable alongside `metrics.cjs` and `node_modules`. To run only the overlay, skip the npm step. The first dependency install needs network access. Bring Codex to the foreground and allow room for the overlay. If several conversations have the same title, use the branch selector to match the intended session.

## Start with Codex (optional)

After building the monitor and opening the packaged Windows app once, run `.\codex-start.ps1 Enable`. Leave Windows sign-in startup unchecked. The script registers a per-user, non-elevated scheduled task for successful Codex activations (TWinUI event 1621). It starts `CodexMonitor.exe --follow-codex` without inspecting account sign-in. This instance exits after the desktop process ends. Closing to the tray may leave the app running.

Use `.\codex-start.ps1 Status` to check registration. Run `.\codex-start.ps1 Disable` before moving or removing the installation. If activation events or task registration are unavailable, launch the monitor manually.

## Data and limits

The WPF overlay matches the active document title via Windows UI Automation. It reads the session index and local JSONL records under `CODEX_HOME` or `~/.codex`. It requires no API key, browser cookies, debugging port or changes to Codex. Never publish raw logs, credentials or screenshots containing private data.

Quota snapshots can lag behind account changes or usage on other devices. A missing 5-hour window shows —. Only an explicit unlimited window shows ∞. Output speed includes tool calls and waiting. Cache hit rate is cached input divided by total input. Costs are offline standard-price estimates in USD, not subscription charges. Reports use local time and Monday-based weeks. Missing prices, forks and incomplete logs can affect totals. Changes to the Codex UI or log format may require updates.

## Credits and license

[ccusage](https://github.com/ccusage/ccusage) provides cost reports. The Activity icon comes from [Lucide](https://github.com/lucide-icons/lucide) under its [original license](Lucide-LICENSE.txt). Design references include [CodexBar](https://github.com/steipete/CodexBar), [Tremor](https://github.com/tremorlabs/tremor), [原子软糖At](https://gitee.com/greyd097/yzrt) and Antigravity's Usage & Speed Monitor. See the [Chinese README](README.md) for pricing details and tests.

Independent community project, unaffiliated with OpenAI. Original code is released under the [MIT License](LICENSE).
