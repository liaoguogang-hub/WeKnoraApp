import type { CapacitorConfig } from '@capacitor/cli';

/**
 * WeKnora 客户端 Capacitor 配置
 * 借鉴 leoliao-app V36.2，关键点：
 *  - androidScheme: 'http'  —— 页面用 http://localhost，避免「https 页面加载 http 后端」被拦
 *  - cleartext / allowMixedContent：自托管 WeKnora 后端走 http
 *  - 不启用 CapacitorHttp：它会缓冲 fetch 响应，破坏 SSE 流式输出
 */
const config: CapacitorConfig = {
  appId: 'com.weknora.app',
  appName: 'WeKnora',
  webDir: 'dist',
  server: {
    // ⚠️ 关键：用 http 而不是 https，避免「https 页面加载 http 资源」被 WebView 拦截
    // （这解决了 Mixed Content 导致 API 请求异常的问题）
    androidScheme: 'http',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
  },
  ios: {
    // iOS 用 WKWebView。Capacitor 默认的 'capacitor://' scheme 即可，
    // 不需要像 Android 那样改成 http（那是为了绕开 Android WebView 的 Mixed Content）。
    //
    // ⚠️ ATS（App Transport Security）：iOS 默认禁止明文 HTTP。
    //    我们的后端走 https://43.143.76.55:11443（Caddy 自动续签的 ACME 证书），
    //    **符合 ATS 要求**，所以不需要在 Info.plist 里加 NSAppTransportSecurity 例外。
    //    若将来要连 http:// 的内网地址，再补 NSExceptionDomains。
    contentInset: 'always',
    backgroundColor: '#00000000',
  },
  // 注意：不要启用 CapacitorHttp —— 它会拦截 fetch 并把响应整体缓冲，
  // 会破坏 /agent-chat 的 SSE 流式输出。混合内容问题已由 androidScheme:'http' 解决。
};

export default config;