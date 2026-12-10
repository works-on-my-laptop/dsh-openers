# dsh-openers

dsh-openers 是 DeepSeek Harness 的 Web 插件：用你配置的打开程序打开当前会话的工作区目录。
一条打开程序 = 一个可启动目标 + 参数模板 + 可选图标 + 启用状态，凡是能接受目录作为参数的
编辑器、Git 客户端、终端都可以配进来。可启动目标按平台定义：Windows 是可执行文件，macOS 是
`.app` 套件或可执行文件，Linux 是可执行文件或 `.desktop`。

本文写给阅读或扩展插件代码的开发者：插件由哪两半组成、四个入口怎样注册、Host 暴露哪些路由、
配置如何读写、图标从哪里来、平台边界在哪里。安装与日常用法见 README。

## 项目结构

插件分成 Host 与 Client 两半，各自构建成一个文件。

### Host

Host 跑在 DSH 的 Node 进程里，负责有副作用的动作与磁盘状态：

- 读写配置文件，校验文档，维护 `revision`；
- 提供 HTTP 路由：配置读取与写入、图标、启动打开程序、打开配置文件夹；
- 从配置里解析可启动目标与参数，过滤环境变量，调用平台适配层；
- 提取并缓存程序图标。

入口是 `src/host/index.ts`，导出 `apply`，声明依赖 `webServer` 与 `connection`。
构建产物是 ESM 单文件 `dist/index.js`，目标是 `node22`；Node 内置模块保持外部依赖，
`zod` 打进包里。

### Client

Client 跑在浏览器里，负责所有界面：

- 设置页的三段：打开程序列表、入口显示方式、配置；
- 四个入口：两个按钮槽与两个上下文菜单 target；
- 插件自己的打开程序弹层；
- 失败弹窗、打开程序图标单元格、locale 字典与样式表。

入口是 `src/client/index.tsx`，导出 `apply`，声明依赖 `slots`、`locale`、`contextMenus`、`sessions`。
构建产物是单文件 `dist/client.js`：内层是 CJS，外层包在
`window.__ModuleLoader__.load({ id, factory })` 里；`react`、`react/jsx-runtime`、`react-dom`
保持外部依赖，由页面提供。构建脚本会拒绝任何 `@deepseek-ai/` 运行时导入——浏览器的模块表只提供
React 与已装载的客户端包。

### 共享层

`src/shared` 放两半共用的词表与纯函数：四个入口的 key 与三种显示方式、配置文档与 wire 视图的类型、
打开程序字段与校验原因、`{path}` 参数替换、引号路径归一、错误码清单。它不碰 Node 与 DOM。
zod schema 也在共享层，但只有 Host 引用，因此不会进入浏览器包。

### 构建产物

`dist/` 不入库。安装或发布前先构建，产物只有 `dist/index.js` 与 `dist/client.js` 两个文件。

## 入口注册

四个入口分两族：两个按钮槽、两个上下文菜单 target。另有一个插件私有的弹层 target。

### 两个按钮槽

| 槽位 | 位置 | 注册参数 |
| --- | --- | --- |
| `conversation.session.header.actions` | 会话页顶栏、会话标题旁 | `id: dsh-openers`，`order: 30` |
| `conversation.hero.options` | 新会话页的选项行 | `id: dsh-openers`，`order: 30` |

两条注册渲染同一个组件 `EntryButtons`，只是传入的入口名不同。组件订阅共享配置 store，
所以设置页保存后两个入口当场更新，不需要重新挂载。

### 两个上下文菜单 target

| target | 出现位置 | 捕获的值 | `order` |
| --- | --- | --- | --- |
| `sessionHeader` | 会话「⋯」菜单 | `sessionId`，打开时从会话快照取 `cwd` | 510 |
| `workspace` | 工作区行的菜单 | `path`，即工作区目录 | -1 |

