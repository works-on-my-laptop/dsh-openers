# dsh-openers

dsh-openers（工作区打开方式）用你配置好的程序打开当前会话的工作区，目前仅支持 Windows。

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

在 DSH 的插件页以本地目录方式添加 dsh-openers；插件的构成与打包说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 常用设置

- **打开程序**：名称、可执行文件、参数模板（`{path}` 代表工作区目录）、图标与启停。
- **入口显示方式**：四个入口各自可选「隐藏」「二级菜单」「平铺」。
- **配置文件**：`$DSH_HOME/plugins/dsh-openers/settings.json`；设置页里可以「复制路径」「打开配置文件目录」「重新加载」。
- **自定义图标**：支持 png、jpg、jpeg、webp、svg、ico、exe；不填则用应用图标。

想改这个插件，见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
