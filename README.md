# Codex Monitor

**在 Windows 上使用 Codex 时，抬眼就能看到剩余额度、上下文占用和生成速度。**

[English](README.en.md) · [从源码运行](#从源码运行) · [参考项目](#参考项目)

![Codex Monitor 监控栏，示例数据](docs/sample-bar.png)

Codex Monitor 是一个独立的 Windows 桌面工具。它将监控栏贴在 Codex 窗口右上角，由 Windows 窗口事件驱动，拖动或缩放时跟随窗口。切换到其他页面或应用时，只要 Codex 标题栏仍可见，监控栏就会留在原位。点击监控栏，可以查看额度重置时间、缓存命中率、首字延迟，以及本次对话、今天、本周和本月的 API 等价费用。

<img src="docs/sample-panel.png" alt="展开后的额度、会话用量与费用面板，使用模拟数据" width="424">

以上图片均为模拟数据。项目独立开发，与 OpenAI 无隶属关系。

## 从源码运行

适用于 Windows x64。需要 .NET Framework 4.8 和 PowerShell。费用统计还需要 Node.js 与 npm，开发时使用 Node.js 24。界面为中文。

下载并解压仓库，或使用 Git 克隆。在项目根目录打开 PowerShell，依次运行以下命令。

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
.\build.ps1
.\CodexMonitor.exe
```

首次安装依赖需要联网。构建脚本使用系统自带的 C# 编译器。若只看监控栏，可跳过 npm 安装，费用统计将不可用。请将生成的程序与 `metrics.cjs`、`node_modules` 保留在同一目录。

- 首次使用时将 Codex 切到前台。并排工作时，监控栏跟随 Codex 的窗口层级。想让它显示在其他应用上方，可在右键菜单勾选「切换应用时保持置顶」，本次运行有效。最小化 Codex 时监控栏会收起，恢复窗口时重新显示。
- 窗口变窄时自动精简指标，宽度小于 425 个设备独立像素时收起。没有匹配对话的页面保留全局额度，当前对话读数显示为横线。
- 单击监控栏展开面板，按 Esc 收起。遇到同名会话，点击分支编号切换，悬停可查看创建时间。
- 右键监控栏或托盘图标可调整位置、暂停显示、退出或选择登录时启动。自启默认关闭。卸载前取消勾选自启并退出，再移除项目目录。

## 随 Codex 启动（可选）

Windows 打包版用户可以在编译完成、至少打开过一次 Codex 后，运行 `.\codex-start.ps1 Enable`。请保持托盘中的「登录 Windows 时启动」关闭，避免在登录系统时提前启动监控。

脚本为当前账户注册一个普通权限的 Windows 计划任务。它匹配 TWinUI 日志中的 1621 事件，仅在系统报告该用户成功激活 Codex 应用时运行 `CodexMonitor.exe --follow-codex`。不会检查账号登录状态。已运行时不会重复打开。正常退出桌面进程后，随应用启动的监控也会退出。若只是最小化或隐藏到托盘，程序仍在运行。

运行 `.\codex-start.ps1 Status` 查看状态。移动项目或卸载前，在原目录运行 `.\codex-start.ps1 Disable` 移除任务。如果系统没有匹配的激活记录或限制注册计划任务，请手动启动监控。

## 如何读数

| 指标 | 计算与含义 |
| --- | --- |
| 5h、周 | 本机最新有效快照中的剩余比例。仅有周额度时 5h 显示 —。只有该窗口明确标记不限量时才显示 ∞。 |
| 上下文 | 最近一次用量除以模型上下文上限的估计值。 |
| t/s | 本轮累计输出除以已记录的耗时，包含工具调用与等待。新数据到达前可能显示上一轮均速。 |
| 缓存命中率 | 会话累计缓存输入量除以累计输入总量。输入已含缓存，输入为零时显示 —。 |
| API 标准价估算 | 按本地时区统计，周一为一周起点。订阅额度的重置时间独立计算。美元数值只是按 API 价格折算的参考值，不能用来核对实际扣款。 |

展开详情时按需运行 ccusage，使用离线标准价格并缓存两分钟。对缺少定价的 GPT-6.2 Astra 和 GPT-6.3 Astra，按[公开价格](https://openai.com/index/introducing-gpt-6-3-astra/)补算，每百万非缓存输入、缓存输入和输出分别为 8、0.40 和 40 美元。其他缺价项目用 ≥ 提示。历史日志缺失、分支回放、近似定价和价格变化都可能影响结果。

## 数据与兼容性

WPF 独立窗口通过 Windows UI Automation 匹配所跟随窗口的对话标题。程序从 `CODEX_HOME` 或用户目录下的 `.codex` 读取 `session_index.jsonl` 和活动会话日志。监控栏增量解析未压缩的 JSONL，历史费用由 ccusage 计算。无需输入 API 密钥、导入 Cookie、开启调试端口或修改 Codex 安装文件。

读数来自本地日志。跨设备使用、切换账户或升级套餐后请等新快照写入。客户端窗口结构和日志格式变化可能需要适配。提交问题时请勿上传原始日志、认证文件或未经脱敏的界面截图。

## 测试

下列测试使用模拟记录，可在没有真实 Codex 会话的情况下运行。

```powershell
node --test metrics.test.cjs
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /r:System.Web.Extensions.dll ReaderCheck.cs LocalReader.cs
node compat-check.cjs
```

可选的 `node compare.cjs` 需要真实的 `CODEX_THREAD_ID` 和本地日志。比较失败时可能打印会话标识，请勿直接公开输出。

## 参考项目

| 项目 | 用途 |
| --- | --- |
| [ccusage](https://github.com/ccusage/ccusage) | 运行时依赖。使用 Codex 的 daily 和 session 命令统计历史用量与费用。 |
| [Lucide](https://github.com/lucide-icons/lucide) | 使用 Activity 图标的矢量路径，保留[原许可](Lucide-LICENSE.txt)。 |
| [CodexBar](https://github.com/steipete/CodexBar) | 参考常驻额度指示器和点击展开的交互方式。 |
| [Tremor](https://github.com/tremorlabs/tremor) | 参考仪表盘的指标分组与进度可视化，界面由 WPF 绘制。 |
| [原子软糖At 的开源案例](https://gitee.com/greyd097/yzrt) | 参考顶部组件的留白与交互设计。[视频案例清单](https://docs.qq.com/sheet/DRnZhbUtJUUZDSVVY?tab=BB08J2) |

会话速度和上下文指标的选择也受到 Antigravity 的 Usage & Speed Monitor 启发。项目没有打包该插件。

## 许可

本项目原创代码采用 [MIT License](LICENSE)。第三方组件遵循各自的许可证。
