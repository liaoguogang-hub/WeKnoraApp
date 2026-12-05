/**
 * KB 文件浏览器
 *  - KB 列表 → 文件列表（带下载指示灯）→ 文件详情（预览 + 4 个操作按钮）
 *
 * 下载策略：
 *  - 已下载过 → 直接复用公共下载目录里的文件，不重复请求
 *  - 下载中 → 记录到 downloadingId（按文件维度，切文件不会互相干扰）
 *  - 下载结果记录在 localStorage（fileId → {name, uri, path, size, ts}）
 */

import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import {
  listAllKnowledgeBases, listKnowledge, getKnowledge, listOrganizations,
  type KnowledgeBase, type Knowledge, type KnowledgeDetail, type Organization,
  loadSettings,
} from '../lib/weknora-client';
import {
  saveToDownloads, findDownloaded, openFileNative, openFileManager,
  deleteDownloaded, downloadToDownloads, onDownloadProgress,
} from '../lib/file-tools';

const DOWNLOAD_MAP_KEY = 'weknora-downloads-v2';

interface DownloadedInfo {
  name: string;
  uri: string;
  path: string;
  size: number;
  ts: number;
}

type View = 'kbs' | 'folder';

@customElement('ll-knowledge-page')
export class LlKnowledgePage extends LitElement {
  /** Light DOM —— 使用全局 styles.css */
  protected createRenderRoot() { return this; }

  @state() private view: View = 'kbs';
  /** 我自己空间的知识库 */
  @state() private kbs: KnowledgeBase[] = [];
  /** 别人共享给我（我加入的组织/共享空间里）的知识库 */
  @state() private sharedKbs: KnowledgeBase[] = [];
  /** 共享空间列表（用于分组标题与来源说明） */
  @state() private orgs: Organization[] = [];
  /** 组织共享库加载失败时的提示（不影响「我的知识库」） */
  @state() private sharedError = '';
  @state() private currentKB: KnowledgeBase | null = null;
  @state() private files: Knowledge[] = [];
  @state() private detail: KnowledgeDetail | null = null;
  @state() private keyword = '';
  @state() private loading = false;
  @state() private error = '';
  @state() private toast = '';
  /** 正在下载的文件 id（按文件维度，避免切换文件时状态串台） */
  @state() private downloadingId = '';
  /** 已下载记录：fileId → 文件位置 */
  @state() private dlMap: Record<string, DownloadedInfo> = {};
  /** 详情页内联提示（下载/打开结果） */
  @state() private detailMsg = '';
  /** 当前提示是否为粘性（错误/结果，不自动消失） */
  @state() private detailSticky = false;
  /** 原生下载进度（大文件用） */
  @state() private dlProgress: { received: number; total: number } = { received: 0, total: 0 };

  private _toastTimer: any = null;
  private _offProgress?: () => void;

  // ================= 生命周期 =================

  async connectedCallback() {
    super.connectedCallback();
    this.dlMap = this.loadDlMap();
    // 订阅原生下载进度（大文件够久，没进度条用户会以为卡死）
    this._offProgress = await onDownloadProgress((p) => {
      if (!this.downloadingId) return;
      const cur = this.detail;
      if (cur && this.fileNameOf(cur) !== p.fileName) return;
      this.dlProgress = { received: p.received, total: p.total };
      if (p.total > 0) {
        const pct = Math.floor((p.received / p.total) * 100);
        this.detailSay(`正在下载… ${pct}%（${this.formatSize(p.received)} / ${this.formatSize(p.total)}）`);
      } else {
        this.detailSay(`正在下载… ${this.formatSize(p.received)}`);
      }
    });
    await this.refreshKBs();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._offProgress?.();
    this._offProgress = undefined;
  }

  // ================= 下载记录持久化 =================