DSH 的上下文菜单按 `order` 升序排；两个贡献的 `order` 相同时退化为按 id 比较。
宿主自己占用的位置是外部事实：工作区行 rename=100、open-in-app=200、delete=300；
会话「⋯」导出=100、反馈=600。

510 落在导出之后、反馈之前；-1 把工作区入口压到最前，也压过任何保留 0 默认值的贡献。
宿主升级后这两个值要重新对照。

### 插件自己的打开程序弹层

按钮入口处于二级菜单形态时，点击按钮打开的是插件自己的弹层，不是宿主的菜单：

```ts
ctx.contextMenus.open({ kind: 'dsh-openers.openers', value: { path } }, point)
```

弹层用同名 target 注册（`id` 与 `target` 都是 `dsh-openers.openers`），`resolve` 在每次打开时
根据当前配置和 locale 现算，列出所有可用打开程序。

### 入口什么时候不渲染

- 显示方式是 `hidden`；
- 没有可用打开程序——可用 = 已启用且目标仍可启动（`enabled && available`）；
- 没有目录：按钮入口的会话没有 `cwd`，或工作区行的 `path` 为空；
- 按钮入口在配置视图读到之前不渲染；菜单 target 在打开时才解析；
- 配置读取失败时，菜单与弹层都不列出打开程序，只贡献一行只读的「配置错误」。

### 会话行菜单为什么不注册

会话行菜单——也就是带「删除会话」的那个——不注册任何 target。删除与打开挨在同一菜单里，
误点代价高；工作区菜单已经覆盖同一场景，不需要为多一个入口冒这个风险。

## Host 接口

所有路由通过 `ctx.webServer.register` 注册，随 `ctx.effect` 卸载。Web 服务器只匹配精确路径与
字面前缀：`/openers` 与 `/icon` 是前缀路由，id 从请求 URL 里解析。

### 路由表

| 方法 | 路径 | 请求 | 成功响应 |
| --- | --- | --- | --- |
| `GET` | `/dsh-openers/config` | 无 | `200` 配置视图：`revision`、`configPath`、`platform`、`entries`、`openers[]`（每条带 `available`） |
| `PUT` | `/dsh-openers/entries` | `{revision, entries: {headerButton, heroButton, sessionHeader, workspaceRow}}` | `200` 新配置视图 |
| `PUT` | `/dsh-openers/order` | `{revision, ids: [...]}`，`ids` 必须恰好是当前全部 id | `200` 新配置视图 |
| `POST` | `/dsh-openers/openers` | `{revision, name, exe, args, icon, enabled}` | `201` `{opener, revision}`；套件形态忽略参数模板时带 `argsIgnored: true` |
| `PUT` | `/dsh-openers/openers/:id` | 与新建相同 | `200` `{opener, revision}`；同上 |
| `DELETE` | `/dsh-openers/openers/:id` | `{revision}` | `200` `{revision}` |
| `PUT` | `/dsh-openers/openers/:id/enabled` | `{revision, enabled}` | `200` 新配置视图 |
| `POST` | `/dsh-openers/open` | `{openerId, path}` | `200` `{opened: true}` |
| `POST` | `/dsh-openers/open-config` | 无；忽略任何客户端路径 | `200` `{opened: true}` |
| `GET` | `/dsh-openers/icon/:id` | 无 | `200` 图标字节；没有图标时 `404`；非 Windows 上 `icon` 是 `.exe` 时 `204` |
| `GET` | `/dsh-openers/icon-preview?exe=…&icon=…` | 查询参数 | `200` 图标字节；没有图标、参数不合法或 `exe` 不是可启动目标时 `404` |

常见失败：

- `400 invalid-entries` / `400 invalid-order` / `400 invalid-body`：请求体形状不对；
- `400 invalid-opener`：`details` 是 `{field, reason}`，指出哪个字段、为什么；
- `404 opener-not-found`、`404 path-not-found`、`404 config-not-found`；
- `409 revision-conflict`：写入时携带的 revision 已过期；
- `500 config-invalid`、`500 config-version-unsupported`、`500 config-write-failed`：磁盘上的文档
  读不了、版本不认识或写不进去。

