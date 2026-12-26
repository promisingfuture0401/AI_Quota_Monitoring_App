# AI 额度监控 2.7.0

支持 **macOS（Apple Silicon & Intel）** 与 **Windows 10 / 11（64 位）** 的五平台桌面悬浮工具，同时显示：

- **Netlify**：剩余 credits、已用量、账期总额度和套餐。
- **ChatGPT Codex**：5 小时和每周额度各自的剩余比例及重置时间。
- **豆包**显示可用额度合计，用圆环分别展示套餐和赠送额度的剩余比例，并列出剩余量、总量及各自的到期时间。已用完的旧套餐不计入当前套餐比例。
- **DeepSeek Harness** 并排显示余额和今天消费，下方以小字显示累计消费，并列出按北京时间划分的模型调用高峰和空闲时段。[DeepSeek 官方计费说明](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)
- **Google Antigravity**：通过官方 `agy usage --json` 查询各模型组的 5 小时与每周剩余比例及重置时间。

## 2.7 版跨平台更新（Windows + macOS 双端支持）

- **新增 Windows 10 / 11 支持**：提供 Windows 安装向导版（`Setup.exe`）与单文件免安装便携版（`Portable.exe`）。
- **新增 Intel Mac（x64）支持**：macOS 同时提供 Apple Silicon（`arm64`）与 Intel（`x64`）安装包。
- **跨平台 CLI 自动发现**：在 Windows 与 macOS 下自动识别 `agy`（`.exe` / `.cmd`）与 `codex`（`.exe` / `.cmd`）本机命令行接口，并适配 Windows 系统托盘、通知中心与窗口控制。
- **GitHub Actions 自动双端构建**：每次发布新版本标签时，云端自动编译并上传 Windows 与 macOS 全套安装包。

## 2.6 版更新

- 点窗口左下角的状态栏查看用尽、偏低和同步失败的项目，直接刷新对应平台。
- 圆环显示当前剩余额度，正数不足 1% 时显示“<1%”。
- 豆包首页明细不全时，自动打开“查看全部”，分别读取套餐和赠送列表并核对总额。点击豆包卡片里带箭头的赠送名称，可按到期时间查看赠送明细。
- 自动模式下，Codex 本机接口与 Antigravity 返回精确重置时间时，应用会在重置后约 5 秒额外刷新该平台，实际额度以刷新结果为准。手动模式不启用定时查询。
- 重启后恢复上次的窗口大小和位置。

## 2.5 版 Antigravity 监测

- 用 Google 官方命令 `agy usage --json` 查询当前登录账户。按模型组列出 5 小时与每周剩余比例，并显示北京时间的重置时刻。满额时若没有重置时间，显示“已满”。不发送对话或模型请求。
- 每个额度窗口单独提醒。卡片百分比去掉小数，提醒仍按原始读数判断。
- 当前 Mac 使用 `~/Library/Application Support/AI 额度监控/bin/agy`。在其他电脑上请先安装支持 `agy usage` 的 [Google Antigravity CLI](https://antigravity.google/docs/getting-started/?tab=cli)，默认支持 `~/.local/bin/agy`。如果登录失效，登录 Antigravity 后点击卡片刷新。
- [官方 CLI 命令参考](https://antigravity.google/docs/cli/reference/?app=antigravity)

## 2.4 新功能

- 点卡片底部的刷新图标只更新该平台。
- 点击 DeepSeek 的时段按钮查看计费时间。内置 2026、2027 年节假日日历，超出范围会提示更新。
- macOS 菜单栏默认显示额度图标，可查看五个平台、刷新或隐藏主窗口。可在设置中关闭精简模式。
- 读取部分失败时，悬停在卡片查看缺失项和旧值时间。切换 Netlify 团队会清空该团队的旧读数。豆包赠送额度与套餐额度分别提醒。

## 安装

- **Windows 10 / 11**：
  - **安装版（`Setup.exe`）**：双击运行安装向导，可自选安装目录并创建桌面/开始菜单快捷方式。
  - **免安装便携版（`Portable.exe`）**：下载后直接双击即可运行，无需安装。
- **macOS（Apple Silicon `arm64` / Intel `x64`）**：下载对应架构的 `.dmg` 镜像，将 **AI 额度监控.app** 拖入“应用程序”文件夹后启动（本地/开源未公证构建首次打开如遇系统拦截，可在“系统设置 → 隐私与安全性”中点击“仍要打开”）。

## 混合同步模式

### 默认：应用内登录 + 自动同步

- 各平台使用独立的内置网页会话。需要登录时，对应卡片会显示“点击登录”。
- 登录窗口由你本人完成扫码、密码、验证码或授权；成功后窗口自动关闭。
- 默认每 5 分钟同步，可切换为 1、15、30 分钟或手动。Codex 和 Antigravity 独立刷新，其余平台最多同时刷新两个。
- Netlify 和 Codex 可复用已经完成的应用内登录；豆包和 DeepSeek 开放平台如提示登录，分别完成一次即可。

### 备用：从本机 App 同步

1. 点击悬浮窗底部的 **“从本机 App 同步”**。
2. 选择 ChatGPT / Codex、豆包、DeepSeek Harness 或 Antigravity。
3. 首次使用时，在 macOS 的“系统设置 > 隐私与安全性 > 辅助功能”中允许本应用；授权后如仍提示无权限，请重启本应用。
4. 应用会切换到目标 App，打开相应的可见额度页面，读取后返回悬浮窗。

本机同步只读取可见界面，不共享、不提取其他 App 的密码、Cookie、令牌或登录凭据。它依赖 App 当前界面结构，可能受版本更新影响。

- Codex：读取 ChatGPT App 的“用量”菜单。
- 豆包：读取账户菜单中的“可用额度”及其“订阅与额度管理”明细。若未能自动展开，请先在豆包 App 中打开该菜单后重试。
- DeepSeek Harness 从“设置 > 账号与余额”读取余额，今天消费取自开放平台用量页按北京时间筛选的当天全部 API Key 消费金额，累计消费取自同页的账户汇总。仅有余额数据时，消费金额显示“未提供”。

## 其他功能

- 五张卡片分别显示同步状态、主要额度、明细和更新时间。
- 窗口置顶、拖动摆放、隐藏窗口、开机启动。
- 比例型额度低于设定阈值时发送 macOS 通知；Harness 金额余额不伪造百分比。
- 点击卡片按钮打开对应官方页面；网络异常时保留上次数据并自动重试。
- 隐藏后可通过 Dock 图标、Command+Tab 或重新启动应用恢复悬浮窗。

## 数据与隐私

- 应用只读取额度与用量，不执行充值、购买、退出登录或其他账户修改。
- 网页登录会话保存在本机应用的 Chromium 会话目录中。
- 本机 App 辅助同步仅返回与额度相关的可见文本。
- 不收集或上传账号密码、登录凭据和用量数据到第三方服务。
- 各平台额度数据可能存在延迟，本工具属于准实时监控。

## 开发与构建

```bash
npm install
npm start
```

演示模式（不访问任何平台）：

```bash
npm run demo
```

测试与按平台打包：

```bash
npm test
npm run dist:mac   # macOS (.dmg + .zip)
npm run dist:win   # Windows (NSIS Setup .exe + Portable .exe)
```

技术栈：Electron、HTML、CSS、JavaScript，以及用于 macOS 桌面窗口辅助功能读取的 Swift 原生组件。支持 Windows x64 与 macOS arm64 / x64。
