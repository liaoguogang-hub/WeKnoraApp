# iOS 构建与安装指南

> WeKnora 客户端的 iOS 版与 Android 版**共用同一份 `src/`**（Capacitor + Lit + TypeScript），
> 差别只在原生壳。业务代码零改动，iOS 只是多一个 `ios/` 工程。

---

## 0. 没有 Mac 也能装进 iPhone（推荐路径）

**不需要 Mac，也不需要 $99 开发者账号**。整条链路是：

```
GitHub Actions (macOS runner)  →  未签名 .ipa  →  你的 Windows  →  Sideloadly  →  iPhone
                                        ↑
                             你用自己的 Apple ID（免费即可）现场重签
```

### 步骤

**① 触发 CI，拿到 `.ipa`**

```bash
cd D:\WeKnoraApp
gh workflow run ios-build.yml
gh run watch                       # 等它跑完（约 8-10 分钟）
```

或直接在浏览器打开 <https://github.com/liaoguogang-hub/WeKnoraApp/actions>，
点最新一次 `iOS Build` → 页面底部 **Artifacts** → 下载 `WeKnora-iOS-App.zip`。

解压后里面有：

```
WeKnora-unsigned.ipa                 ← 这个装手机
DD-Device/.../App.app                ← 同一个包，目录形式
DerivedData/.../App.app              ← 模拟器版（只能 Mac 上跑）
```

**② Windows 上准备签名工具**