### 信任围栏与错误形状

每个路由先问 `ctx.connection.requestRejection(req)`。被拒时答 `401 unauthorized` 或
`403 forbidden`，不执行任何动作。

错误统一为 `{code, message, details?}`；没有细节时省略 `details`。除图标路由返回图片字节外，
响应都是 JSON。所有响应都带 `cache-control: no-store`。

写路由额外要求 `content-type: application/json`，否则 `415 unsupported-media-type`；
请求体上限 256 KiB，超出答 `413 payload-too-large`。方法不匹配答 `405 method-not-allowed`，
并带 `allow` 头。

### 写入的 revision 语义

读接口返回 `revision`；每个写请求都带上「我读到的 revision」。Host 在串行写队列里重新读盘：

- revision 与磁盘一致：写入，`revision + 1`，返回新视图或新 revision；
- 不一致：答 `409 revision-conflict`，`details.revision` 是磁盘上的值，一个字节都不写。

因此两个标签页同时编辑时只有一方成功；拿到 409 的一方重新加载再改。

## 配置格式与版本

### 文件位置

`$DSH_HOME/plugins/dsh-openers/settings.json`。`DSH_HOME` 未设置或为空时用 `~/.dsh`。

### 文档结构

```json
{
  "version": 1,
  "revision": 0,
  "openers": [
    {
      "id": "editor",
      "name": "Editor",
      "exe": "C:\\Apps\\Editor.exe",
      "args": ["{path}"],
      "icon": null,
      "enabled": true
    }
  ],
  "entries": {
    "headerButton": "flat",
    "heroButton": "flat",
    "sessionHeader": "menu",
    "workspaceRow": "menu"
  }
}
```

- `version`：固定 `1`。整数但不是 1 → `config-version-unsupported`；缺失或类型不对 → `config-invalid`。
- `revision`：非负整数，每次写入加一。
- `openers`：数组，顺序就是显示顺序。字段含义：
  - `id`：稳定标识，用于菜单行、图标 URL 与写接口的路径；
  - `name`：显示名，界面里唯一（忽略大小写）；
  - `exe`：可启动目标的绝对路径（字段名是历史名）：Windows 上是可执行文件，macOS 上是 `.app`
    套件或可执行文件，Linux 上是可执行文件或 `.desktop`；
  - `args`：参数模板数组，`{path}` 在启动时替换；
  - `icon`：自定义图标的绝对路径，或 `null`；
  - `enabled`：是否启用。
- `entries`：四个入口的显示方式，三档：`hidden`（隐藏）、`menu`（二级菜单）、`flat`（平铺）。

`id` 在新建时由名称生成：转小写，非 `a`–`z` / `0`–`9` 的连续片段压成一个 `-`，去掉首尾 `-`；
没有可用字符时用 `opener`；与已有 id 冲突时依次加 `-2`、`-3`。id 一经生成不再改变，改名也不变，
所以菜单与图标 URL 不会因为改名断掉。

文件不存在时按默认文档处理：`version: 1`、`revision: 0`、`openers: []`，
`entries` 为 `headerButton: flat`、`heroButton: flat`、`sessionHeader: menu`、`workspaceRow: menu`。
默认文档不会落盘，直到第一次成功写入。

### 读入与校验

每次请求都从磁盘读配置，进程内不缓存文档；外部编辑在下次读取或「重新加载」时可见。

- 读文件前去掉 UTF-8 BOM；JSON 解析失败 → `config-invalid`；
- 先校验结构，再归一引号：`exe` 与 `icon` 上的一对匹配引号（`"…"` 或 `'…'`，来自资源管理器
  「复制为路径」之类）与两侧空白会被去掉；归一后为空串的 `icon` 变成 `null`，归一后重新校验；
