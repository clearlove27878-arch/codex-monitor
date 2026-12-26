# Codex Monitor

**在 Windows 上使用 Codex 时，抬眼就能看到剩余额度、上下文占用和生成速度。**

[English](README.en.md) · [从源码运行](#从源码运行) · [参考项目](#参考项目)

![监控按钮的常态，使用模拟数据](docs/sample-bar.png)

按钮常态采用纯色底，悬停时浮现阴影，按住时轻微下沉，松开后回弹。点击展开面板，右键打开菜单。

Codex Monitor 是一个独立的 Windows 桌面工具。它将监控栏贴在 Codex 窗口右上角，由 Windows 窗口事件驱动，拖动或缩放时跟随窗口。切换到其他页面或应用时，只要 Codex 标题栏仍可见，监控栏就会留在原位。点击监控栏，可以查看额度重置时间、缓存命中率、首字延迟、本对话和今天的 API 等价值、用满额度时的每周与月均估值，以及模型发布初期和近期的对比。

<img src="docs/sample-panel.png" alt="展开后的额度、会话用量与费用面板，使用模拟数据" width="588">

面板主体为 540 × 608 个逻辑像素，外阴影单独留出空间。短屏可以滚动查看。若相邻目录中已安装 `Trio\Trio.exe`，点击监控条左侧的「Trio」可独立打开或收起协作看板。两块面板可以同时显示，空间足够时并排放置。窗口过窄时可通过监控条右键菜单打开 Trio。

以上为模拟数据示例。Plus 分别显示 5 小时和每周剩余额度，只有周额度的 Pro 套餐以渐变 ∞ 标记 5 小时窗口。项目独立开发，与 OpenAI 无隶属关系。

## 从源码运行

适用于 Windows x64。需要 .NET Framework 4.8 和 PowerShell。估价需要 Node.js 24，支持普通和 Zstandard 压缩日志。界面为中文。

下载并解压仓库，或使用 Git 克隆。在项目根目录打开 PowerShell，依次运行以下命令。

```powershell
.\build.ps1
.\CodexMonitor.exe
```

构建脚本使用系统自带的 C# 编译器。请将程序与 `forecast.cjs`、`model-rates.cjs`、`quota.cjs`、`usage-cache.cjs` 放在同一目录。可选的历史查询工具 `node metrics.cjs --cost` 需要先运行 `npm.cmd ci --ignore-scripts --no-audit --no-fund` 安装 ccusage。

- 首次使用时将 Codex 切到前台。并排工作时，监控栏跟随 Codex 的窗口层级。想让它显示在其他应用上方，可在右键菜单勾选「切换应用时保持置顶」，本次运行有效。最小化 Codex 时监控栏会收起，恢复窗口时重新显示。
- 窗口变窄时自动精简指标，宽度小于 425 个设备独立像素时收起。没有匹配对话的页面保留全局额度，当前对话读数显示为横线。
- 单击监控栏展开面板，按 Esc 收起。遇到同名会话，点击右侧的对话简称切换。序号区分同名会话，悬停可查看完整标题和创建时间。
- 点击「API 等价估算」右侧的模型名 ⇄，切换周月估值、可用 Token、本周 Fast 和基期对比。本对话和今天的估值保留所有模型的实际用量。重新展开时跟随当前对话模型。
- 升级套餐后可点击「刷新」。监控通过已登录的本机 Codex CLI 调用 [account/rateLimits/read](https://developers.openai.com/codex/app-server/)，仅查询账户额度，不发起模型请求。CLI 不可用或离线时显示「仅本地」并继续跟随日志。环境变量 `CODEX_MONITOR_OFFLINE=1` 同时关闭在线刷新和目录查询。
- 右键监控条可调整位置、暂停、退出或选择登录时启动。默认隐藏托盘图标。勾选「显示托盘图标」或启动时加 `--tray` 可在本次运行显示。暂停标题栏时临时显示图标，右键选「恢复标题栏」。自启默认关闭。卸载前取消勾选自启并退出，再移除项目目录。

## 随 Codex 启动（可选）

Windows 打包版用户可以在编译完成、至少打开过一次 Codex 后，运行 `.\codex-start.ps1 Enable`。请保持右键菜单中的「登录 Windows 时启动」关闭，避免在登录系统时提前启动监控。

脚本为当前账户注册一个普通权限的 Windows 计划任务。它匹配 TWinUI 日志中的 1621 事件，仅在系统报告该用户成功激活 Codex 应用时运行 `CodexMonitor.exe --follow-codex`。不会检查账号登录状态。已运行时不会重复打开。正常退出桌面进程后，随应用启动的监控也会退出。若只是最小化或隐藏到托盘，程序仍在运行。

运行 `.\codex-start.ps1 Status` 查看状态。移动项目或卸载前，在原目录运行 `.\codex-start.ps1 Disable` 移除任务。如果系统没有匹配的激活记录或限制注册计划任务，请手动启动监控。

## 如何读数

| 指标 | 计算与含义 |
| --- | --- |
| 5h、周 | 本机最新有效快照中的剩余比例。Pro 100、200、500 仅有有效周额度时，5h 显示渐变 ∞，表示无独立的 5 小时上限，仍受周额度限制。若有独立 5 小时窗口则优先用实值。其他缺失值显示 —。 |
| 上下文 | 最近一次用量除以模型上下文上限的估计值。 |
| t/s | 本轮累计输出除以已记录的耗时，包含工具调用与等待。新数据到达前可能显示上一轮均速。 |
| 缓存命中率 | 会话累计缓存输入量除以累计输入总量。输入已含缓存，输入为零时显示 —。 |
| 本对话、今天 | 分别汇总当前对话和本地零点至今的所有对话。按响应 ID 去重，每次请求独立定价。缺价时仅显示已知部分的下限，缺少可用记录时显示 —。 |
| 预计每周、预计月均 | 按同套餐、同模型的短上下文标准价等值除以消耗的周额度百分点，再乘 100 推算用满一周的等价值。月均按未取整周估值乘 52/12。先使用近 24 小时的有效样本，近 48 小时的前后两天都有有效覆盖时优先用 48 小时。近期不足时使用近 14 天内的同套餐有效区间。 |
| 可用 Token | 以同组样本的输入加输出推算用满周额度及平均每月可用的总量。输入已含缓存，输出已含推理，不重复相加。 |
| 周额度变化 | 基期为模型发布后的三个完整自然日。优先比较近 48 或 24 小时。样本不足时，改用近 14 天内基期结束后的有效区间，显示实际日期。悬停查看每 1% 的等价金额和样本范围。缺少独立样本时不显示变化率。 |
| 本周 Fast | 按所选模型在当前额度周期内已识别的 Fast 短上下文等值，除以同模型整周估值。悬停查看响应数、实际 Token 和 API 等价费用。没有周估值时显示金额。 |

按会话日志中已应用的速度档位识别 [Fast](https://learn.chatgpt.com/docs/config-file/config-reference)。请求自身的档位优先，缺少可靠标记时按标准价估算，不追溯套用当前配置。对个人套餐的 6.3 Astra、6.2 Astra 和 6.2 Sol，Fast 按同上下文 [API 单价](https://developers.openai.com/api/docs/pricing)的 2 倍折算。[套餐额度](https://learn.chatgpt.com/docs/pricing#speed-multipliers)已反映速度消耗，实际 Token 及账户余额不再乘倍数。其他模型、Ultrafast 和特殊工作区优惠未单独折算。

Pro 100（`prolite`）在缺少自身样本时，按个人 Plus 参考值的约 10 倍暂估。倍率依据[官方历史标准与 10 月 29 日的用量调整](https://help.openai.com/en/articles/6825453-chatgpt-release-notes)推算，无法保证固定兑换比例。`.plus-anchor` 只记录升级前最后一次 Plus 快照的时间，用于重新读取此前 14 天内的样本。无有效参考时显示 —。切到 Pro 实测后，若发布初期只有 Plus 数据，对比栏标明「发布初 ×10」。

按额度重置和模型切换分段，只计算首末快照之间的请求，每个有效区间至少观察到 10 个百分点的变化。快照密集时优先按百分点跳变边界对齐，剔除首尾不完整的用量，稀疏记录保留原区间。同一对快照内混用模型、切换套餐、缺少定价或样本不足时排除不可比区间。若近期用量不足，面板标明历史估算区间，无有效数据时显示 —。比较窗口与基准不重叠。由于[共享额度](https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits)、其他设备、整数百分比和本地记录缺失，估值会波动，无法据此确定官方限额或实际账单。

采用文本 API 标准价格，每百万非缓存输入、缓存输入和输出分别为 [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) 及 6.2 Astra 的 8、0.40、40 美元和 [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) 的 2、0.10、10 美元。「本对话」和「今天」按请求长度分档，单次输入超过 272000 时整次请求的输入与缓存单价翻倍，输出单价乘 1.5。周月估值和发布对比统一按标准短上下文单价折算，避免长请求占比变化影响额度比较。展开时按需计算，面板打开时有新用量最快每 20 秒重估，其他情况两分钟后重估。点刷新可立即重算。

## 数据与兼容性

WPF 独立窗口通过 Windows UI Automation 匹配所跟随窗口的对话标题。程序从 `CODEX_HOME` 或用户目录下的 `.codex` 读取 `session_index.jsonl` 和活动会话日志。监控栏增量解析未压缩的 JSONL，展开时由 Node.js 流式读取用量和额度快照。无需输入 API 密钥、导入 Cookie、开启调试端口或修改 Codex 安装文件。

内置模型按北京时间的发布日计算，6.3 Astra 的基准为 2026 年 12 月 13 至 15 日。遇到没有内置价格的 GPT 模型时，程序尝试下载 [models.dev 公开目录](https://models.dev/api.json)，本地缓存 OpenAI 模型的价格和发布日期，按目录日期次日开始计算。请求仅使用固定网址，不发送模型名、会话或额度。设置环境变量 `CODEX_MONITOR_OFFLINE=1` 可禁用下载。目录缺失或定价格式无法识别时不会套用旧模型的价格。

本地 `.usage-cache` 保存时间、模型、套餐、用量、额度快照和散列后的标识，最长保留到对应文件不再参与估算后的下一次重算。缓存不含对话正文、标题、原始标识或文件路径。未变化的文件复用结果，追加记录从最后一条完整记录之后读取。达到 4 KiB 的缓存会自动使用 gzip 压缩，旧格式在下次重算时转换。缓存损坏或价格变动会重建。可退出监控后删除本地缓存。请勿上传缓存文件。

跨设备使用、切换账户或升级套餐后请等新快照写入。客户端窗口结构和日志格式变化可能需要适配。提交问题时请勿上传原始日志、认证文件或未经脱敏的界面截图。

## 测试

下列测试使用模拟记录，可在没有真实 Codex 会话的情况下运行。

```powershell
node --test metrics.test.cjs forecast.test.cjs usage-cache.test.cjs
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /r:System.Web.Extensions.dll ReaderCheck.cs LocalReader.cs
node compat-check.cjs
```

可选的 `node compare.cjs` 需要真实的 `CODEX_THREAD_ID` 和本地日志。比较失败时可能打印会话标识，请勿直接公开输出。

## 参考项目

| 项目 | 用途 |
| --- | --- |
| [ccusage](https://github.com/ccusage/ccusage) | 作为可选命令行工具，使用 daily 和 session 查询历史用量。 |
| [Lucide](https://github.com/lucide-icons/lucide) | 使用 Activity 图标的矢量路径，保留[原许可](Lucide-LICENSE.txt)。 |
| [CodexBar](https://github.com/steipete/CodexBar) | 参考常驻额度指示器和点击展开的交互方式。 |
| [Tremor](https://github.com/tremorlabs/tremor) | 参考仪表盘的指标分组与进度可视化，界面由 WPF 绘制。 |
| [原子软糖At 的开源案例](https://gitee.com/greyd097/yzrt) | 参考顶部组件的留白与交互设计。[视频案例清单](https://docs.qq.com/sheet/DRnZhbUtJUUZDSVVY?tab=BB08J2) |

会话速度和上下文指标的选择也受到 Antigravity 的 Usage & Speed Monitor 启发。项目没有打包该插件。

## 许可

本项目原创代码采用 [MIT License](LICENSE)。第三方组件遵循各自的许可证。
