# dsh-openers

dsh-openers（工作区打开方式）用你配置好的程序打开工作区。

## 现状

插件还在开发中，没有稳定版，也还没上架 npm。启动、打开配置目录与程序图标在 Windows、macOS、
Linux 上都已实现，三个平台各有一条真机 CI 腿跑同一条 `pnpm check`。

## 平台支持

本项目里「支持一个平台」指三件事同时成立：启动打开程序与打开配置目录真实可用、`pnpm check`
在该平台真实跑绿、至少一次人工目视点通过。程序图标不计入这个判据。

| 平台 | 启动打开程序 | 打开配置目录 | 程序图标 | 验证 |
| --- | --- | --- | --- | --- |
| Windows | 可用。目标是一个可执行文件；关掉 DSH 后程序继续跑，WMI 不可用时回退到随宿主退出 | 可用。用文件管理器打开 `settings.json` 所在的文件夹 | 可用。读 exe 里内嵌的图标 | 真机 CI 绿；人工目视已做 |
| macOS | 可用。目标是 `.app` 套件或一个可执行文件；套件交给 LaunchServices 打开，套件形态下参数模板不生效 | 可用。用 `open` 打开文件夹 | 可用（限 `.app` 套件）：取套件 `Info.plist` 指向的 `.icns` 里优先级最高的 PNG 记录；可执行文件形态落通用字形 | 真机 CI 绿；人工目视已做（macOS 26.7.3 虚拟机） |
| Linux | 可用。目标是可执行文件或 `.desktop`；`.desktop` 按 `TryExec`、缺省按 `Exec` 定位真正的可执行文件（裸命令名按 `PATH` 解析成绝对路径），字段码不会当成参数 | 可用。用 `xdg-open` 打开；没有桌面会话时明确报不支持，不静默失败 | 可用。只对 `.desktop` 提供：按 `Icon=` 找 png 或 svg | 真机 CI 绿；人工目视已做（Ubuntu 26.04 虚拟机） |

**三个平台现在都满足上面的判据**：

- **macOS**：真机 CI 在带图形会话的 Apple Silicon runner 上跑绿；两个动作在 macOS 26.7.3 虚拟机里做过
  一次完整的人工目视——插件加载、设置页、四类入口、点击启动并落在工作区目录、应用自己的图标、
  「打开配置文件目录」开出 Finder。
- **Linux**：真机 CI 在 ubuntu runner 上跑绿；两个动作在 Ubuntu 26.04.1 LTS 虚拟机里同样目视过——
  插件加载、设置页「Open with」、新会话页入口带上应用自己的图标、点击启动真的拉起了程序、
  「打开配置文件目录」拉起了文件管理器。`.desktop` 指向系统自带应用（`Exec=nautilus` 这类裸命令名）也能用。
  四类入口在 Linux 上全部目视过：新会话页、会话页顶栏、会话菜单，以及工作区菜单里的「Open with」子菜单。

## 装完会看到什么

会话页顶栏与新会话页会多出打开程序按钮（二级菜单形态下收成一个「打开方式」按钮），会话菜单与工作区菜单里则会多出打开程序项（二级菜单形态下是一个「打开方式」子菜单）——点开后就是你在设置页配置好的那些程序。设置页里可以添加、编辑、删除、排序、启停打开程序，还能给四个入口分别选「隐藏」「二级菜单」「平铺」。启动成功不会打扰你，失败会弹窗说明原因。

## 预览

| 入口 | 平铺 | 二级菜单 |
| --- | --- | --- |
| 会话页顶栏 | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/images/entries/header-flat-dark.png"><img src="assets/images/entries/header-flat-light.png" alt="会话页顶栏平铺显示各打开程序按钮" width="420"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/images/entries/header-menu-dark.png"><img src="assets/images/entries/header-menu-light.png" alt="会话页顶栏一个「打开方式」按钮，点开后列出各打开程序" width="420"></picture> |
| 新会话页 | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/images/entries/new-session-flat-dark.png"><img src="assets/images/entries/new-session-flat-light.png" alt="新会话页平铺显示各打开程序按钮" width="420"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/images/entries/new-session-menu-dark.png"><img src="assets/images/entries/new-session-menu-light.png" alt="新会话页一个「打开方式」按钮，点开后列出各打开程序" width="420"></picture> |
| 会话菜单 | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/images/entries/session-menu-flat-dark.png"><img src="assets/images/entries/session-menu-flat-light.png" alt="会话菜单里直接列出各打开程序" width="420"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/images/entries/session-menu-menu-dark.png"><img src="assets/images/entries/session-menu-menu-light.png" alt="会话菜单里一个「打开方式」项，子菜单列出各打开程序" width="420"></picture> |
| 工作区菜单 | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/images/entries/workspace-menu-flat-dark.png"><img src="assets/images/entries/workspace-menu-flat-light.png" alt="工作区菜单里直接列出各打开程序" width="420"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/images/entries/workspace-menu-menu-dark.png"><img src="assets/images/entries/workspace-menu-menu-light.png" alt="工作区菜单里一个「打开方式」项，子菜单列出各打开程序" width="420"></picture> |

## 安装

需要 Node.js 与 pnpm。在终端里：

```sh
git clone https://github.com/works-on-my-laptop/dsh-openers.git
cd dsh-openers
pnpm install
pnpm build
dsh --profile web plugin add .
```