- 某个打开程序的目标后来不可启动（不存在，或存在但在此平台启动不了），不会让整份文档失效：
  该条标记为 `available: false`，从所有入口隐藏，设置页的行上给出提示，其余配置照常工作。

### 写入

所有写入串行：一个 promise 队列，同一时刻只有一段读—改—写。写入是原子的——完整文档先写到
同目录的临时文件，再 `rename` 覆盖 `settings.json`，所以读者看不到半份文档，失败也保留旧字节。

写入从不基于内存里的副本开始，而是在队列里先重新读盘，因此：

- revision 过期 → `409 revision-conflict`；
- 磁盘上的文档非法或版本不支持 → 拒绝覆盖，原样答 `config-invalid` / `config-version-unsupported`；
- 磁盘写入失败 → `config-write-failed`，旧文件不动。

新建与编辑走同一套字段校验：`name` 去空白、忽略大小写查重；`exe` 必须是存在的绝对路径，
且是该平台可启动的目标（R03.2）；
非常规图标必须是存在的绝对文件且扩展名受支持；`args` 必须是字符串数组；`enabled` 必须是布尔。
校验停在第一个错误，返回 `{field, reason}`，不写任何字节。

## 图标链

### 来源顺序

`GET /dsh-openers/icon/:id` 按固定顺序取第一个可用来源：

1. 配置里的自定义图标 `icon`：
   - `png`、`jpg` / `jpeg`、`webp`、`svg` 原样返回，媒体类型按扩展名映射；
   - `ico` 原样返回，媒体类型 `image/x-icon`；
   - `exe` 不直接返回，提取它内嵌的图标，媒体类型由提取器随字节给出（Windows 为 PNG）。
2. 打开程序自身的程序图标（提取，媒体类型由平台提取器给出：Windows 取自 exe，macOS 取自套件的
   icns，Linux 取自 `.desktop` 的 `Icon=`）。
3. 两者都没有：答 `404`，Client 用内联的通用字形兜底。

例外是 R03.12：非 Windows 平台上，图标源配成 `.exe` 没有意义，按「未配置」处理，图标链继续找
打开程序自己的程序图标；两边都取不到时路由答 `204 No Content`，不答 `404`——Client 对每条打开程序
都无条件指向图标 URL，204 表示「这里本来就没有图」，`<img>` 仍落通用字形。其余没有图标的原因仍然是 `404`。

表单预览走 `GET /dsh-openers/icon-preview?exe=…&icon=…`：参数按已保存的打开程序同样处理——
去掉成对引号、`exe` 必须是存在的绝对路径且是该平台可启动的目标（`.app` 套件是目录也能预览）、
图标只接受绝对路径与受支持的扩展名——然后走同一条图标链、同一套响应头与缓存。预览也遵守
R03.12：非 Windows 上 `.exe` 图标按「未配置」处理，继续找程序图标，不会去提取它。因此预览不会
反射任意文件内容。

### 缓存

提取出的程序图标缓存在 `$DSH_HOME/cache/dsh-openers/icons/`。缓存键是
「目标路径 + 修改时间 + 大小」的 SHA-256，文件名是 `<hash>.png`（后缀是历史名，条目自己记录真实媒体类型）：

- 每个条目在字节前记录提取器给出的媒体类型，读取时随字节一起返回，图标链不再假定 PNG；
- 同一目标版本只有一个条目文件，新提取的媒体类型覆盖旧条目，不会把 SVG 当 PNG 发出去；
- 没有媒体类型标记的旧条目只有在字节确实是 PNG 时才当作 `image/png`，否则视为未命中；
- 换掉目标文件或套件后键变了，旧条目自然失效，不需要显式清理；
- 命中缓存时完全不启动提取器；
- 缓存读不到、损坏（媒体类型与字节不符）或写不进去都只意味着「这次多提取一次」，不会让路由失败；
- 写入同样是临时文件 + `rename`。

