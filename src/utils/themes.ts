import type { ColorMode, CustomThemePalette, ThemePreset, WorkspacePreferences } from '../types/editor';

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'minimal-light',
    name: '极简雪白',
    description: '高对比度纯白画布，适合白天长文写作',
    mode: 'light',
    bg: '#FFFFFF',
    surface: '#F8F9FA',
    surfaceAlt: '#F1F3F5',
    border: '#E5E7EB',
    text: '#111827',
    muted: '#6B7280',
    accent: '#2563EB',
    codeBg: '#F4F5F7',
  },
  {
    id: 'obsidian-dark',
    name: '墨夜深色',
    description: '低眩光冷调深灰，夜间编码与排版首选',
    mode: 'dark',
    bg: '#0D1117',
    surface: '#141921',
    surfaceAlt: '#1C222D',
    border: '#262D3A',
    text: '#E6EDF3',
    muted: '#8B949E',
    accent: '#58A6FF',
    codeBg: '#161B22',
  },
  {
    id: 'warm-paper',
    name: '纸墨护眼',
    description: '温润宣纸色调，缓解长时间阅读疲劳',
    mode: 'light',
    bg: '#FAF7F0',
    surface: '#F3EEE3',
    surfaceAlt: '#EAE3D3',
    border: '#E2D9C6',
    text: '#2B2620',
    muted: '#7A7062',
    accent: '#B45309',
    codeBg: '#EFE9DB',
  },
  {
    id: 'nord-night',
    name: '北欧深蓝',
    description: '沉静北极灰蓝，层次柔和克制',
    mode: 'dark',
    bg: '#1D222B',
    surface: '#242A35',
    surfaceAlt: '#2C3442',
    border: '#353F50',
    text: '#E5E9F0',
    muted: '#94A3B8',
    accent: '#88C0D0',
    codeBg: '#232934',
  },
  {
    id: 'forest-ink',
    name: '松烟黛绿',
    description: '深林墨绿背景，专注安静的创作氛围',
    mode: 'dark',
    bg: '#101815',
    surface: '#16211D',
    surfaceAlt: '#1E2C27',
    border: '#283A33',
    text: '#E4EDE9',
    muted: '#8CA39A',
    accent: '#34D399',
    codeBg: '#15201C',
  },
  {
    id: 'slate-studio',
    name: '冷灰工坊',
    description: '中性极简冷灰，减少屏幕纯白反光',
    mode: 'light',
    bg: '#F4F6F8',
    surface: '#EBEEF2',
    surfaceAlt: '#E2E6EC',
    border: '#D5DBE3',
    text: '#18202C',
    muted: '#5D6A7D',
    accent: '#0F766E',
    codeBg: '#E9EDF2',
  },
];

export const DEFAULT_CUSTOM_THEME: CustomThemePalette = {
  bg: '#FFFFFF',
  surface: '#F7F8FA',
  text: '#111827',
  accent: '#2563EB',
};

function hexToRgb(hex: string): [number, number, number] {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{3,8}$/.test(clean)) return [255, 255, 255];
  let rgbHex = clean;
  if (clean.length === 3 || clean.length === 4) {
    rgbHex = clean
      .slice(0, 3)
      .split('')
      .map((c) => c + c)
      .join('');
  } else if (clean.length === 6 || clean.length === 8) {
    rgbHex = clean.slice(0, 6);
  } else {
    return [255, 255, 255];
  }
  const num = parseInt(rgbHex, 16);
  if (Number.isNaN(num)) return [255, 255, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function isDarkHex(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.5;
}

export function resolveActiveTheme(
  prefs: WorkspacePreferences,
  extraThemes: ThemePreset[] = []
): ThemePreset {
  if (prefs.themeId === 'custom') {
    const dark = isDarkHex(prefs.customTheme.bg);
    return {
      id: 'custom',
      name: '自定义主题',
      description: '个性化配色方案',
      mode: dark ? 'dark' : 'light',
      bg: prefs.customTheme.bg,
      surface: prefs.customTheme.surface,
      surfaceAlt: dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)',
      border: dark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.11)',
      text: prefs.customTheme.text,
      muted: dark ? 'rgba(226,232,240,0.65)' : 'rgba(51,65,85,0.68)',
      accent: prefs.customTheme.accent,
      codeBg: dark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)',
    };
  }

  const allThemes = [...THEME_PRESETS, ...extraThemes];
  const found = allThemes.find((t) => t.id === prefs.themeId);
  if (found && found.mode === prefs.colorMode) {
    return found;
  }

  // Fallback when user toggles global light/dark mode quickly
  return prefs.colorMode === 'dark' ? THEME_PRESETS[1] : THEME_PRESETS[0];
}

export function applyThemeToDocument(
  prefs: WorkspacePreferences,
  extraThemes: ThemePreset[] = []
): ThemePreset {
  const active = resolveActiveTheme(prefs, extraThemes);
  if (typeof document === 'undefined') return active;

  const root = document.documentElement;
  if (active.mode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }

  root.style.setProperty('--md-bg', active.bg);
  root.style.setProperty('--md-surface', active.surface);
  root.style.setProperty('--md-surface-alt', active.surfaceAlt);
  root.style.setProperty('--md-border', active.border);
  root.style.setProperty('--md-text', active.text);
  root.style.setProperty('--md-muted', active.muted);
  root.style.setProperty('--md-accent', active.accent);
  root.style.setProperty('--md-code-bg', active.codeBg);
  root.style.setProperty('--md-font-size', `${prefs.fontSize}px`);
  root.style.setProperty('--md-line-height', String(prefs.lineHeight));
  root.style.setProperty('--md-preview-width', `${prefs.previewWidth}px`);

  const fontStack =
    prefs.editorFont === 'mono'
      ? "'JetBrains Mono', 'Noto Sans SC', monospace"
      : prefs.editorFont === 'serif'
        ? "'Noto Serif SC', Georgia, serif"
        : "'Plus Jakarta Sans', 'Noto Sans SC', sans-serif";
  root.style.setProperty('--md-editor-font', fontStack);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', active.bg);
  }

  return active;
}

export function getPairedThemeForMode(
  currentThemeId: string,
  nextMode: ColorMode,
  extraThemes: ThemePreset[] = []
): string {
  if (currentThemeId === 'custom') return 'custom';
  const current = [...THEME_PRESETS, ...extraThemes].find((t) => t.id === currentThemeId);
  if (current && current.mode === nextMode) return current.id;
  return nextMode === 'dark' ? 'obsidian-dark' : 'minimal-light';
}