最后一行在仓库目录里执行，`.` 就是当前目录；profile 不叫 `web` 的话把 `--profile web` 换成你的 profile 名。
装好后重启 `dsh web`，或者在插件页把 dsh-openers 停用再启用一次。

等上架 npm 之后，可以直接 `dsh --profile web plugin add dsh-openers` 安装，不用克隆与构建。

## 常用设置

- **打开程序**：名称、可启动目标、参数模板（`{path}` 代表工作区目录）、图标与启停。可启动目标在
  Windows 上是可执行文件，在 macOS 上是 `.app` 套件或可执行文件，在 Linux 上是可执行文件或
  `.desktop`；macOS 的套件形态会忽略参数模板，保存时界面会提示。
- **入口显示方式**：四个入口各自可选「隐藏」「二级菜单」「平铺」。
- **配置文件**：`$DSH_HOME/plugins/dsh-openers/settings.json`；设置页里可以「复制路径」「打开配置文件目录」「重新加载」。
- **自定义图标**：支持 png、jpg、jpeg、webp、svg、ico、exe；不填则用应用图标。

## 配置示例

设置页里填的每一样东西最后都落进 `$DSH_HOME/plugins/dsh-openers/settings.json`。最容易看岔的是**参数**：
界面上是**一行一个参数**，文件里是**一个字符串数组**。两者是同一件事，但「一行」不是「一条命令」。

### 参数怎么填

- **一行 = argv 里的一个元素**，不是一条命令。界面里的换行就是参数边界。
- 每一行**不用加引号**：`{path}` 那行本身就是一个完整参数；带空格的路径由插件放进数组，不需要自己转义。
- **空行会被丢掉**，每行首尾的空白也会去掉。
- `{path}` 会替换成工作区目录。**如果没有任何一行包含 `{path}`，目录会自动追加到末尾**——所以参数留空时，
  程序照样会收到工作区目录（`Files`、`Firefox` 这类图形程序正是靠这一条工作的）。
- 「可执行文件」那一栏可以整段粘贴带引号的路径（`"C:\Program Files\App\App.exe"`），外面那一对引号会被去掉。

最容易写错的一种（VS Code）：

```text
# 错：整行是一个参数，程序收到的会是 "--reuse-window /path/to/workspace"
--reuse-window {path}

# 对：两个参数，两行
--reuse-window
{path}
```

### 三个平台各一份

| 平台 | 「可执行文件」填什么 | 「参数」每行填什么 | 文件里的 `args` |
| --- | --- | --- | --- |
| Windows | `C:\…\Code.exe` | `--reuse-window` / `{path}` | `["--reuse-window", "{path}"]` |
| macOS · 应用套件 | `/Applications/Visual Studio Code.app` | 留空（套件形态忽略参数，保存时会提示） | `[]` |
| macOS · CLI | `/opt/homebrew/bin/code` | `{path}` | `["{path}"]` |
| Linux · `.desktop` | `/usr/share/applications/org.gnome.Nautilus.desktop` | 留空（目录自动追加） | `[]` |
| Linux · 可执行文件 | `/usr/bin/code` | `--reuse-window` / `{path}` | `["--reuse-window", "{path}"]` |

下面是每种形态在配置文件里真正存下来的样子。只截了 `openers` 数组里的一条，`version`、`revision`、`entries`
由插件自己维护，不用手改。

**Windows**：目标是可执行文件，参数按 argv 逐个给。

```json
{
  "id": "vs-code",
  "name": "VS Code",
  "exe": "C:\\Users\\you\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe",
  "args": ["--reuse-window", "{path}"],
  "icon": null,
  "enabled": true
}
```

**macOS · 应用套件**：直接指向 `.app`，插件交给 `open -a` 打开，工作区目录作为「要打开的文件」传进去。
套件形态下参数模板不生效，所以这里留空；界面上填了非空参数时，保存结果与编辑界面都会提示。

```json
{
  "id": "visual-studio-code",
  "name": "Visual Studio Code",
  "exe": "/Applications/Visual Studio Code.app",
  "args": [],
  "icon": null,
  "enabled": true
}
```

**macOS · CLI 可执行文件**：走 Homebrew 装的命令行工具时，参数照常生效。

```json
{
  "id": "code-cli",
  "name": "Code (CLI)",
  "exe": "/opt/homebrew/bin/code",
  "args": ["{path}"],
  "icon": null,
  "enabled": true
}
```

**Linux · `.desktop`**：不用去找真实二进制。插件读条目的 `TryExec`，没有就取 `Exec=` 的第一个词，
裸命令名会按 `PATH` 解析成绝对路径；`Exec=` 里的字段码（`%f`、`%U` 之类）不会被当成参数传出去。
参数一律来自你自己的模板，这里留空即表示「自动追加工作区目录」。

```json
{
  "id": "files",
  "name": "Files",
  "exe": "/usr/share/applications/org.gnome.Nautilus.desktop",
  "args": [],
  "icon": null,
  "enabled": true
}
```

**Linux · 可执行文件**：和 Windows 一样按模板给参数。

```json
{
  "id": "code",
  "name": "Code",
  "exe": "/usr/bin/code",
  "args": ["--reuse-window", "{path}"],
  "icon": null,
  "enabled": true
}
```

`icon` 留 `null` 表示用程序自己的图标：Windows 读 exe 里嵌的图标，macOS 读 `.app` 里的 `.icns`，
Linux 读 `.desktop` 的 `Icon=`。想换成图片就填一个绝对路径（png / jpg / jpeg / webp / svg / ico / exe）。