### 刷新与加固

Client 请求图标时把配置 revision 拼在 URL 上：`/dsh-openers/icon/<id>?v=<revision>`。
配置一变 revision 就变，URL 跟着变，浏览器会重新请求，而不是复用已挂载按钮里那张旧图。

图标响应带 `cache-control: no-store`。SVG 额外带
`content-security-policy: script-src 'none'` 与 `x-content-type-options: nosniff`，
所以图标不可能执行脚本，也不会被当成别的类型解析。

### 尺寸

设置页的列表行与表单预览用 32px；入口按钮与菜单行用 14px。图片加载失败时 Client 退回内联字形，
不会出现破图。

## 打开配置文件目录

设置页「打开配置文件目录」向 `POST /dsh-openers/open-config` 发请求，不带路径。Host 打开的是
`settings.json` 所在的文件夹（`dirname(configPath)`），不是把文件交给默认程序：

- 目录不存在 → `404 config-not-found`，`details` 带 `configPath` 与 `directory`；
- 平台没有实现（macOS 用 `open`，Linux 用 `xdg-open`，其余平台没有实现），或 Linux 上
  `DISPLAY` 与 `WAYLAND_DISPLAY` 都未设置 → `501 unsupported`；
- 打开失败 → `502 open-config-failed`。

`settings.json` 本身不存在不算错：插件不要求文件先存在，才有目录可开。

与另外两个配置动作的区别：

- 复制路径：只把路径写进剪贴板，不碰文件系统；
- 重新加载：重新 `GET /dsh-openers/config`，把磁盘内容读回界面，不写盘、不启动任何程序；
- 打开配置文件目录：配置段里唯一会启动外部程序的动作。

配置读取失败的错误只在设置页内联显示，不进失败弹窗；打开文件夹失败则走失败弹窗，和启动失败
同一条路径。

## 启动打开程序

### 请求

`POST /dsh-openers/open` 只接受两个字符串字段 `openerId` 与 `path`；多一个键、少一个键或类型不对
都是 `400 invalid-body`。浏览器从不发送命令行：可启动目标与参数由 Host 从配置里解析。

失败按顺序判定：

- 未知 id → `404 opener-not-found`；
- 已禁用 → `400 opener-disabled`；
- 目标不存在或在此平台不可启动 → `404 opener-unavailable`；
- 路径为空或不是绝对路径 → `400 path-not-absolute`；
- 目录不存在 → `404 path-not-found`；
- 平台不支持 → `501 unsupported`；
- 启动失败 → `502 launch-failed`，`details` 带 id、目标、路径与原始原因。

成功答 `{ "opened": true }`，界面不提示。

### `{path}` 替换

配置里的每个参数都会把所有 `{path}` 换成工作区目录；一个参数可以出现多次。
如果没有任何参数包含 `{path}`，目录作为最后一个参数追加一次。
替换后的参数数组与工作区目录（同时作为子进程的 `cwd`）一起交给平台层。

### 进程启动

启动不经 shell：Host 始终用参数数组调用，从不拼一段交给 shell 解释的字符串。

Windows 上分两步：

1. Host 按 MSVCRT / `CommandLineToArgvW` 的引号规则构造 `lpCommandLine`；
2. 启动一个隐藏的、短命的 PowerShell helper。helper 是常量脚本，命令、工作目录、环境全部通过
   环境变量传入；它调用 WMI `Win32_Process.Create` 创建进程，并以 WMI 返回码退出（0 = 成功）。

这样做是因为普通的 `spawn(..., { detached: true })` 仍在宿主的 Job 对象里，会随宿主一起结束；
WMI 创建的进程不在这个 Job 里，所以关掉 DSH 之后打开程序继续运行。

