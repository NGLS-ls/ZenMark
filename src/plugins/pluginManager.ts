import type { ThemePreset } from '../types/editor';
import type {
  CustomPluginManifest,
  MoJianPlugin,
  PluginSlashCommand,
  PluginStatusWidget,
  PluginToolbarAction,
} from './pluginApi';

type PluginCategory = MoJianPlugin['category'];
const ALLOWED_CATEGORIES = new Set<PluginCategory>(['编辑增强', '效率模板', '主题皮肤', '质量检查']);
const RESERVED_THEME_IDS = new Set([
  'custom',
  'minimal-light',
  'paper-warm',
  'sage-mist',
  'obsidian-dark',
  'midnight-slate',
  'forest-night',
]);
const SAFE_COLOR_RE = /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;
const MAX_SNIPPETS = 50;
const MAX_SNIPPET_CONTENT_LEN = 16_384;
const MAX_MANIFEST_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

function safeString(val: unknown, fallback: string, maxLen = 120): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function sanitizeThemeColor(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

function sanitizePluginTheme(raw: unknown, pluginId: string): ThemePreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  if (typeof t.id !== 'string' || typeof t.name !== 'string' || typeof t.bg !== 'string') {
    return null;
  }
  const cleanBg = t.bg.trim();
  if (!SAFE_COLOR_RE.test(cleanBg)) {
    throw new Error('插件主题 bg 必须为合法 Hex 或 RGB(A) 色值');
  }
  const rawThemeId = t.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32);
  if (!rawThemeId) return null;
  const safeThemeId = RESERVED_THEME_IDS.has(rawThemeId) ? `${pluginId}-${rawThemeId}`.slice(0, 32) : rawThemeId;
  const mode = t.mode === 'dark' ? 'dark' : 'light';
  const defaults =
    mode === 'dark'
      ? {
          surface: '#161B22',
          surfaceAlt: '#21262D',
          border: '#30363D',
          text: '#E6EDF3',
          muted: '#8B949E',
          accent: '#58A6FF',
          codeBg: '#161B22',
        }
      : {
          surface: '#F7F8FA',
          surfaceAlt: '#EEF0F4',
          border: '#E5E7EB',
          text: '#111827',
          muted: '#6B7280',
          accent: '#2563EB',
          codeBg: '#F4F5F7',
        };

  return {
    id: safeThemeId,
    name: safeString(t.name, '自定义主题', 40),
    description: safeString(t.description, '由扩展插件提供的主题', 100),
    mode,
    bg: cleanBg,
    surface: sanitizeThemeColor(t.surface, defaults.surface),
    surfaceAlt: sanitizeThemeColor(t.surfaceAlt, defaults.surfaceAlt),
    border: sanitizeThemeColor(t.border, defaults.border),
    text: sanitizeThemeColor(t.text, defaults.text),
    muted: sanitizeThemeColor(t.muted, defaults.muted),
    accent: sanitizeThemeColor(t.accent, defaults.accent),
    codeBg: sanitizeThemeColor(t.codeBg, defaults.codeBg),
  };
}

function isBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower === '::1' ||
    lower === '0.0.0.0'
  ) {
    return true;
  }
  const ipv4 = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export function compileCustomManifest(manifest: CustomPluginManifest): MoJianPlugin {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('插件清单必须是有效的 JSON 对象');
  }
  if (!manifest.id || typeof manifest.id !== 'string' || !manifest.id.trim()) {
    throw new Error('插件清单缺少必填字段 id');
  }
  if (!manifest.name || typeof manifest.name !== 'string' || !manifest.name.trim()) {
    throw new Error('插件清单缺少必填字段 name');
  }

  const safeId = manifest.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 48);
  if (!safeId) {
    throw new Error('插件 id 只能包含字母、数字、下划线或连字符');
  }

  const snippets = Array.isArray(manifest.snippets) ? manifest.snippets.slice(0, MAX_SNIPPETS) : [];
  const slashCommands: PluginSlashCommand[] = snippets
    .filter((s) => s && typeof s === 'object' && typeof s.title === 'string' && s.title.trim() && typeof s.content === 'string')
    .map((s, idx) => {
      const title = s.title.trim().slice(0, 60);
      const safeCmdId = safeString(s.id, `cmd-${idx + 1}`, 32).replace(/[^a-zA-Z0-9_-]/g, '-');
      const content = s.content.slice(0, MAX_SNIPPET_CONTENT_LEN);
      const keywords = Array.isArray(s.keywords)
        ? s.keywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0).map((k) => k.trim().slice(0, 24))
        : [];
      return {
        id: `${safeId}:${safeCmdId}`,
        title,
        description: safeString(s.description, '自定义斜杠命令', 120),
        keywords: keywords.length > 0 ? keywords : [title],
        category: '插件扩展',
        run: (ctx) => ctx.insertMarkdown(content),
      };
    });

  const safeTheme = manifest.theme ? sanitizePluginTheme(manifest.theme, safeId) : null;
  if (slashCommands.length === 0 && !safeTheme) {
    throw new Error('插件清单至少需包含一条有效 snippets 斜杠命令或一套合法的 theme 主题配置');
  }

  const rawCategory = manifest.category;
  const safeCategory: PluginCategory =
    typeof rawCategory === 'string' && ALLOWED_CATEGORIES.has(rawCategory as PluginCategory)
      ? (rawCategory as PluginCategory)
      : safeTheme && slashCommands.length === 0
      ? '主题皮肤'
      : '编辑增强';

  return {
    id: safeId,
    name: manifest.name.trim().slice(0, 60),
    version: safeString(manifest.version, '1.0.0', 24),
    author: safeString(manifest.author, '本地安装', 48),
    description: safeString(manifest.description, '已安装的自定义扩展插件', 200),
    category: safeCategory,
    defaultEnabled: true,
    slashCommands: slashCommands.length > 0 ? slashCommands : undefined,
    themes: safeTheme ? [safeTheme] : undefined,
  };
}

