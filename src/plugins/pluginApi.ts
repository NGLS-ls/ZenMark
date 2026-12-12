import type { ThemePreset } from '../types/editor';

export interface PluginCommandContext {
  getMarkdown: () => string;
  insertMarkdown: (snippet: string) => void;
  replaceMarkdown: (nextMarkdown: string) => void;
  openDiagramBuilder: () => void;
  notify: (message: string) => void;
}

export interface PluginSlashCommand {
  id: string;
  title: string;
  description: string;
  keywords: string[];
  category: '基础排版' | '图表与公式' | '插件扩展';
  run: (ctx: PluginCommandContext) => void;
}

export interface PluginToolbarAction {
  id: string;
  label: string;
  shortLabel: string;
  run: (ctx: PluginCommandContext) => void;
}

export interface PluginStatusWidget {
  id: string;
  renderText: (markdown: string) => string;
  onClick?: (ctx: PluginCommandContext) => void;
}

export interface MoJianPlugin {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  category: '编辑增强' | '效率模板' | '主题皮肤' | '质量检查';
  defaultEnabled: boolean;
  slashCommands?: PluginSlashCommand[];
  toolbarActions?: PluginToolbarAction[];
  statusWidgets?: PluginStatusWidget[];
  themes?: ThemePreset[];
  transformBeforeExport?: (markdown: string) => string;
}

export interface CustomPluginManifest {
  id: string;
  name: string;
  version: string;
  author?: string;
  description: string;
  category?: MoJianPlugin['category'];
  snippets?: Array<{
    id: string;
    title: string;
    description: string;
    keywords?: string[];
    content: string;
  }>;
  theme?: ThemePreset;
}
