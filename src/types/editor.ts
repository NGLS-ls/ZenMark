export type ColorMode = 'light' | 'dark';
export type EditorFont = 'mono' | 'sans' | 'serif';
export type ViewMode = 'edit' | 'split' | 'preview';
export type SyncState = 'local' | 'syncing' | 'synced' | 'offline' | 'error';

export interface MarkdownDoc {
  id: string;
  title: string;
  content: string;
  folder: string;
  pinned: boolean;
  tags: string[];
  updatedAt: number;
  createdAt: number;
  filePath?: string;
}

export interface CustomThemePalette {
  bg: string;
  surface: string;
  text: string;
  accent: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  description: string;
  mode: ColorMode;
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  codeBg: string;
}

export type ShortcutActionId =
  | 'saveSync'
  | 'newDoc'
  | 'bold'
  | 'italic'
  | 'inlineCode'
  | 'codeBlock'
  | 'insertLink'
  | 'insertDiagram'
  | 'togglePreview'
  | 'toggleDarkMode'
  | 'toggleFocusMode'
  | 'findReplace'
  | 'exportMarkdown';

export type ShortcutMap = Record<ShortcutActionId, string>;

export interface WorkspacePreferences {
  themeId: string;
  colorMode: ColorMode;
  customTheme: CustomThemePalette;
  fontSize: number;
  lineHeight: number;
  editorFont: EditorFont;
  previewWidth: number;
  shortcuts: ShortcutMap;
}

export interface HeadingItem {
  id: string;
  level: number;
  text: string;
  line: number;
}

export interface DocStats {
  words: number;
  characters: number;
  lines: number;
  readingMinutes: number;
}

export type DiagramType =
  | 'flowchart'
  | 'sequence'
  | 'mindmap'
  | 'gantt'
  | 'class'
  | 'er'
  | 'pie'
  | 'state';
