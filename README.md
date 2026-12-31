# 哞哞桌宠（MouMou on Desk）

独立桌面陪伴与 AI 状态感知桌宠软件（Electron 轻量原创实现），内置 **14 套 20fps 高帧率透明循环 3D 盲盒动画**，支持一键联动 **Codex / Antigravity / 门店 AI 系统（`aistore`）**，同时保持零侵入独立运行，方便团队内部与朋友直接分享使用。

---

## 核心特性

- **14 套 20fps 丝滑透明循环动画**：待机呼吸、挥手打招呼、侧耳倾听、托腮思考、翻书查资料、举放大镜检索、拿笔忙碌、举手待确认、手捧简报卡、开心比耶庆祝、垂耳委屈异常、悬空拎起扑腾、趴窝熟睡、贴边探头。
- **透明悬浮 & 精准点击穿透**：透明背景绝不遮挡桌面其他窗口操作，支持任意跨屏拖拽、边缘自动贴边（Mini 探头模式）、单击打招呼、连点 4 下彩蛋、双击打开控制台、无操作自动打盹与免打扰 / 会议模式。
- **一键接入 Codex & Antigravity**：打开控制台点击「**一键接入**」，自动识别本机配置目录、增量写入 Hook（绝不覆盖已有配置），实时同步思考、读文件、检索代码、编辑执行、权限待确认与任务完成动作；桌宠关闭时静默 fail-open，永不阻塞主工具。
- **可选关联门店 AI 系统（`aistore`）**：支持 `Alt+M` 快捷键呼出伴侣浮窗、后台感知新简报冒泡提醒，以及随附的 Chrome / Edge 伴侣扩展（直接在日常浏览器网页聊 AI 也能实时联动）。

---

## 快速安装与使用（任选一种方式）

### 方式一：直接下载安装包（推荐，Windows & macOS 双端零依赖）

适合所有同事，**无需安装 Node.js 或拉取代码**：