装 [Sideloadly](https://sideloadly.io/)（免费，Windows/Mac 都有）。
同时装 **Apple Devices**（微软商店）或 iTunes —— 它提供 Sideloadly 需要的 `usbmuxd` 驱动。

**③ 手机连电脑，签名安装**

1. iPhone 插上 USB，解锁，点「信任此电脑」
2. 打开 Sideloadly：
   - **IPA** 选 `WeKnora-unsigned.ipa`
   - **Apple ID** 填你自己的 Apple ID（免费账号即可）
   - 点 **Start**
3. Sideloadly 会让你输 Apple ID 密码（**它只在本地签名，不会上传账号**）
4. 装完后在手机上：**设置 → 通用 → VPN与设备管理 → 开发者App → 信任**
5. 回到桌面，WeKnora 图标就能打开了

### ⚠️ 免费账号的两个限制

| 限制 | 说明 |
|---|---|
| **7 天过期** | 免费 Apple ID 签的 App 只能活 7 天，到期打不开。重新用 Sideloadly 装一次即可（不用重新下载 ipa） |
| **最多 3 个 App** | 同一个免费 Apple ID 同时最多签名 3 个自签 App |

> 想长期使用就买 Apple Developer Program（$99/年），签名有效期 1 年，
> 还能走 **TestFlight** 分发（见 §4）。

---

## 1. 现状

| 项 | 值 |
|---|---|
| Capacitor | 6.2.2（core / cli），iOS 平台 6.2.4 |
| 部署目标 | iOS 14.0+ |
| Bundle ID | `com.weknora.app` |
| 版本号 | `MARKETING_VERSION = 0.3.5` / `CURRENT_PROJECT_VERSION = 10`（与 Android 对齐） |
| 构建机 | GitHub Actions `macos-15` runner |

---

## 2. 本地准备（Windows 也能做）

```powershell
cd D:\WeKnoraApp
npm install
npx cap add ios        # 生成 ios/ 工程（纯文本，Windows 上完全可行）
npm run sync:ios       # 构建 web + 同步到 ios
```

> `npx cap add ios` 会打印 `Skipping pod install because CocoaPods is not installed` ——
> **这是正常的**。`pod install` 必须在 macOS 上跑，由 GitHub Actions 负责。

---

## 3. GitHub Actions 自动构建

工作流文件：`.github/workflows/ios-build.yml`

### 触发方式

```bash
# 手动触发
gh workflow run ios-build.yml

# 打 tag 触发（发版）
git tag -a v0.4.0 -m "v0.4.0" && git push origin v0.4.0
```

### 它做了什么

1. `npm ci` → `npm run fetch-model`（拉端侧 rerank 模型，23MB ONNX + wasm，**不入库**）
2. `npm run build` → `npx cap sync ios` → `pod install`
3. **编译模拟器架构**（`generic/platform=iOS Simulator`）—— 抓工程级错误（pbxproj 配置、Swift 编译、Pod 链接）
4. **编译真机 arm64 架构 + 打包未签名 IPA**（`CODE_SIGNING_REQUIRED=NO`）
   → 产物 `WeKnora-unsigned.ipa`（约 22MB），供 Sideloadly 二次签名
5. 上传全部产物到 Actions Artifacts

---

## 4. 上架 App Store / TestFlight（需要 $99 账号）

### 4.1 一次性配置

在 App Store Connect → **Users and Access → Integrations → App Store Connect API**：
创建 API Key，记下 **Issuer ID** / **Key ID**，下载 `.p8` 私钥（只给一次）。

配合 Apple Developer 证书（`.p12`）与描述文件（`.mobileprovision`），
把它们配成 GitHub Secrets，CI 就能直接出签名包并上传 TestFlight：

| Secret | 内容 |
|---|---|
| `APPLE_CERTIFICATE` | `.p12` 的 base64 |
| `APPLE_CERTIFICATE_PASSWORD` | `.p12` 密码 |
| `APPLE_PROVISIONING_PROFILE` | `.mobileprovision` 的 base64 |
| `APPLE_TEAM_ID` | 10 位 Team ID |
| `ASC_KEY_ID` / `ASC_ISSUER_ID` / `ASC_PRIVATE_KEY` | 上传 TestFlight 用 |

### 4.2 TestFlight 的好处

- 无需数据线、无需 Sideloadly，手机装 TestFlight App 收邀请即可
- 签名有效期 **90 天**/构建，且不需要 7 天重签
- Beta 审核比正式上架宽松

---

## 5. iOS 与 Android 的差异（已处理的 / 需要知道的）

### 5.1 已处理

- **部署目标** 提到 14.0
- **`UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace`** 已加进 Info.plist
- **App 图标**：从 Android 的 `ic_launcher.png` 放大到 1024×1024 并去 alpha
- **端侧 Rerank 模型**照常打进包（WebAssembly，iOS 上同样可用）

### 5.2 需要知道

| 差异 | 说明 |
|---|---|
| **没有「公共下载目录」** | iOS 无此概念。Android 版用 `FileToolsPlugin.java`（552 行）写公共下载目录，iOS 版**不做**原生下载插件，走 JS 兜底：`fetch` → blob → base64。**大文件（30MB+）会吃内存** |
| **没有「用其他应用打开」** | iOS 上文件分享用 `@capacitor/share`（已装，跨平台可用） |
| **ATS** | iOS 默认禁明文 HTTP。服务器是 `https://43.143.76.55:11443`（ACME 证书），**不需要 ATS 例外** |
| **CORS** | 服务端返回 `access-control-allow-origin: *`，跨源请求没问题 |
| **SSE 流式** | WKWebView 支持 `fetch` + `ReadableStream`，与 Android 同一套代码 |
| **API Key 存储** | 仍明文在 WebView 的 localStorage（与 Android 一致） |

---

## 6. 已知待办

- [ ] **对话时选知识库**：`knowledge_base_ids` 一直为空（靠服务端默认）。共享空间的知识库虽然列表可见，对话时并未真正引用
- [ ] 原生下载插件（iOS 版走 JS 兜底，大文件有内存风险）
- [ ] iPad 布局适配
- [ ] App Store 素材（截图、描述、隐私清单）

---

## 7. 常见坑

1. **`pod install` 必须在 macOS 上跑**。Windows 上 `npx cap add ios` 会跳过它，属正常。
2. **必须打开 `App.xcworkspace`**，不是 `App.xcodeproj`。前者含 Pods 引用。
3. **Sideloadly 报 "device not found"**：装 Apple Devices（微软商店）或 iTunes 补驱动，然后重插 USB。
4. **装上后打不开、提示"未受信任"**：设置 → 通用 → VPN与设备管理 → 信任你的 Apple ID。
5. **Sideloadly 报 "Provisioning profile doesn't include signing certificate"**：免费账号只能签 3 个 App，删掉旧的再试。
6. **`npm run fetch-model` 依赖 hf-mirror.com 可达**。真机实测 huggingface.co 不可达。