  private loadDlMap(): Record<string, DownloadedInfo> {
    try {
      const raw = localStorage.getItem(DOWNLOAD_MAP_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  private saveDlMap() {
    localStorage.setItem(DOWNLOAD_MAP_KEY, JSON.stringify(this.dlMap));
  }

  private markDownloaded(id: string, info: DownloadedInfo) {
    this.dlMap = { ...this.dlMap, [id]: info };
    this.saveDlMap();
  }

  private unmarkDownloaded(id: string) {
    const m = { ...this.dlMap };
    delete m[id];
    this.dlMap = m;
    this.saveDlMap();
  }

  private showToast(msg: string) {
    this.toast = msg;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { this.toast = ''; }, 2500);
  }

  /**
   * 详情页提示。
   *
   * ⚠️ sticky=true 用于**错误和最终结果**：以前所有提示都在 3 秒后自动清空，
   * 而下载失败的信息可能很长（服务端 JSON 一大段），用户根本来不及看清就消失了，
   * 表现为「点了下载，闪一下就没了，也不知道为什么」。
   * 现在错误会一直留在详情页，直到用户换文件或重新发起下载。
   */
  private detailSay(msg: string, opts?: { sticky?: boolean }) {
    this.detailMsg = msg;
    this.detailSticky = !!opts?.sticky;
    if (this.detailSticky) return;
    setTimeout(() => {
      if (this.detailMsg === msg && !this.detailSticky) this.detailMsg = '';
    }, 3000);
  }

  /** 把原生/服务端抛出的错误整理成人能读的一句话 */
  private formatErr(e: unknown): string {
    const raw = ((e as Error)?.message || String(e) || '').trim();
    if (!raw) return '未知错误';
    // 原生下载会把服务端响应体原样带回来，形如：
    //   服务端返回 HTTP 500：{"error":{"code":1007,"details":"resource not found","message":"..."}}
    const m = raw.match(/^服务端返回 HTTP (\d+)：([\s\S]+)$/);
    if (m) {
      try {
        const j = JSON.parse(m[2]) as {
          error?: { message?: string; details?: string };
          message?: string;
          details?: string;
        };
        const err = j.error ?? j;
        const bits = [err?.message, err?.details].filter(Boolean) as string[];
        const tail = bits.length ? bits.join(' / ') : m[2].replace(/\s+/g, ' ').slice(0, 160);
        return `服务端返回 HTTP ${m[1]}：${tail}`;
      } catch {
        return `服务端返回 HTTP ${m[1]}：${m[2].replace(/\s+/g, ' ').slice(0, 160)}`;
      }
    }
    return raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
  }

  // ================= KB 列表 =================

  /**
   * 一次拉「我的知识库」+「共享给我的知识库」。
   *
   * ⚠️ 这里以前只调 /knowledge-bases，而它在 WeKnora 里**只返回当前空间自己的库**，
   *    组织（共享空间）分享过来的库走的是另一个接口 /shared-knowledge-bases。
   *    所以旧版在连共享空间时「只看得到自己的」，共享库根本没被请求过。
   *
   * 两个请求互不阻塞：共享接口 403/404（老服务端、Key 无权限）时只提示，
   * 不能把整个知识库页拖黑。
   */
  private async refreshKBs() {
    this.loading = true;
    this.error = '';
    this.sharedError = '';
    try {
      const { own, shared, error } = await listAllKnowledgeBases();
      this.kbs = own;
      this.sharedKbs = shared;
      if (error) this.error = error;
      // 组织列表只用来给「共享空间」区块做说明（没加入组织时给可解释的空态）
      this.orgs = await listOrganizations();
    } catch (e) {
      this.error = (e as Error).message;
    } finally {
      this.loading = false;
    }
  }

  private openKB(kb: KnowledgeBase) {
    this.currentKB = kb;
    this.view = 'folder';
    this.keyword = '';
    this.loadFiles();
  }

  private async loadFiles() {
    if (!this.currentKB) return;
    this.loading = true;
    this.error = '';
    try {
      const { items } = await listKnowledge(this.currentKB.id, {
        keyword: this.keyword || undefined,
        pageSize: 200,
      });
      this.files = items;
    } catch (e) {
      this.error = (e as Error).message;
    } finally {
      this.loading = false;
    }
  }

  private backToKBs() {
    this.view = 'kbs';
    this.currentKB = null;
    this.files = [];
    this.keyword = '';
    this.detail = null;
  }

  // ================= 文件详情 =================

  private async openDetail(k: Knowledge) {
    this.detailMsg = '';
    this.detailSticky = false;
    this.error = '';
    try {
      this.detail = await getKnowledge(k.id);
    } catch (e) {
      this.error = (e as Error).message;
    }
  }

  private closeDetail() {
    this.detail = null;
    this.detailMsg = '';
    this.detailSticky = false;
  }

  private fileNameOf(d: Knowledge | KnowledgeDetail): string {
    return (d as any).file_name || d.title || 'download';
  }

  /** 当前详情文件是否已下载 */
  private isDetailDownloaded(): boolean {
    if (!this.detail) return false;
    return !!this.dlMap[this.detail.id];
  }

  // ================= 下载 =================

  /**
   * 下载（或复用已下载）
   *  - 已下载 → 直接提示，不重复请求
   *  - 下载中（同文件）→ 忽略重复点击
   *  - 下载中（其它文件）→ 允许并行，各自独立状态
   */
  private async downloadCurrent(): Promise<DownloadedInfo | null> {
    const d = this.detail;
    if (!d) return null;
    const fileId = d.id;
    const fileName = this.fileNameOf(d);

    // 共享库（别人共享给我的）在服务端是「只读」：下载接口要求写入权限，
    // 走 /knowledge/{id}/download 必定 403。这里提前拦下并说明原因，
    // 而不是让用户看到一个 HTTP 403 的错误码。
    if (this.currentKB?.shared) {
      this.detailSay(
        '❌ 共享知识库为只读，服务端不允许下载原文件。可在预览里阅读内容，或联系空间管理员开启编辑权限。',
        { sticky: true },
      );
      return null;
    }

    // 1) 已下载 → 复用
    const cached = this.dlMap[fileId];
    if (cached) {
      this.detailSay('✅ 已下载，无需重复下载', { sticky: true });
      return cached;
    }

    // 2) 同一文件正在下载 → 忽略
    if (this.downloadingId === fileId) return null;

    // 3) 先问一下磁盘上是否已有（上次会话下载过）
    try {
      const found = await findDownloaded(fileName);
      if (found.exists && found.uri) {
        const info: DownloadedInfo = {
          name: fileName,
          uri: found.uri,
          path: found.path || '',
          size: found.size || 0,
          ts: Date.now(),
        };
        this.markDownloaded(fileId, info);
        this.detailSay('✅ 该文件已存在于下载目录', { sticky: true });
        return info;
      }
    } catch { /* 忽略，继续下载 */ }

    // 4) 真正下载
    this.downloadingId = fileId;
    this.dlProgress = { received: 0, total: 0 };
    this.detailSay('正在下载…');
    try {
      const settings = loadSettings();
      const url = `${settings.baseUrl.replace(/\/+$/, '')}/api/v1/knowledge/${fileId}/download`;

      // 4a) 优先走原生流式下载：文件在 Java 侧边收边落盘，不经过 JS / base64。
      //     旧实现把整个文件转 base64 再经桥传给原生，30MB+ 的文件会 OOM 或卡死。
      try {
        const saved = await downloadToDownloads(url, fileName, settings.apiKey);
        const info: DownloadedInfo = {
          name: fileName,
          uri: saved.uri,
          path: saved.path,
          size: saved.size,
          ts: Date.now(),
        };
        this.markDownloaded(fileId, info);
        this.detailSay(`✅ 已下载到「下载/WeKnora」(${this.formatSize(saved.size)})`, { sticky: true });
        return info;
      } catch (nativeErr) {
        const msg = ((nativeErr as Error)?.message || '').trim();
        // 浏览器/非原生环境没有这个原生方法 → 落到 Web 兜底；其余错误直接上报
        if (msg !== 'NOT_NATIVE' && !/not implemented|not available/i.test(msg)) {
          throw nativeErr;
        }
      }

      // 4b) Web 兜底（浏览器调试用）：fetch → blob
      const resp = await fetch(url, { headers: { 'X-API-Key': settings.apiKey } });
      if (!resp.ok) throw new Error(`服务端返回 HTTP ${resp.status}`);
      const blob = await resp.blob();
      if (blob.size === 0) throw new Error('文件为空');
      const base64 = await this.blobToBase64(blob);

      const savedWeb = await saveToDownloads(fileName, base64);
      const info: DownloadedInfo = savedWeb
        ? { name: fileName, uri: savedWeb.uri, path: savedWeb.path, size: blob.size, ts: Date.now() }
        : { name: fileName, uri: '', path: '(WebView 下载)', size: blob.size, ts: Date.now() };

      if (!savedWeb) {
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl; a.download = fileName;
        document.body.appendChild(a); a.click();
        setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(blobUrl); }, 800);
      }

      this.markDownloaded(fileId, info);
      this.detailSay(`✅ 已下载到「下载/WeKnora」(${this.formatSize(blob.size)})`, { sticky: true });
      return info;
    } catch (e) {
      console.error('[kb] download failed:', e);
      // sticky：错误信息必须留在屏幕上，否则用户「闪一下就看不到原因」
      this.detailSay('❌ 下载失败：' + this.formatErr(e), { sticky: true });
      return null;
    } finally {
      // 只清掉自己的状态，不影响别的文件
      if (this.downloadingId === fileId) this.downloadingId = '';
      this.dlProgress = { received: 0, total: 0 };
    }
  }