export async function fetchPluginManifestFromUrl(rawUrl: string): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('请输入有效的插件清单 URL（例如 https://.../*.json）');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('安全策略拦截：远程插件清单仅支持 HTTPS 协议');
  }
  if (isBlockedHost(parsed.hostname)) {
    throw new Error('安全策略拦截：禁止从本地回环或内网地址拉取远程插件');
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(parsed.toString(), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`远程清单拉取失败（HTTP ${resp.status}）`);
    }
    const contentLength = Number(resp.headers.get('content-length') || 0);
    if (contentLength > MAX_MANIFEST_BYTES) {
      throw new Error('插件清单体积超过 256 KB 安全上限');
    }
    const text = await resp.text();
    if (text.length > MAX_MANIFEST_BYTES) {
      throw new Error('插件清单体积超过 256 KB 安全上限');
    }
    return text;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('拉取远程插件清单超时，请检查网络连接');
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export class PluginRegistry {
  private plugins = new Map<string, MoJianPlugin>();
  private enabledIds = new Set<string>();

  constructor(initialPlugins: MoJianPlugin[] = [], savedEnabledIds?: string[]) {
    initialPlugins.forEach((p) => {
      this.plugins.set(p.id, p);
      if (savedEnabledIds) {
        if (savedEnabledIds.includes(p.id)) this.enabledIds.add(p.id);
      } else if (p.defaultEnabled) {
        this.enabledIds.add(p.id);
      }
    });
  }

  register(plugin: MoJianPlugin, enable = true): void {
    this.plugins.set(plugin.id, plugin);
    if (enable) this.enabledIds.add(plugin.id);
  }

  unregister(pluginId: string): void {
    this.plugins.delete(pluginId);
    this.enabledIds.delete(pluginId);
  }

  setEnabled(pluginId: string, enabled: boolean): void {
    if (!this.plugins.has(pluginId)) return;
    if (enabled) this.enabledIds.add(pluginId);
    else this.enabledIds.delete(pluginId);
  }

  isEnabled(pluginId: string): boolean {
    return this.enabledIds.has(pluginId);
  }

  getAllPlugins(): MoJianPlugin[] {
    return Array.from(this.plugins.values());
  }

  getActivePlugins(): MoJianPlugin[] {
    return this.getAllPlugins().filter((p) => this.enabledIds.has(p.id));
  }

  getEnabledIds(): string[] {
    return Array.from(this.enabledIds);
  }

  getSlashCommands(): PluginSlashCommand[] {
    return this.getActivePlugins().flatMap((p) => p.slashCommands || []);
  }

  getToolbarActions(): PluginToolbarAction[] {
    return this.getActivePlugins().flatMap((p) => p.toolbarActions || []);
  }

  getStatusWidgets(): PluginStatusWidget[] {
    return this.getActivePlugins().flatMap((p) => p.statusWidgets || []);
  }

  getContributedThemes(): ThemePreset[] {
    return this.getActivePlugins().flatMap((p) => p.themes || []);
  }

  runExportTransforms(markdown: string): string {
    return this.getActivePlugins().reduce((acc, plugin) => {
      return plugin.transformBeforeExport ? plugin.transformBeforeExport(acc) : acc;
    }, markdown);
  }
}
