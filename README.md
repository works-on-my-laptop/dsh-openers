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
| Linux | 可用。目标是可执行文件或 `.desktop`；`.desktop` 按 `TryExec`、缺省按 `Exec` 定位真正的可执行文件，字段码不会当成参数 | 可用。用 `xdg-open` 打开；没有桌面会话时明确报不支持，不静默失败 | 可用。只对 `.desktop` 提供：按 `Icon=` 找 png 或 svg | 真机 CI 绿；人工目视待补 |

**macOS 与 Linux 目前的差别**：

- **macOS**：三条判据都成立——真机 CI 在带图形会话的 Apple Silicon runner 上跑绿，两个动作在真机上做过
  一次完整的人工目视（在 macOS 26.7.3 虚拟机里：插件加载、设置页、四类入口、点击启动并落在工作区目录、
  应用自己的图标、「打开配置文件目录」开出 Finder）。
- **Linux**：真机 CI 在 ubuntu runner 上跑绿，但 runner 没有桌面会话，CI 证到的是「启动」与
  「没有桌面会话时明确拒绝」两半；人工目视**还没做**。所以这一版按上面的判据只写「支持 macOS」，
  Linux 写能力、不写「支持」。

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