helper 起不来（没有 PowerShell、spawn 失败）或它自己以 254 退出时，回退到
`spawn(detached, stdio: 'ignore')`：动作仍然可用，但这个回退进程会随宿主退出。
WMI 真正拒绝启动时不回退，按 `502` 上报；返回码 2 / 3 是权限不足，9 是路径不存在，
其余保留原始码。

### 环境变量

启动前过滤环境：名字以 `API_KEY`（或 `APIKEY`）、`ACCESS_KEY`、`ACCESS_TOKEN`、`AUTH_TOKEN`、
`SECRET`、`TOKEN`、`PASSWORD`、`CREDENTIAL` / `CREDENTIALS`、`PRIVATE_KEY`、`CONNECTION_STRING`、
`DATABASE_URL` 结尾的变量（大小写不敏感）会被移除；`SSH_AUTH_SOCK` 是例外，保留，
因为打开的编辑器、Git 客户端可能正需要它。

## 平台适配层与已知限制

### Platform 接口

平台差异集中在 `Platform` 接口后面：

| 成员 | 职责 |
| --- | --- |
| `kind` | 当前实现：`windows`、`darwin`、`linux` 或 `unsupported` |
| `isAbsolute` | 按平台规则判断绝对路径 |
| `isDirectory` / `isFile` / `exists` | 判断路径是否存在、类型是否匹配；`exists` 不分类型 |
| `isLaunchable(path)` | 按平台判据回答这个路径能不能启动（R03.2） |
| `launch(exe, argv, cwd)` | 启动打开程序，成功即 resolve |
| `extractProgramIcon(launchable)` | 读可启动目标自己的图标，连同媒体类型一起返回；失败答 `null` |
| `openConfig(directory)` | 用文件管理器打开目录 |

路由、配置仓库与界面只依赖这个接口，不直接假设 Windows。`isLaunchable` 的判据按平台固定：
Windows 是存在的普通文件；macOS 是存在的普通文件，或以 `.app` 结尾且存在的目录；
Linux 是存在的普通文件且带可执行位。`exists` 单独回答「路径在不在」，校验据此把
「不存在」与「存在但此平台启动不了」分成两种原因（R03.3）。

### Windows 实现

- 路径判断用 `win32.isAbsolute` 与文件系统查询；
- 启动走上面那条 WMI helper，回退到 detached spawn；
- 打开配置目录用 `Start-Process`，对一个目录调用会打开文件管理器；
- 图标提取用 PowerShell + `System.Drawing`：helper 把 PNG 写进私有临时目录，路径通过环境变量传入，
  宿主读回并校验 PNG 魔数；任何一步失败都答 `null`，成功时媒体类型是 `image/png`。

### macOS 实现

- 路径判断用 POSIX 规则；
- `isLaunchable` 接受存在的普通文件，或以 `.app` 结尾且存在的目录；
- `launch` 分两路（R03.4）：目标是 `.app` 套件时用 `open -a <套件> -- <工作区目录>` 交给
  LaunchServices；否则按可执行文件直接启动，argv 来自参数模板。两路都 `detached` 且不等待
  退出，关掉 DSH 后程序继续跑；
- 套件形态下参数模板不生效（R03.5）：保存不阻断，响应的 `argsIgnored: true` 与编辑界面里的
  一行提示说明它会忽略模板；
- `openConfig` 用 `open <目录>`；
- `extractProgramIcon` 只对套件工作（R03.9）：读 `Info.plist` 的 `CFBundleIconFile`
  （缺失时退 `CFBundleIconName`），定位 `Contents/Resources/<名>.icns`，取优先级最高的 PNG
  记录，媒体类型 `image/png`；套件结构异常、没有 PNG 记录都答 `null`。

### Linux 实现

- 路径判断用 POSIX 规则；
- `isLaunchable` 要求存在的普通文件且带可执行位（`accessSync(..., X_OK)`）；
- `launch`（R03.6）：目标是可执行文件时直接启动，工作目录为工作区目录；以 `.desktop` 结尾时
  先按 `TryExec`、缺省按 `Exec` 的首个 token 定位可执行文件（R03.7），再启动；`Exec` 里的
  字段码（`%f`、`%F`、`%u`）不转发，参数一律来自打开程序自己的模板；解析不出可执行文件即
  判为不可启动；
