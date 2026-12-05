# iOS 构建指南（GitHub Actions）

> WeKnora 客户端的 iOS 版与 Android 版**共用同一份 `src/`**（Capacitor + Lit + TypeScript），
> 差别只在原生壳。业务代码零改动，iOS 只是多一个 `ios/` 工程。

---

## 1. 现状

| 项 | 值 |
|---|---|
| Capacitor | 6.2.2（core / cli），iOS 平台 6.2.4 |
| 部署目标 | iOS 14.0+ |
| Bundle ID | `com.weknora.app` |
| 版本号 | `MARKETING_VERSION = 0.3.5` / `CURRENT_PROJECT_VERSION = 10`（与 Android 对齐） |
| 构建机 | GitHub Actions `macos-14` runner |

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
3. `xcodebuild` 编译**模拟器架构**（`generic/platform=iOS Simulator`，`CODE_SIGNING_ALLOWED=NO`）
   —— 不需要任何证书，永远能跑通，用来抓工程级错误（pbxproj 配置错、Swift 编译错、Pod 链接错）
4. 上传 `App.app` 到 Actions Artifacts

**产物下载**：Actions 页面 → 该次 run → Artifacts → `WeKnora-iOS-App` → 解压得到 `App.app`。
`App.app` 是模拟器版本，**装不进真机**，但可以在 Mac 上用 `xcrun simctl` 跑起来验证界面。

---

## 4. 装到真机 / 上架（需要 Apple 开发者账号）

### 4.1 账号

- [Apple Developer Program](https://developer.apple.com/programs/) 个人或公司账号，**$99/年**
- 免费账号只能跑 Xcode 本地模拟器，不能签名分发

### 4.2 一次性配置

在 Xcode 里（`npx cap open ios`）：

1. **Signing & Capabilities** → 选 Team（你的 Apple ID 即可）
2. **Bundle Identifier** 确认 `com.weknora.app`；若已被占用改成 `com.leoliao.weknora`
3. **iCloud → Certificates** 里创建 **Apple Distribution** 证书（描述文件用 Xcode 自动管理最省事）

### 4.3 在 Mac 上直接出包

```bash
cd D:\WeKnoraApp
npm run sync:ios
cd ios/App
pod install
open App.xcworkspace      # 必须是 .xcworkspace，不是 .xcodeproj
# Xcode → Product → Archive → Distribute App → Ad Hoc（内部测试）或 App Store Connect
```

### 4.4 用命令行出 ipa（可选）

```bash
xcodebuild -workspace App.xcworkspace -scheme App -configuration Release \
  -archivePath App.xcarchive -allowProvisioningUpdates archive

xcodebuild -exportArchive -archivePath App.xcarchive \
  -exportOptionsPlist ExportOptions.plist -exportPath ipa/
```

---

## 5. iOS 与 Android 的差异（已处理的 / 需要知道的）

### 5.1 已处理

- **部署目标** 提到 14.0（Capacitor 7 要求 14+，先一步到位）
- **`UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace`** 已加进 Info.plist，
  这样 iOS 的「文件」App 能看到 App 的 Documents 目录
- **App 图标**：从 Android 的 `ic_launcher.png` 放大到 1024×1024 并去 alpha（iOS 图标不能有透明通道）
- **端侧 Rerank 模型**照常打进包（WebAssembly，iOS 上同样可用）

### 5.2 需要知道

| 差异 | 说明 |
|---|---|
| **没有「公共下载目录」** | iOS 无此概念。Android 版用 `FileToolsPlugin.java`（552 行）写公共下载目录，iOS 版**不做**原生下载插件（按你的要求），走 JS 兜底：`fetch` → blob → base64。**大文件（30MB+）会吃内存**，这是已知取舍 |
| **没有「用其他应用打开」** | iOS 上文件分享用 `@capacitor/share`（已装，跨平台可用） |
| **ATS** | iOS 默认禁明文 HTTP。你们的服务器是 `https://43.143.76.55:11443`（Caddy 自动续签的 ACME 短周期证书），**不需要开 ATS 例外** |
| **CORS** | 服务端已确认返回 `access-control-allow-origin: *`，WebView 跨源请求没问题 |
| **SSE 流式** | iOS 用 WKWebView（Android 是 WebView）。服务端流式已验证正常，WKWebView 支持 `fetch` + `ReadableStream`，与 Android 同一套代码 |
| **API Key 存储** | 仍明文在 WebView 的 localStorage（与 Android 一致）。iOS 上 App 沙盒受系统保护，风险等级与 Android 相同 |

---

## 6. 已知待办

- [ ] **对话时选知识库**：`knowledge_base_ids` 一直为空（靠服务端默认）。共享空间的知识库虽然列表可见，对话时并未真正引用 —— Android / iOS 都需要补这个功能
- [ ] 原生下载插件（iOS 版走 JS 兜底，大文件有内存风险）
- [ ] iPad 布局适配
- [ ] App Store 素材（截图、描述、隐私清单）

---

## 7. 常见坑

1. **`pod install` 必须在 macOS 上跑**。Windows 上 `npx cap add ios` 会跳过它，属正常。
2. **必须打开 `App.xcworkspace`**，不是 `App.xcodeproj`。前者含 Pods 引用。
3. **CocoaPods 版本太老会报错**，`sudo gem install cocoapods --no-document` 更新。
4. **`npm run fetch-model` 依赖 hf-mirror.com 可达**。真机实测 huggingface.co 不可达，脚本默认走镜像。