  // ================= 操作 =================

  private async openFile() {
    const d = this.detail;
    if (!d) return;
    const info = this.dlMap[d.id];
    if (!info) {
      this.detailSay('请先下载该文件');
      return;
    }
    if (!info.uri) {
      this.detailSay('文件位置未知，请重新下载');
      return;
    }
    const ok = await openFileNative(info.uri, info.name, '选择打开方式');
    if (!ok) this.detailSay('没有可打开该文件的应用');
  }

  private async shareFile() {
    const d = this.detail;
    if (!d) return;
    const info = this.dlMap[d.id];
    if (!info?.uri) {
      this.detailSay('请先下载该文件');
      return;
    }
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({
        title: info.name,
        text: info.name,
        files: [info.uri],
        dialogTitle: '分享到…',
      });
    } catch (e) {
      const m = ((e as Error).message || '').toLowerCase();
      if (m.includes('cancel')) return;
      this.detailSay('分享失败：' + this.formatErr(e), { sticky: true });
    }
  }

  private async openFileMgr() {
    const d = this.detail;
    const info = d ? this.dlMap[d.id] : undefined;
    const ok = await openFileManager(info?.name, info?.uri);
    if (!ok) this.detailSay('未找到系统文件管理器');
  }

  private async removeDownload() {
    const d = this.detail;
    if (!d) return;
    const info = this.dlMap[d.id];
    if (!info) return;
    if (!confirm(`删除已下载的「${info.name}」？`)) return;
    await deleteDownloaded(info.uri, info.name);
    this.unmarkDownloaded(d.id);
    this.detailSay('已删除本地文件');
  }

  private blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const r = reader.result as string;
        const i = r.indexOf(',');
        resolve(i >= 0 ? r.substring(i + 1) : r);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  // ================= 渲染工具 =================

  private getFileIcon(name: string): string {
    const ext = (name.split('.').pop() || '').toLowerCase();
    const map: Record<string, string> = {
      pdf: '📕', doc: '📘', docx: '📘',
      xls: '📗', xlsx: '📗', ppt: '📙', pptx: '📙',
      md: '📝', txt: '📄',
      jpg: '🖼', jpeg: '🖼', png: '🖼', gif: '🖼', webp: '🖼',
      mp3: '🎵', wav: '🎵', m4a: '🎵',
      mp4: '🎬', mov: '🎬',
      zip: '📦', epub: '📗', html: '🌐', htm: '🌐', json: '🗂',
    };
    return map[ext] || '📄';
  }

  private formatSize(bytes?: number): string {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  // ================= 渲染 =================

  render() {
    if (this.detail) return this.renderDetail();
    if (this.view === 'folder') return this.renderFolder();
    return this.renderKBs();
  }

  private renderKBs() {
    const total = this.kbs.length + this.sharedKbs.length;
    return html`
      <div style="padding: var(--s-4); max-width: 820px; margin: 0 auto;">
        ${this.toast ? html`<div class="toast">${this.toast}</div>` : ''}
        ${this.error ? html`<div class="error">${this.error}</div>` : ''}
        <div style="margin-bottom: var(--s-3); font-size: 13px; color: var(--dim);">
          ${this.kbs.length} 个我的知识库${this.sharedKbs.length ? ` · ${this.sharedKbs.length} 个共享给我` : ''}
        </div>
        ${this.loading && total === 0 ? html`<div class="empty">加载中…</div>` : ''}
        ${!this.loading && total === 0 ? html`
          <div class="empty">
            <div class="empty-icon">📚</div>
            <div>还没有知识库</div>
            <div style="font-size:12px;">去 WeKnora Web UI 创建</div>
          </div>
        ` : ''}

        ${this.kbs.length ? html`
          <div class="kb-section-title">我的知识库</div>
          <div class="kb-grid">${this.kbs.map((kb) => this.renderKBCard(kb))}</div>
        ` : ''}

        ${this.renderSharedSection()}
      </div>
    `;
  }

  private renderKBCard(kb: KnowledgeBase) {
    return html`
      <div class="kb-card ${kb.shared ? 'shared' : ''}" @click=${() => this.openKB(kb)}>
        <div class="kb-icon">${kb.shared ? '🔗' : '📚'}</div>
        <div class="kb-info">
          <div class="kb-name">${kb.name}</div>
          <div class="kb-meta">
            ${kb.knowledge_count} 个文档 · ${kb.type}
            ${kb.shared ? html` · <span class="kb-badge">${this.permissionLabel(kb)}</span>` : ''}
          </div>
          ${kb.shared && kb.org_name ? html`<div class="kb-desc">来自共享空间：${kb.org_name}</div>` : ''}
          ${!kb.shared && kb.description ? html`<div class="kb-desc">${kb.description}</div>` : ''}
        </div>
        <div class="kb-chevron">›</div>
      </div>
    `;
  }

  /** 共享空间（组织）区块：别人共享给我的知识库 */
  private renderSharedSection() {
    if (this.sharedKbs.length === 0) {
      // 没加入任何共享空间时，把「为什么没有」说清楚，而不是静默少一块
      if (!this.loading && this.orgs.length === 0) {
        return html`
          <div class="kb-section-title">共享空间</div>
          <div class="empty" style="font-size:13px;">
            你还没有加入任何共享空间。加入后，空间里共享出来的知识库会自动出现在这里。
          </div>
        `;
      }
      return nothing;
    }
    // 按组织名分组，避免多个空间的库混在一起看不出来源
    const groups = new Map<string, KnowledgeBase[]>();
    for (const kb of this.sharedKbs) {
      const key = kb.org_name || '共享空间';
      const arr = groups.get(key) ?? [];
      arr.push(kb);
      groups.set(key, arr);
    }
    return html`
      <div class="kb-section-title">共享空间</div>
      ${[...groups.entries()].map(([orgName, list]) => html`
        <div class="kb-org-head">
          <span class="kb-org-name">🏢 ${orgName}</span>
          <span class="kb-org-count">${list.length} 个库</span>
        </div>
        <div class="kb-grid">${list.map((kb) => this.renderKBCard(kb))}</div>
      `)}
    `;
  }

  private permissionLabel(kb: KnowledgeBase): string {
    switch (kb.permission) {
      case 'editor': return '可编辑';
      case 'admin': return '可管理';
      case 'viewer': return '只读';
      default: return kb.permission || '共享';
    }
  }

  private renderFolder() {
    const dlCount = this.files.filter((f) => this.dlMap[f.id]).length;
    return html`
      <div style="padding: var(--s-4); max-width: 820px; margin: 0 auto;">
        ${this.toast ? html`<div class="toast">${this.toast}</div>` : ''}
        <div style="display:flex;align-items:center;gap:var(--s-2);margin-bottom:var(--s-3);">
          <button class="back-btn" @click=${() => this.backToKBs()}>‹</button>
          <div style="flex:1;font-weight:600;font-size:16px;">${this.currentKB?.name}</div>
          <span style="font-size:12px;color:var(--dim);">
            ${this.files.length} 个文件${dlCount ? ` · 已下载 ${dlCount}` : ''}
          </span>
        </div>
        <input
          class="input"
          type="search"
          placeholder="搜索文件…"
          .value=${this.keyword}
          @input=${(e: Event) => {
            this.keyword = (e.target as HTMLInputElement).value;
            clearTimeout((this as any)._t);
            (this as any)._t = setTimeout(() => this.loadFiles(), 300);
          }}
          style="margin-bottom: var(--s-3);"
        />
        ${this.error ? html`<div class="error">${this.error}</div>` : ''}
        <div class="tree">
          ${this.loading ? html`<div class="empty">加载中…</div>` : ''}
          ${!this.loading && this.files.length === 0 ? html`<div class="empty">空文件夹</div>` : ''}
          ${this.files.map((f) => this.renderFileRow(f))}
        </div>
      </div>
    `;
  }

  private renderFileRow(f: Knowledge) {
    const isDownloaded = !!this.dlMap[f.id];
    const isDownloading = this.downloadingId === f.id;
    return html`
      <div class="file-row" @click=${() => this.openDetail(f)}>
        <span
          class="dl-lamp ${isDownloaded ? 'on' : ''} ${isDownloading ? 'busy' : ''}"
          title=${isDownloaded ? '已下载' : (isDownloading ? '下载中' : '未下载')}
        ></span>
        <span class="file-icon">${this.getFileIcon(f.file_name || f.title)}</span>
        <span class="file-name">${f.title || f.file_name}</span>
        ${isDownloading ? html`<span class="file-status processing">下载中</span>` : nothing}
        ${f.parse_status && !isDownloading ? html`<span class="file-status ${f.parse_status}">${f.parse_status}</span>` : nothing}
        <span class="file-meta">${this.formatSize(f.file_size)}</span>
      </div>
    `;
  }

  private renderDetail() {
    const d = this.detail!;
    const info = this.dlMap[d.id];
    const isDownloaded = !!info;
    const isDownloading = this.downloadingId === d.id;

    return html`
      <div class="detail-overlay">
        <div class="detail-header">
          <button class="back-btn" @click=${() => this.closeDetail()}>‹</button>
          <div class="detail-title">${d.title || d.file_name}</div>
        </div>

        <div class="detail-meta">
          ${d.file_extension ? html`<span>📄 ${d.file_extension.toUpperCase()}</span>` : nothing}
          ${d.file_size ? html`<span>💾 ${this.formatSize(d.file_size)}</span>` : nothing}
          ${d.chunk_count != null ? html`<span>🧩 ${d.chunk_count} chunks</span>` : nothing}
          ${d.parse_status ? html`<span>📊 ${d.parse_status}</span>` : nothing}
          ${isDownloaded ? html`<span style="color:var(--success);">✅ 已下载</span>` : nothing}
          ${d.created_at ? html`<span>📅 ${d.created_at.substring(0, 10)}</span>` : nothing}
        </div>

        <!-- 4 个操作按钮：下载 / 打开 / 分享 / 文件管理 -->
        <div class="detail-actions">
          <button
            class="detail-action ${isDownloaded ? 'done' : 'primary'} ${isDownloading ? 'busy' : ''}"
            ?disabled=${isDownloading}
            @click=${() => this.downloadCurrent()}
          >
            <span class="detail-action-icon">${isDownloaded ? '✅' : (isDownloading ? '⏳' : '⬇')}</span>
            <span>${isDownloaded ? '已下载' : (isDownloading ? '下载中' : '下载')}</span>
          </button>
          <button class="detail-action" @click=${() => this.openFile()}>
            <span class="detail-action-icon">👁</span>
            <span>打开</span>
          </button>
          <button class="detail-action" @click=${() => this.shareFile()}>
            <span class="detail-action-icon">📤</span>
            <span>分享</span>
          </button>
          <button class="detail-action" @click=${() => this.openFileMgr()}>
            <span class="detail-action-icon">📁</span>
            <span>文件管理</span>
          </button>
        </div>

        ${this.detailMsg ? html`
          <div class="detail-banner ${this.detailSticky ? 'sticky' : ''}">${this.detailMsg}</div>
        ` : nothing}

        ${isDownloaded && info?.path ? html`
          <div class="detail-path">
            📂 保存位置：${info.path}
            <button class="detail-path-btn" @click=${() => this.removeDownload()}>删除本地文件</button>
          </div>
        ` : nothing}

        <div class="detail-body">${d.content || '(无内容)'}</div>
        ${this.toast ? html`<div class="toast">${this.toast}</div>` : nothing}
      </div>
    `;
  }
}
