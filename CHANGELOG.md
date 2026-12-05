# 更新日志

本文件记录 WeKnoraApp 的所有重要变更。
格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.4.0] — 2026-12-05

### 新增

- **iOS 平台**。同一份 `src/` 业务代码，新增 `ios/` 原生壳（Capacitor 6.2.4，部署目标 iOS 14.0+）。
  - `npx cap add ios` 生成工程，Windows 上即可完成（`pod install` 由 CI 负责）
  - Bundle ID `com.weknora.app`，版本 `0.3.5 / build 10`（与 Android 对齐）
  - Info.plist 加 `UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace`（让「文件」App 能看到沙盒 Documents）
  - App 图标从 Android 的 `ic_launcher.png` 放大到 1024×1024 并去 alpha（iOS 图标不允许透明通道）
  - 新增 npm 脚本 `sync:ios` / `ios:open` / `ios:run`

- **无需 Mac、无需付费开发者账号即可装进 iPhone**。CI 额外产出一份**未签名 IPA**
  （`CODE_SIGNING_REQUIRED=NO`，arm64 真机架构，约 22MB）。在 Windows 上用
  [Sideloadly](https://sideloadly.io/) 填自己的免费 Apple ID 现场重签即可安装。
  免费账号限制：**7 天过期**、**最多 3 个自签 App**。详见 [docs/IOS-BUILD.md](docs/IOS-BUILD.md) 第 0 节。

- **GitHub Actions 自动构建**（`.github/workflows/ios-build.yml`，`macos-15` runner）。
  - 编译模拟器架构（`CODE_SIGNING_ALLOWED=NO`），**不需要任何证书**，用于抓工程级错误
  - 编译真机 arm64 架构并打包 **未签名 IPA**，供 Sideloadly 二次签名
  - 产物上传到 Actions Artifacts
  - 触发：手动 `gh workflow run ios-build.yml`，或打 `v*` tag
  - 文档见 [docs/IOS-BUILD.md](docs/IOS-BUILD.md)

### 说明

- iOS 版**不实现原生下载插件**：iOS 没有「公共下载目录」概念，下载走 JS 兜底
  （`fetch` → blob → base64）。**30MB+ 的文件会有内存风险**，这是有意取舍 ——
  Android 版的 `FileToolsPlugin.java`（552 行）依赖 `MediaStore`/`FileProvider`/`Intent`，无法平移。
- 服务端侧无需改动：已确认 `https://43.143.76.55:11443` 返回 `access-control-allow-origin: *`，
  SSE 流式经 Caddy 正常，WKWebView 与 Android WebView 共用同一套 `fetch` + `ReadableStream` 代码。

## [0.3.5] — 2026-12-05

### 修复

- **连上共享空间后看不到共享知识库（关键）**。知识库页以前只调 `GET /api/v1/knowledge-bases`，
  而 WeKnora 的语义是：**这个接口只返回「当前空间自己的库」**。组织（共享空间）分享过来的库
  走的是另一个接口 `GET /api/v1/shared-knowledge-bases`，旧版**从来没有请求过它** ——
  所以表现就是「只有我自己的知识库，共享空间里的一个都看不到」，与 API Key 权限无关。

  现在：知识库页并发拉两个接口，分成两块展示 ——

  ```
  我的知识库     ← /knowledge-bases
  共享空间       ← /shared-knowledge-bases（按组织名分组，卡片标「只读 / 可编辑」）
  ```

  共享库卡片是虚线边框 + 🔗 图标 + 「来自共享空间：<组织名>」，避免和自己的库混在一起。
  没加入任何组织时会明确提示「你还没有加入任何共享空间」，而不是静默少一块。

  容错：`/shared-knowledge-bases` 返回 403/404（老服务端、Key 权限不足）时只降级为空，
  不会把整个知识库页拖黑；「我的知识库」照常显示。

- **共享库的文件「点了下载必定失败」**。共享库在服务端是跨空间只读：`GET /knowledge/{id}/download`
  绑定的是 `Contributor + KBAccessWrite`（写权限），共享过来的 viewer 身份**必然 403**
  （实测服务端返回 `403 resource not found`）。旧版会把这个 403 原样抛给用户。
  现在：在共享库里点下载会直接给出可解释的提示（「共享知识库为只读，服务端不允许下载原文件」），
  不再发无效请求。预览、文件列表、文件详情在共享库上仍然可用（实测 200）。

### 其它

- `weknora-client.ts` 新增 `listSharedKnowledgeBases()` / `listOrganizations()` / `listAllKnowledgeBases()`，
  `KnowledgeBase` 类型补充 `shared / org_name / permission / share_id / source_tenant_id` 等共享字段。

## [0.3.4] — 2026-10-11

### 修复

- **下载失败的原因看不见（关键）**。详情页提示原本一律 **3 秒后自动消失**，
  而 v0.3.3 起下载失败会把服务端返回的整段 JSON 原样带回来，又长又来不及看，
  用户感受就是「点了下载，闪一下就没了，也不知道为什么」。

  现在：错误与最终结果改为**粘性提示，不再自动消失**（切换文件或重新下载时才清），
  并把服务端 JSON 解析成一句人话，例如：

  ```
  之前：❌ 下载失败：服务端返回 HTTP 500：{"error":{"code":1007,
        "details":"resource not found","message":"Failed to retrieve file"},"success":false}
        （3 秒后消失）

  现在：❌ 下载失败：服务端返回 HTTP 500：Failed to retrieve file / resource not found
        （一直留在页面上）
  ```

- 成功提示同样改为粘性（`✅ 已下载到「下载/WeKnora」(79.0 KB)`），
  让用户能看清文件到底存到哪了。粘性提示带边框与换行样式，与过程中的进度文案区分开。

> 说明：本版本只修复「原因不可见」。若某文件在服务端已丢失原始文件
> （下载接口返回 `resource not found`），App 侧无法修复，需在服务端处理。

## [0.3.3] — 2026-10-11

### 修复

- **知识库大文件下载失败（关键）**。旧实现把整个文件 `fetch` 成 blob、再转成
  base64、最后经 Capacitor 桥交给原生插件写盘。数据量因此放大到约 1.33 倍，
  而且同一份内容会同时存在于 JS 堆、桥接字符串和 native 堆里 —— 知识库里
  30MB 以上的 PDF/epub（清单里有 32.0MB、31.1MB、25.6MB 等多个）会 OOM
  或长时间卡死，表现为「点了下载没反应/失败」。

  现在改为**原生流式下载**：新增 `FileTools.downloadToDownloads`，由 Java 侧
  直接发起 HTTP GET 并边收边写进 MediaStore，内存占用固定为 64KB 缓冲，
  全程不经过 JS、不经过 base64。浏览器调试环境仍自动回退到原来的
  `fetch + base64` 路径。

- **下载失败原因不再被吞掉**。原生下载把服务端的真实错误原样抛出，例如
  「服务端返回 HTTP 500：{"error":{"code":1007,"details":"resource not found"}}」，
  而不是笼统的「下载失败」。（本机实测：NAS 上有 16 个知识条目的原始文件
  在服务端已不存在，属于后端数据问题，App 侧无法修复，但至少能显示出真正原因。）

### 新增

- **下载进度显示**。原生下载通过 `downloadProgress` 事件回报字节数，详情页
  显示「正在下载… 45%（14.2 MB / 31.1 MB）」，避免大文件下载时看起来像卡死。

## [0.3.2] — 2026-09-24

### 修复

- **会话置顶后无法取消置顶（关键）**。根因在后端的接口语义：`POST /api/v1/sessions/{id}/pin`
  是**幂等置顶**，实测连调两次都返回 `{is_pinned:true}`，会话始终处于置顶状态。
  而 App 无论当前是否已置顶都只调这一个接口，所以**一旦置顶就再也取消不掉**。

  取消置顶必须走 **`DELETE /api/v1/sessions/{id}/pin`**（实测返回
  `{is_pinned:false}`，会话确实变回未置顶）。

  顺带排除掉的写法：`PUT /sessions/{id}` 带 `is_pinned:false` 返回 200 但字段被**忽略**；
  `PATCH` 该路径直接 404。

  现在 `src/lib/weknora-client.ts` 增加 `unpinSession()`（走 DELETE）；侧边栏按当前
  状态分派「置顶 / 取消置顶」，并做乐观更新（失败回滚），按钮 tooltip 也随状态变化。

### 新增

- **回答一键复制**。每条 assistant 回答下方增加「📋 复制」按钮，复制成功后短暂变为
  「✓ 已复制」（1.8 秒）。优先使用 Clipboard API；不可用或被拒时回退到隐藏
  textarea + `document.execCommand('copy')`，保证老 WebView 也能复制。

## [0.3.1] — 2026-09-23

### 新增

- **侧边栏会话分组可折叠**。「📌 已置顶」与「近期」两个分组标题现在可点击折叠，
  右侧显示条数，折叠状态持久化（`localStorage` 的 `weknora-sidebar-collapsed`）。
  会话很多时可以一键把列表收短，底部入口不用再靠删会话才能露出来。

- **设置页：命名连接，一键切换**。原先「连接 WeKnora」只有一对 baseUrl / API Key
  输入框，换一台服务器就得把地址和密钥重新敲一遍。现在：

  - 增加**连接名称**字段；点💾保存即把当前表单登记为一条命名连接
  - 新增「已保存的连接」列表，点任意一行即**切换**（写入该连接的 baseUrl / apiKey /
    默认 Agent），当前生效的显示「使用中」徽标
  - 每条连接可**编辑 / 删除**；「＋新建」清空表单另存一条
  - 首次升级会自动把现有配置登记成一条连接，列表不会一开始就是空的
  - 切换后如果**服务器地址真的变了**才重置当前会话（不同服务器上的会话互不相通）；
    同一台服务器上多条命名连接之间切换不会丢掉当前会话

  实现见 `src/lib/connections.ts`：App 其余部分仍然只读 `weknora-settings`，
  连接只是它的「配置档案」，因此不需要改动调用方。

### 修复

- **会话增多后，抽屉底部「知识库 / 设置」看不见（关键）**。根因是 **`.wrap` 与
  `.list` 两个类只写在 `sidebar.ts` 的 `UNUSED_styles` 里** —— 该组件用的是
  Light DOM，那段 shadow 样式**完全不生效**，而全局 `styles.css` 里又没有它们。

  于是 `.wrap` 不是 flex 容器、`.list` 也没有 `overflow-y: auto`：会话列表**没有
  滚动容器、无限向下撑开**，把 `.footer` 挤出抽屉，再被 `ll-sidebar` 的
  `overflow: hidden` 直接裁掉。用户看到的就是「会话一多，底部两个入口就没了，
  只能删会话才能露出来」。

  现在把缺失的规则补进全局（并限定在 `ll-sidebar` 内，避免 `.wrap` / `.list`
  这种通用类名影响别处），同时给顶部与底部部件加 `flex-shrink: 0`，保证永不被挤压。

  真机验证（注入 40 个会话复现）：列表 `overflow-y: auto`、可视 600px / 内容 2588px
  可滚动；把列表滚到底部时底部按钮位置纹丝不动（`bottom: 797` 不变，仍在可视区内）；
  折叠「近期」后条目 40 → 3、内容高度 2588 → 600，底部按钮仍可见。

## [0.3.0] — 2026-09-23

### 新增

- **一个会话固定一个 Agent**。此前 Agent 是全局单值（`weknora-settings.defaultAgentId`），
  改一次会影响所有会话，也没法让 A 会话用「维基问答」、B 会话用「数据分析师」。

  实现前先探测了后端：`POST /api/v1/sessions` 带 `agent_id` 会被**丢弃**，读回来也没有
  该字段 —— 后端并不保存「会话 ↔ agent」的绑定。所以绑定只能记在客户端
  （`localStorage` 的 `weknora-session-agents`，见 `src/lib/session-agent.ts`）：

  | 场景 | 行为 |
  |---|---|
  | 新建会话 | 绑定当时的 Default Agent |
  | 会话内切换 | 只影响该会话，**不动全局默认值** |
  | 升级前的老会话 | 无记录，回落到 Default Agent（行为不变） |
  | 删除会话 | 同时清掉绑定 |

  顶部 Agent 选择器改为会话感知，并且**有会话时也会显示** —— 原先它的渲染条件是
  `!sessionId && page==='chat'`，而进入 Chat 会自动建会话，等于这个控件从不出现。
  会话列表现在也显示每个会话绑定的 agent 名。

- **端侧 Rerank 真正可用**：模型与 ONNX Runtime 的 wasm 随 APK 内置
  （源在 `public/` 下，约 32MB），由 WebView 同源加载 —— 不涉及 CORS、不需要网络、断网可用。

### 修复

- **App 连不上 NAS（cleartext 被系统拦掉）**。`network_security_config.xml` 里的
  `<base-config cleartextTrafficPermitted="false">` 会把**所有不在白名单里的 http 地址**
  拦掉，而本 App 的 `baseUrl` 是用户在设置页自填的自托管地址（公网 http 域名，或
  任意内网 IP:端口），白名单覆盖不到。表现为**立即失败（实测 8ms）**的 `Failed to fetch`。

  而且 `networkSecurityConfig` 的优先级**高于** manifest 里的
  `android:usesCleartextTraffic="true"`，后者形同虚设。

  诊断特征很好认：**`http` 全挂、`https` 正常、`http://localhost` 正常**。
  （另外 `<domain>` 不支持网段 —— 写 `192.168.0.0` 只匹配字面量主机，不代表
  `192.168.0.0/24`，所以「放行任意内网地址」用白名单表达不出来。）

  现在改为 `base-config cleartextTrafficPermitted="true"`：自托管客户端的地址无法
  预先枚举，只能整体允许 cleartext；HTTPS 不受影响（系统证书照旧）。

- **Rerank 从未执行过（关键）**。`maybeRerankInPlace` 用
  `snapshot.references.slice(prev.references.length)` 取「本回合新增的引用」，
  但 `snapshot` 是对 `prev` 的**浅拷贝**，两者 `references` 是同一个数组，
  于是 `slice(len)` 恒为 `[]`，函数每次都在第一行 `return`。
  后果是既不加载模型、也不走 BM25、界面上什么都不显示 —— 开关打开了但完全没有效果。
  现在改为对流结束后的引用全集做精排。

- **Rerank 会擦掉错误提示**。原实现挂在 `answer.done` 上，而该事件之后还有 600ms
  宽限期可能再来一条 `error`；rerank 异步完成后用旧快照整体回填，会把刚写上去的错误
  文案覆盖掉（等于把 v0.2.0 的修复又抵消回去）。现在改为在**整条流结束**后执行，
  回填时重新取当前气泡，只覆盖 `references` / `rerankStats`。

- **Rerank 档位不可见**。原先界面只显示裸的 `level` 字符串；现在翻译为
  `🎯 神经网络精排` / `🎯 关键词精排(BM25)` / `🎯 未精排`，原始值放在 `title` 里。

- **模型来源全部改为本地**。`env.remoteHost` 默认是 huggingface.co（目标网络不可达），
  `env.backends.onnx.wasm.wasmPaths` 默认是 jsdelivr CDN（不可控）。两者现在都指向
  内置资源，`allowRemoteModels` 关掉，杜绝任何外呼。

- **`open-page` 事件在顶栏区域被丢弃**。`@open-page` 原先只挂在 `<ll-sidebar>` 上，
  而 `<ll-agent-selector>` 不在 sidebar 子树里，它派发的事件冒泡到 `ll-app` 就没人接，
  导致「管理所有 Agent」点了没有任何反应、`page === 'agents'` 永远无法到达。
  现在监听器挂在 `ll-app`，可接住任何后代派发的 `open-page`；侧边栏两个按钮的派发
  补上了 `bubbles: true`（否则监听器一挪走它们就会失效）。

- **命中缓存时报错档位**。LRU 缓存命中时硬编码了 `level: 'bm25-rescore'`（原注释写作
  「缓存命中不区分级别」），于是**神经网络精排的结果，第二次问同一个问题时会在界面上
  显示成「关键词精排(BM25)」** —— 给出的是假信息。现在缓存里连档位与原始耗时一起存，
  命中时如实返回（并带 `cacheHit: true`）。

- **长回合被 25 秒空闲超时中途掐断（关键）**。WeKnora 是 ReAct 式多轮 agent，一次提问
  会跑 4~5 个 iteration，而**每个 iteration 之间的 LLM 调用期间 SSE 完全静默** ——
  真机实测到 **73~74 秒**的静默间隔。而客户端的空闲兜底超时是 25s，于是在完全正常的
  回合里中途 abort：用户看到「正在搜索」，然后答案只有开头几十个字；又因为已经收到过
  答案内容（`sawAnswer = true`），连既有的错误提示都不会显示，完全无从判断发生了什么。

  这就是「问了密码学历史，说要搜索然后没有回答」的真正原因。**服务端其实把答案完整
  落库了**：实测客户端只收到 65 字，服务端存了 6574 字。

  修法：空闲兜底超时 25s → **180s**（真正的断线由 fetch 自己抛错并立即结束，不走这条
  兜底路径，所以只需覆盖「连接还开着但服务端迟迟没有数据」）；流结束时把
  `sawAnswer` / `sawTerminal` 一并回调给上层，让调用方能判断「这次算不算完整」。

  验证：用注入的假 SSE（静默 35s）确定性复现 —— 修复前 25.9s 触发 `idle-timeout`
  并中止，修复后在 35.8s 拿到答案、`server-closed` 正常收尾。

- **流被中断时回答只显示半截，且没有任何说明**。现在流结束时若没收到终止事件
  （`complete` / `answer.done`），会：
  1. 在气泡下方提示「⚠️ 流式连接中断，回答可能不完整」；
  2. 后台轮询 `/messages/load` 把服务端已落库的完整答案取回来，成功则替换内容、
     清除提示，并弹「已从服务端取回完整回答」。

  依据：服务端是「先建 assistant 消息行、边生成边更新」，客户端中断不影响它最后落库。
  验证：把气泡截成 40 字模拟中断后，**3.3 秒**内恢复成服务端的 3515 字原文。

- **真实错误被兜底文案覆盖（关键）**。`finish()` 里那句「服务端没有返回任何内容
  （通常是模型额度不足或后端异常）」会在**已经报过真实错误之后**再报一次，把 catch
  里刚设好的错误信息盖掉 —— 用户看到的永远是这句通用文案，真凶被吞掉。

  实测踩到的例子：「关闭联网 → 提示服务端没有返回任何内容」，真实原因是
  `TypeError: Failed to fetch` —— 请求在**连接层**就失败了，**根本没到服务端**
  （服务端消息表里没有这一次的任何记录，可直接证实）。所以这个提示在误导方向。

  顺带确认：**开关本身是好的**，抓到的请求体确实带了 `"web_search_enabled": false`。

  现在：报过真实错误就不再走通用兜底；并把 fetch 层的网络错误翻译成可执行的提示
  （「连不上 WeKnora 服务端（请求没发出去）…」），不再冒充「服务端没返回内容」。

- **网络层失败（一个字都没收到）自动重试一次**。这类请求根本没到服务端，重试是
  安全且有效的：失败后 1.5 秒自动重发，成功则清掉错误提示；**只重试一次**，
  避免把偶发失败放大成循环。

  验证（注入 mock fetch，零额度）：让第一次抛 `Failed to fetch`、第二次返回正常 SSE
  → 自动重试后拿到答案且无错误；持续失败 → 恰好 2 次尝试 + 显示真实原因。

- **（本次自查发现）「从服务端取回答案」会跨轮拿错**。`reconcileFromServer` 原先取
  「会话里最新一条 assistant 消息」；若这一轮的请求压根没到服务端，那条其实是
  **上一轮**的答案，会被填进新气泡。现在按 `assistant_message_id` 绑定，退一步用
  `created_at` 限定在本轮之后；本轮在服务端没有任何记录时直接放弃，不乱动气泡。

  验证：未绑定 → 16 秒后停在截断状态，未被旧答案污染；正确绑定 → 3.2 秒恢复成
  服务端原文。

- **实时内容与「重开会话后」的内容不一致**。流式过程中，工具调用之间的**过程口述**
  （「我来检索一下…让我再深入阅读某某章节…」）是当 `answer` 事件发出来的，客户端
  会把它一起渲染进答案；而服务端只保存**最后一个 iteration 的输出**（前面的口述落在
  `agent_steps.thought` 里）。真机实测：同一轮回答，实时显示 6715 字，重开会话后
  变成 6520 字 —— 开头那 195 字口述凭空消失。

  现在收到 `tool_call` 时，把当前累积的正文从 `content` 移到 `thinking` 区：既保留
  （用户仍看得到 agent 的进度），又不再混进答案。

  验证：用真机上那段真实的 195 字口述 + 服务端真实的 6520 字答案重放该结构 →
  回合结束后气泡正文与服务端**逐字一致**（`byteIdenticalToServer: true`），
  口述落在 `thinking` 里。

- 补一条兜底：回合**干净结束**但气泡里没留下正文时（例如最后一个 iteration 只发了
  工具调用），也会去服务端取一次内容。

### 工具

- **`npm run verify:rerank`**：真机自检，一条命令给出 PASS / FAIL。
  往聊天页注入一组判别性候选（其中「语义相关但字面无重合」的一条**故意放在第 2 位**），
  直接调用精排逻辑，断言 6 项：档位是 `cross-encoder`、分数互不相同、语义那条升到第 1、
  无关条目排最后、本次是全新推理而非缓存命中、未覆盖消息正文。
  不需要提问、不消耗模型额度；候选 id 带随机后缀以绕过缓存，强制真实推理。
  这个脚本上线当天就抓出了上面那条「命中缓存报错档位」的 bug。

### 说明

- 端侧模型约 32MB，**不进 git**（`.gitignore` 排除 `public/models/`、`public/ort/`）。
  由 `npm run fetch-model` 补齐，并已接入 `npm run build`，clone 后首次构建会自动下载；
  脚本幂等，文件齐全时不会重复下载。可用 `WEKNORA_MODEL_MIRROR` 指定镜像。

## [0.2.2] — 2026-09-13

### 修复

- **设置页关于区域显示旧版本号 0.2.0**（v0.2.1 的 APK 里也错）。根因是
  `settings-page.ts` 里硬编码了字符串 `"WeKnora Android Client v0.2.0"`，
  跟 `package.json` 是两份独立维护的版本号，升版本时漏改。

  现在通过 Vite 的 `define` 在构建期把 `package.json.version` 替换成 `__APP_VERSION__`
  注入到 bundle（声明见 `src/env.d.ts`），后续升版本只改一处。

## [0.2.1] — 2026-09-13

### 新增

- **拦截 Android 返回手势**（引入 `@capacitor/app`）。此前没有任何返回键监听，
  左滑返回 / 返回键会直接把 Activity 切到桌面，看起来就是「App 被退了」。

  返回层级（刻意避免「Chat 页开抽屉、抽屉又被返回关掉」的死循环）：

  1. 非 Chat 页（设置 / 知识库 / Agent 管理）→ 回到 Chat
  2. 抽屉是用户点 ☰ 手动打开的 → 关掉抽屉
  3. Chat 页且抽屉关着 → 打开抽屉
  4. 抽屉是由返回键打开的 → 进入退出流程

  退出用「2 秒内再按一次」防误触，只弹提示不退出。

### 修复

- **左滑返回直接退出 App**。根因是缺少返回键监听；另外要注意
  `@capacitor/app` 的 `OnBackPressedCallback` 一旦加载就**始终吞掉**返回事件，
  没有注册 `backButton` 监听时只会 `webView.goBack()`（单页应用里等于没反应），
  退出必须显式调 `App.exitApp()`。

## [0.2.0] — 2026-09-12

### 新增

- **图标「V6B 绿色森林」**：两个错位圆角方框（白色 `#F8F7FC`）+ 三段绿渐变底
  （`#2D5A3D → #4D7D60 → #3A6849`）+ 顶部光晕 + 纸纹质感。
- **配套启动屏**：`layer-list`（绿渐变底 + 径向光晕 + 居中矢量图形），替换掉
  Capacitor 默认的 `splash.png`。
- `values-v31/styles.xml`：对齐 Android 12+ 系统启动画面底色与图标。
- 根 `.gitignore` 补强：签名文件（`*.jks` / `*.keystore`）、`google-services.json`、
  IDE 目录等一律不入库。

### 修复

- **SSE 终止判定顺序错误（关键）**：WeKnora 出错时的事件顺序是
  `agent_query → complete → error → error`，`complete` 比 `error` 早约 1ms。
  原实现把 `complete` 判定放在最前，收到即 `abort()`，导致后面的错误永远读不到，
  用户只看到一个**空白气泡**。
  现在 `complete` 留 600ms 宽限期等 `error`，且 `error` 判定优先于 `complete`。
- **静默失败兜底**：整条流既没有答案内容也没有 `error` 时，主动回调 `onError`，
  不再无声无息地结束。
- **错误重复渲染**：服务端同一批会重复发多条 `error`，现在每个气泡只渲染第一条。
- **错误不可读**：把技术性错误（`LLM call failed: ... status code: 429 ...`）
  翻译成用户能懂的一句话，并覆盖 401 / 403 / 404 / 5xx / 超时等情况。
- **历史空白气泡**：后端出错时会落库一条 `content: ""` 的 assistant 消息
  （`is_completed: true`），重新加载历史时现在会显示占位说明而不是空白。
- **自适应图标引用不存在的资源**：`mipmap-anydpi-v26/ic_launcher.xml` 指向了
  不存在的 `@drawable/ic_launcher_background_gradient`，导致 AAPT 编译直接失败。

## [0.1.0] — 2026-09-11

### 新增

- 项目初始化：**Capacitor 6 + Lit 3 + TypeScript + Vite 5**，Android Gradle 8.2.1 / AGP 8.2.1。
- 五项核心需求落地：Agent 联网搜索、Agent 推理、上下文记忆、多轮对话、多会话保存。
- 流式 SSE 渲染：`answer` / `thinking` / `tool_call` / `tool_result` / `references` /
  `session_title` / `complete` / `error` 八种事件。
- 会话管理页：列表、置顶、删除、搜索；进入时恢复上次会话而非新建。
- Agent 列表页 + 默认 Agent 选择。
- 知识库页：KB 浏览、文件列表、URL 导入。
- **文件下载闭环**（原生插件 `FileToolsPlugin`）：
  - 保存到公共目录 `Download/WeKnora/`（API 29+ 走 MediaStore，免权限）
  - 「打开」「分享」「文件管理」四个动作，文件管理直达 `Download/WeKnora`
  - 下载状态指示灯（绿灯=已下载 / 灰灯=未下载 / 琥珀脉冲=下载中）
- **端侧 Rerank**（借鉴 leoliao-app V36.2）：cross-encoder
  （`Xenova/ms-marco-MiniLM-L-6-v2`）→ BM25 重排 → 直通，三级降级 + LRU 缓存。
- 主题系统：6 套预设（默认深色 / 白色 / 羊皮纸 / 护眼绿 / 夜色 / 暗紫）。
- Settings 页：`baseUrl` / `apiKey` / 默认 Agent / 联网开关 + 连接自检。

### 踩坑记录

开发过程中解决的关键问题，已整理进 `README.md` 的「已知踩坑」章节：

- **Lit 必须用 Light DOM**（`createRenderRoot() { return this; }`），否则全局
  `styles.css` 全部失效，页面无样式。
- **Capacitor `androidScheme: 'http'`**：否则 HTTPS 页面请求 HTTP 后端触发
  Mixed Content 拦截。
- **不能启用 `CapacitorHttp`**：它会缓冲 `fetch` 响应，直接破坏 SSE 流式输出。
- **响应解包不能用「键数量启发式」**：`/messages/load`（2 键）和 `/agents`（3 键）
  会被误判解包，导致消息和 Agent 列表恒为空，必须显式 `unwrap()`。
- **WeKnora 的 SSE 发完终止事件后不会主动关闭连接**，不能只依赖 `reader.read()` 的 `done`。
- **华为设备 WebView 数据在 `app_hws_webview`**（不是 `app_webview`）。
- **`drawable-v24/` 里的旧 `ic_launcher_foreground.xml` 会遮蔽 `drawable/`**，
  API 24+ 上换图标不生效，必须删掉。