1. 打开本仓库 [Releases 页面](https://github.com/chj010112-arch/moumou-on-desk/releases/latest)，按系统选择对应安装包：
   - **Windows 64 位**：下载 `MouMou-on-Desk-Setup-0.2.0-x64.exe` 双击安装（如遇 Windows SmartScreen 提醒，点「**更多信息 → 仍要运行**」即可）；
   - **macOS Apple Silicon（M1 / M2 / M3 / M4）**：下载 `MouMou-on-Desk-0.2.0-arm64.dmg`；
   - **macOS Intel 芯片**：下载 `MouMou-on-Desk-0.2.0-x64.dmg`。
2. **macOS 首次启动说明**：打开 `.dmg` 将「**哞哞桌宠**」拖入「应用程序」文件夹；由于暂未配置 Apple 开发者商业公证证书，如首次双击提示「已损坏，无法打开」，在 Mac 终端执行一次下方命令解除下载隔离属性即可永久正常打开：

   ```bash
   xattr -cr "/Applications/哞哞桌宠.app"
   ```

3. 启动后桌面右下角即会出现哞哞：
   - **Windows**：单击/双击/右键哞哞，或单击右下角系统托盘图标打开控制台；
   - **macOS**：单击/双击/右键哞哞，或点击屏幕顶部菜单栏哞哞图标 →「打开哞哞控制台」（支持全屏应用悬浮不切桌面）。

---

### 方式二：拉取 GitHub 代码本地运行 / 自行打包

适合需要二次开发、定制动作或自行打包的同事（需本机已安装 [Node.js >= 20](https://nodejs.org/)）：

```bash
# 1. 拉取仓库
git clone https://github.com/chj010112-arch/moumou-on-desk.git
cd moumou-on-desk

# 2. 安装依赖
npm install

# 3. 启动桌宠（推荐，或在资源管理器直接双击「启动哞哞桌宠(无黑框).vbs」）
npm start
```

> [!TIP]
> 如果运行 `npm start` 时提示找不到 Electron 可执行文件（部分新版 `npm` 环境默认禁用了 `postinstall` 脚本），执行一次下方命令补全 Electron 二进制即可：
>
> ```bash
> node node_modules/electron/install.js
> npm start
> ```

#### 本地运行演示与单元测试

```bash
# 运行全部核心单元测试（状态机 / 几何贴边 / 本地 HTTP 安全 / 流式解析 / Codex & Antigravity 接入）
npm test

# 在桌宠启动后，另开终端体验完整 AI 状态流演示
npm run demo
```

#### 自行打包安装包

```bash
# Windows 打包（产物：dist/MouMou-on-Desk-Setup-0.2.0-x64.exe）
npm run build:win

# macOS 打包（需在 Mac 电脑运行，产出 arm64 + x64 双架构 .dmg）
npm run build:mac
```

> 本仓库已内置 `.github/workflows/release.yml` 自动发版流水线：推送 `v*` 标签即可在 GitHub Actions 自动并行编译 Windows `.exe` 与 macOS（Apple Silicon / Intel）`.dmg` 并发布到 Releases。

---

## 一键接入 AI 编程工具（Codex & Antigravity）

1. **双击桌面哞哞**（或右键托盘图标 → 打开哞哞控制台）；
2. 找到「**AI 编程工具一键接入（Codex & Antigravity）**」卡片——程序会自动检测你本机的 `~/.gemini/config` 和 `~/.codex` 目录；
3. 点击对应工具的「**一键接入**」即可立即生效：
   - **Antigravity**：在 `~/.gemini/config/hooks.json` 中写入独立分组 `"moumou-on-desk"`（完整保留你原有的其他 Hook），并在同目录生成 `.cmd` 转发器规避 Windows 路径空格问题；
   - **Codex**：向 `~/.codex/hooks.json` 增量追加哞哞 Hook 条目，并自动在 `~/.codex/config.toml` 开启 `[features] hooks = true`（完整保留你的模型、MCP 与项目信任配置）。
   - 若同事电脑未安装系统 Node.js，`.exe` 安装包会自动使用内置运行时（`ELECTRON_RUN_AS_NODE=1`）兜底执行。
4. 随时可点「**断开接入**」干净卸载，仅移除哞哞自身条目。

也可以在命令行一键管理（源码版）：

```bash
node adapters/setup-agent-hooks.mjs --status
node adapters/setup-agent-hooks.mjs --install all
node adapters/setup-agent-hooks.mjs --uninstall all
```

---

## 关联门店 AI 系统（`aistore` · 可选）

桌宠默认保持纯净独立运行；如需与 `aistore` 门店系统联动：

1. 双击哞哞打开控制台 → 找到「**关联门店 AI 系统（可选连接器）**」；
2. 填入站点地址（如公司线上域名或本地 `http://127.0.0.1:18581`）→ 点击「**保存并测试连通**」；
3. 点击「**打开悬浮工作台 / 登录**」登录一次自己的门店账号，即可获得：
   - `Alt+M`（Windows）/ `Option+Shift+M`（macOS，可自定义）全局快捷键呼出/收起悬浮工作台；
   - 后台自动轮询新简报与未读跟进提醒并弹出桌面气泡；
   - 对话全流程实时驱动哞哞动作。
4. **团队预设分发**：可在安装包同目录或 `resources/` 目录放一个仅含公开域名的 `preset.json`（参考 `preset.example.json`，不含任何个人凭据），同事首次打开即自动带出站点地址。

### 在 Chrome / Edge 网页中直接聊天也能联动（伴侣浏览器扩展）

如果习惯直接在 Chrome / Edge 浏览器标签页打开 `aistore` 聊天：

1. 打开 Chrome 的 `chrome://extensions`（或 Edge 的 `edge://extensions`）；
2. 打开右上角「**开发者模式**」→ 点击「**加载已解压的扩展程序**」；
3. 选择本仓库的 `browser-extension` 目录（若使用 `.exe` 安装包，则在安装目录的 `resources\browser-extension`）；
4. 本地 `127.0.0.1` / `localhost` 刷新页面即自动联动；公司线上域名点击浏览器右上角哞哞扩展图标 → 点一次「**为当前网站开启联动**」即可（纯只读感知对话阶段，不采集也不保存任何聊天文本）。

---

## 通用本地 HTTP 状态协议（`127.0.0.1`）

桌宠启动后自动在 `127.0.0.1:24560–24569` 选可用端口，并将运行信息写入 `~/.moumou-desk/runtime.json`：

| 接口 | 说明 |
| --- | --- |
| `GET /health` | 健康检查与当前状态摘要 |
| `GET /state` | 获取完整桌宠状态与在线会话列表 |
| `POST /state` | 上报外部会话状态（支持多会话优先级仲裁，兼容常见 Hook 事件名） |
| `POST /bubble` | 推送桌面气泡提醒（支持 `title` / `text` / `tone` / `durationMs` / `sound`） |
| `DELETE /session/:key` | 手动移除指定会话 |

> 安全说明：接口仅绑定 `127.0.0.1`，默认拒绝普通网页带 `Origin` 头的跨域请求与非 loopback `Host` 头；仅放行携带 `X-MouMou-Extension: 1` 请求头的本地伴侣浏览器扩展。

命令行快捷调用示例：

```bash
node adapters/send-state.mjs --state searching --source aistore --title "门店助手" --message "正在核对今日复购客户…"
node adapters/send-state.mjs --bubble --title "跟进提醒" --message "王女士奶粉预计 3 天后喝完" --tone warning
```

---

## 目录结构

```text
moumou-on-desk/
├── assets/
│   ├── animations/         # 14 套 20fps 320x320 透明循环 Animated WebP
│   ├── poses/              # 14 张 512x512 透明定版 PNG 姿势（回退与控制台预览）
│   ├── models/             # 可选 3D 模型（moumou.glb）
│   └── icons/              # Windows .ico / 托盘与窗口图标
├── src/
│   ├── main/               # Electron 主进程、状态机、本地 HTTP 网关、aistore 连接器、Codex/Antigravity 接入管理
│   ├── renderer/           # 透明桌宠渲染层、控制台 UI、可选 3D 骨骼渲染器
│   └── shared/             # 纯函数状态表、窗口几何贴边、SSE 阶段分类
├── adapters/               # Antigravity / Codex / Claude Code Hook 适配器与命令行工具
├── browser-extension/      # Chrome / Edge MV3 只读网页伴侣扩展
├── test/                   # Node 原生单元测试（npm test）
└── tools/                  # 动画压制与批量生产脚手架（可选）
```