- `openConfig` 用 `xdg-open <目录>`；`DISPLAY` 与 `WAYLAND_DISPLAY` 都未设置时直接抛
  `PlatformUnsupportedError`，不发起调用（R03.13）；
- `extractProgramIcon` 只对 `.desktop` 提供（R03.10）：`Icon=` 是绝对路径时直接用，否则在
  `$XDG_DATA_HOME`、`$XDG_DATA_DIRS` 各自的 `icons/*/apps`、`scalable/apps` 与
  `/usr/share/pixmaps` 里找 `<名>.png` / `<名>.svg`，多命中取像素尺寸最大的；不做主题继承，
  不认 `xpm`。

可执行位检查、`.desktop` 解析、`Info.plist` 读取与图标文件系统都是平台适配器的注入点，
测试不需要真实的 POSIX 文件模式或 macOS 上的文件。

### 其他平台

除 `win32` / `darwin` / `linux` 外返回 `kind: 'unsupported'` 的实现：

- 路径检查照常，因为它们只是文件系统事实；
- `isLaunchable` 一律答 `false`：没有启动实现，就没有可启动的路径；
- `launch` 与 `openConfig` 抛 `PlatformUnsupportedError`，路由答 `501 unsupported`；
- `extractProgramIcon` 答 `null`，依赖它的图标来源直接落空，最终显示通用字形。

配置读取与设置页照常工作：不属于当前平台的打开程序在视图里标为不可用，入口隐藏，
配置其余部分照常加载。点开不可用的打开程序会得到失败弹窗。

### 不支持的能力

- URL scheme 形态的打开程序（`vscode://file/…` 之类）；
- 非 Windows 上提取 `.exe` 图标——该来源按「未配置」处理（R03.12），回退到程序图标；两者都取不到时
  路由答 `204`，界面落通用字形；
- 已安装应用的自动发现——目标路径要手填；
- Linux 的 freedesktop 图标主题继承（`index.theme`、主题优先级）与 `xpm`；
- macOS 可执行文件形态的应用图标——只有 `.app` 套件带图标；
- 原生文件选择器——目标与图标都是文本输入；
- 配置文件的导入与导出——配置段只有复制路径、打开配置文件目录、重新加载；
- 拖拽排序——只有上移与下移；
- 文件级打开——只打开会话与工作区目录，文件树与文档预览里的单个文件不接；
- 中英之外的界面语言。

## 打包与卸载

### package.json

`exports` 提供四个入口：

- `.` → `./dist/index.js`（Host）；
- `./client` → `./dist/client.js`（Client）；
- `./locale/*.json` → locale 文件；
- `./icon` → `./icon.svg`（插件图标）。

`files` 收录 `dist`、`locale`、`docs`、`icon.svg` 与 `cordis.patch.yml`，所以本文也会随包发布。

`dsh` 字段声明两件事：`bundle.patch` 指向 `cordis.patch.yml`；`client` 声明 `platform: web`、
`immediately: true`，并注入四个客户端包（context-menu、session、settings、locale）。

### cordis.patch.yml

补丁在宿主的插件表里插入一条记录，`id` 与 `name` 都是 `dsh-openers`，作为 Host 与 Client 的挂载点。

### 卸载

所有注册都挂在 `ctx.effect` 或 `ctx.slots.inject` 上，禁用或卸载插件时一起移除：

- Host：全部路由；
- Client：两个按钮槽、两个上下文菜单 target、插件自己的弹层、设置页段、失败弹窗 overlay、
  图标单元格；
- locale 字典、注入的 `<style>`，以及两个共享 store 的状态。

不需要额外的清理步骤，也不留后台进程。
