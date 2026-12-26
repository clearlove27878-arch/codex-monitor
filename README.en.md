# Codex Monitor

[中文说明](README.md)

A Windows x64 overlay for the Codex desktop app. See your remaining 5-hour and weekly quotas, estimated context usage and average output speed without leaving the conversation. The interface is in Chinese.

![Monitor button at rest with sample data](docs/sample-bar.png)

The button has a flat surface, a shadow on hover and a slight downward movement when pressed. Click to expand the panel or right-click to open the menu.

The overlay follows Windows location events during moves and resizes. After you activate Codex, its bar stays visible beside other apps and follows Codex's stacking order. Enable **切换应用时保持置顶** in the right-click menu to keep it above other apps for this run. Minimizing Codex hides the bar. Pages without a matching conversation still show account quotas.

Click the bar for reset times, token counts, cache hit rate, time to first token and estimated API costs. Click the model name beside the cost heading to cycle through the active model, 6.3 Astra and 6.2 Sol. Only the projections and release comparison change. Right-click the bar to move, pause, quit or opt into starting at sign-in. The tray icon is hidden by default. Select 显示托盘图标 or launch with `--tray` to enable it for this session. Pausing temporarily restores the icon so you can select 恢复标题栏 to resume.

<img src="docs/sample-panel.png" alt="Expanded panel with synthetic data" width="588">

The panel measures 540 × 608 device-independent pixels, with extra space for the shadow. It scrolls on short screens. If the adjacent `Trio\Trio.exe` is installed, select **Trio** to the left of the usage bar. Both panels open and close independently and appear side by side when space permits. For narrow windows, open the board from the usage bar context menu.

## Build and run

Use Windows x64 with .NET Framework 4.8 and PowerShell. The estimator requires Node.js 24. Run from the repository root.

```powershell
.\build.ps1
.\CodexMonitor.exe
```

Keep the executable alongside `forecast.cjs`, `model-rates.cjs`, `quota.cjs` and `usage-cache.cjs`. Bring Codex to the foreground and allow room for the overlay. If several conversations have the same title, select the abbreviated title to cycle through numbered conversations. Hover to see the full title and creation time.

## Start with Codex (optional)

After building the monitor and opening the packaged Windows app once, run `.\codex-start.ps1 Enable`. Leave Windows sign-in startup unchecked. The script registers a per-user, non-elevated scheduled task for successful Codex activations (TWinUI event 1621). It starts `CodexMonitor.exe --follow-codex` without inspecting account sign-in. This instance exits after the desktop process ends. Closing to the tray may leave the app running.

Use `.\codex-start.ps1 Status` to check registration. Run `.\codex-start.ps1 Disable` before moving or removing the installation. If activation events or task registration are unavailable, launch the monitor manually.

## Data and limits

The WPF overlay matches the active document title via Windows UI Automation. It reads the session index and local JSONL records under `CODEX_HOME` or `~/.codex`. It requires no API key, browser cookies, debugging port or changes to Codex. Never publish raw logs, credentials or screenshots containing private data.

Quota snapshots can lag behind account changes. Refresh uses the installed, signed-in Codex CLI to call `account/rateLimits/read` unless `CODEX_MONITOR_OFFLINE=1`. If unavailable, the panel relies on local logs. On Pro with a valid weekly-only allowance, the purple ∞ indicates no separate 5-hour cap. Weekly limits still apply. Explicit 5-hour values take priority. Output speed includes tool calls and waiting. Cache hit rate is cached input divided by total input. The panel shows the current conversation and local day at estimated text API rates, deduplicated by response ID. Full weekly value equals 100 times the estimated USD divided by observed weekly percentage points spent. Monthly value uses 52/12 weeks. Projections use standard short-context rates and count input plus output once. The estimate uses 24 hours, then 48 hours when both days have coverage, with qualifying intervals from the last 14 days as a fallback. Pro 100 may temporarily project 10 times a personal Plus reference based on the historical allowance and its October doubling. This is an approximation. The local `.plus-anchor` file stores only the most recent pre-upgrade Plus timestamp. When necessary, the launch comparison labels a scaled Plus baseline. The comparison uses three full days after each release against a disjoint 48- or 24-hour sample. When those windows are sparse, the comparison shows the actual dates of eligible post-baseline intervals from the past 14 days. Each interval requires at least 10 percentage points on the same plan and model. For dense samples, partial percentage bins at the edges are excluded. The local `.usage-cache` stores metering data and hashed identifiers for incremental reads. Caches of 4 KiB or more use gzip compression. The next recalculation converts older caches. Do not share the cache. Shared usage and missing records affect the estimate. This does not measure actual subscription charges.

Built-in dates use Beijing time. Unknown GPT models trigger a fixed public [models.dev catalog](https://models.dev/api.json) lookup for prices and release dates without sending conversation data or the model name. Set `CODEX_MONITOR_OFFLINE=1` to disable downloads. Changes to the Codex UI or log format may require updates.

## Credits and license

[ccusage](https://github.com/ccusage/ccusage) provides optional historical reports via `node metrics.cjs --cost` after `npm.cmd ci --ignore-scripts --no-audit --no-fund`. The Activity icon comes from [Lucide](https://github.com/lucide-icons/lucide) under its [original license](Lucide-LICENSE.txt). Design references include [CodexBar](https://github.com/steipete/CodexBar), [Tremor](https://github.com/tremorlabs/tremor), [原子软糖At](https://gitee.com/greyd097/yzrt) and Antigravity's Usage & Speed Monitor. See the [Chinese README](README.md) for pricing details and tests.

Independent community project, unaffiliated with OpenAI. Original code is released under the [MIT License](LICENSE).

For personal plans on GPT-6.3 Astra, GPT-6.2 Astra and GPT-6.2 Sol, [Fast](https://learn.chatgpt.com/docs/pricing#speed-multipliers) requests use twice the [API rate](https://developers.openai.com/api/docs/pricing) for the same context. The monitor uses per-request or last applied thread settings. Unknown speeds use standard rates. Raw token counts and reported balances stay unchanged. The Fast percentage estimates the fraction of a full weekly allowance used by identified local Fast responses on the selected model. Hover for details.
