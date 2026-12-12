import type { ThemePreset } from '../types/editor';
import type {
  CustomPluginManifest,
  MoJianPlugin,
  PluginSlashCommand,
  PluginStatusWidget,
  PluginToolbarAction,
} from './pluginApi';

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

  const snippets = Array.isArray(manifest.snippets) ? manifest.snippets : [];
  const slashCommands: PluginSlashCommand[] = snippets
    .filter((s) => s && typeof s.title === 'string' && typeof s.content === 'string')
    .map((s, idx) => ({
      id: `${safeId}:${s.id || `cmd-${idx + 1}`}`,
      title: s.title.trim(),
      description: (s.description || '').trim() || '自定义斜杠命令',
      keywords: Array.isArray(s.keywords) && s.keywords.length > 0 ? s.keywords : [s.title.trim()],
      category: '插件扩展',
      run: (ctx) => ctx.insertMarkdown(s.content),
    }));

  const hasTheme = Boolean(manifest.theme && manifest.theme.id && manifest.theme.name && manifest.theme.bg);
  if (slashCommands.length === 0 && !hasTheme) {
    throw new Error('插件清单至少需包含一条有效 snippets 斜杠命令或一套 theme 主题配置');
  }

  return {
    id: safeId,
    name: manifest.name.trim().slice(0, 60),
    version: (manifest.version || '1.0.0').trim(),
    author: (manifest.author || '本地安装').trim(),
    description: (manifest.description || '已安装的自定义扩展插件').trim(),
    category: manifest.category || (hasTheme && slashCommands.length === 0 ? '主题皮肤' : '编辑增强'),
    defaultEnabled: true,
    slashCommands: slashCommands.length > 0 ? slashCommands : undefined,
    themes: hasTheme && manifest.theme ? [manifest.theme] : undefined,
  };
}

export async function fetchPluginManifestFromUrl(rawUrl: string): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('请输入有效的插件清单 URL（例如 https://.../*.json）');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('仅支持 HTTP / HTTPS 协议的插件清单地址');
  }
  const resp = await fetch(parsed.toString(), {
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    throw new Error(`远程清单拉取失败（HTTP ${resp.status}）`);
  }
  return resp.text();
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
