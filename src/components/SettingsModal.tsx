import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { User } from 'firebase/auth';
import {
  Check,
  Cloud,
  Copy,
  Download,
  FileText,
  GitPullRequest,
  Keyboard,
  LogIn,
  LogOut,
  Monitor,
  Palette,
  Printer,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Sun,
  Moon,
  X,
} from 'lucide-react';
import type {
  EditorFont,
  ShortcutActionId,
  SyncState,
  ThemePreset,
  WorkspacePreferences,
} from '../types/editor';
import { DEFAULT_CUSTOM_THEME, THEME_PRESETS } from '../utils/themes';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_METADATA,
  findShortcutConflict,
  formatKeyboardEvent,
} from '../utils/shortcuts';
import type { CustomPluginManifest, MoJianPlugin } from '../plugins/pluginApi';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { PluginManagerPanel } from './PluginManagerPanel';

export type SettingsTab = 'theme' | 'shortcuts' | 'plugins' | 'sync' | 'packaging';

interface SettingsModalProps {
  open: boolean;
  initialTab: SettingsTab;
  prefs: WorkspacePreferences;
  user: User | null;
  syncState: SyncState;
  syncMessage: string;
  allPlugins: MoJianPlugin[];
  enabledPluginIds: string[];
  customManifests: CustomPluginManifest[];
  pluginThemes: ThemePreset[];
  onTogglePlugin: (pluginId: string, enabled: boolean) => void;
  onInstallCustomPlugin: (jsonText: string) => { ok: boolean; error?: string };
  onRemoveCustomPlugin: (pluginId: string) => void;
  onClose: () => void;
  onUpdatePrefs: (updater: (prev: WorkspacePreferences) => WorkspacePreferences) => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onForceSync: () => Promise<void>;
  onExportMd: () => void;
  onExportHtml: () => void;
  onPrintPdf: () => void;
}

const BUILD_COMMANDS = {
  windowsExe: `npm ci\nnpm run build\nnpx --yes electron-builder --win portable --config electron-builder.yml`,
  androidApk: `npm ci\nnpm run build\nnpm install --no-save @capacitor/core @capacitor/cli @capacitor/android\nnpx cap add android && npx cap sync android\ncd android && ./gradlew assembleDebug`,
  releaseTag: `git tag v1.0.0\ngit push origin v1.0.0`,
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab,
  prefs,
  user,
  syncState,
  syncMessage,
  allPlugins,
  enabledPluginIds,
  customManifests,
  pluginThemes,
  onTogglePlugin,
  onInstallCustomPlugin,
  onRemoveCustomPlugin,
  onClose,
  onUpdatePrefs,
  onSignIn,
  onSignOut,
  onForceSync,
  onExportMd,
  onExportHtml,
  onPrintPdf,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [recordingAction, setRecordingAction] = useState<ShortcutActionId | null>(null);
  const [conflictWarning, setConflictWarning] = useState<string>('');
  const [copiedCmd, setCopiedCmd] = useState<string>('');
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setRecordingAction(null);
      setConflictWarning('');
    }
  }, [open, initialTab]);

  // Capture custom keyboard shortcut when recording
  useEffect(() => {
    if (!recordingAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        setRecordingAction(null);
        setConflictWarning('');
        return;
      }

      const formatted = formatKeyboardEvent(e);
      if (!formatted) return;

      const conflict = findShortcutConflict(prefs.shortcuts, recordingAction, formatted);
      if (conflict) {
        const conflictMeta = SHORTCUT_METADATA.find((m) => m.id === conflict);
        setConflictWarning(`快捷键 ${formatted} 已被「${conflictMeta?.label || conflict}」占用，请换一个组合键`);
        return;
      }

      setConflictWarning('');
      onUpdatePrefs((prev) => ({
        ...prev,
        shortcuts: { ...prev.shortcuts, [recordingAction]: formatted },
      }));
      setRecordingAction(null);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recordingAction, prefs.shortcuts, onUpdatePrefs]);

  if (!open) return null;

  const copyCommand = async (key: string, text: string) => {
    if (!navigator.clipboard) return;
    await navigator.clipboard.writeText(text);
    setCopiedCmd(key);
    window.setTimeout(() => setCopiedCmd(''), 1600);
  };

  const combinedThemes = [...THEME_PRESETS, ...pluginThemes];

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'theme', label: '外观与主题', icon: <Palette className="w-4 h-4" /> },
    { id: 'plugins', label: '插件管理', icon: <Puzzle className="w-4 h-4" /> },
    { id: 'shortcuts', label: '快捷键设置', icon: <Keyboard className="w-4 h-4" /> },
    { id: 'sync', label: '云端同步', icon: <Cloud className="w-4 h-4" /> },
    { id: 'packaging', label: '打包与 CI/CD', icon: <Smartphone className="w-4 h-4" /> },
  ];

  return (
    <AnimatePresence>
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/50 backdrop-blur-xs"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.97, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97, y: 12 }}
          transition={{ type: 'spring', stiffness: 440, damping: 34 }}
          className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl overflow-hidden shadow-2xl"
          style={{
            backgroundColor: 'var(--md-bg)',
            border: '1px solid var(--md-border)',
            color: 'var(--md-text)',
          }}
        >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-4 px-5 py-3.5 shrink-0"
          style={{ borderBottom: '1px solid var(--md-border)' }}
        >
          <h2 id="settings-modal-title" className="text-base font-semibold">
            工作区设置、插件管理与双端交付
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置窗口"
            className="p-2 rounded-lg cursor-pointer hover:opacity-75"
            style={{ color: 'var(--md-muted)' }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body layout */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left Tab Nav */}
          <nav
            aria-label="设置分类"
            className="flex md:flex-col gap-1 p-2.5 md:w-52 overflow-x-auto shrink-0"
            style={{
              backgroundColor: 'var(--md-surface)',
              borderBottom: '1px solid var(--md-border)',
              borderRight: '1px solid var(--md-border)',
            }}
          >
            {tabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer text-left"
                  style={{
                    backgroundColor: active ? 'var(--md-bg)' : 'transparent',
                    color: active ? 'var(--md-accent)' : 'var(--md-text)',
                    border: active ? '1px solid var(--md-border)' : '1px solid transparent',
                  }}
                >
                  {t.icon}
                  {t.label}
                </button>
              );
            })}
          </nav>

          {/* Right Tab Content */}
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
            {activeTab === 'theme' && (
              <>
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold">色彩模式与主题（含插件扩展皮肤）</h3>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--md-muted)' }}>
                        共 {combinedThemes.length} 套可用主题，开启主题插件可继续扩展
                      </p>
                    </div>
                    <div
                      className="inline-flex p-0.5 rounded-lg"
                      style={{ backgroundColor: 'var(--md-surface-alt)' }}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onUpdatePrefs((prev) => ({
                            ...prev,
                            colorMode: 'light',
                            themeId: prev.themeId === 'custom' ? 'custom' : 'minimal-light',
                          }))
                        }
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
                        style={{
                          backgroundColor: prefs.colorMode === 'light' ? 'var(--md-bg)' : 'transparent',
                          color: prefs.colorMode === 'light' ? 'var(--md-text)' : 'var(--md-muted)',
                        }}
                      >
                        <Sun className="w-3.5 h-3.5" />
                        浅色
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdatePrefs((prev) => ({
                            ...prev,
                            colorMode: 'dark',
                            themeId: prev.themeId === 'custom' ? 'custom' : 'obsidian-dark',
                          }))
                        }
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
                        style={{
                          backgroundColor: prefs.colorMode === 'dark' ? 'var(--md-bg)' : 'transparent',
                          color: prefs.colorMode === 'dark' ? 'var(--md-text)' : 'var(--md-muted)',
                        }}
                      >
                        <Moon className="w-3.5 h-3.5" />
                        深色
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {combinedThemes.map((preset) => {
                      const active = prefs.themeId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            onUpdatePrefs((prev) => ({
                              ...prev,
                              themeId: preset.id,
                              colorMode: preset.mode,
                            }))
                          }
                          className="text-left p-3 rounded-xl transition-colors cursor-pointer"
                          style={{
                            backgroundColor: 'var(--md-surface)',
                            border: active
                              ? '1.5px solid var(--md-accent)'
                              : '1px solid var(--md-border)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold">{preset.name}</span>
                            <div className="flex items-center gap-1" aria-hidden="true">
                              <span
                                className="w-3.5 h-3.5 rounded-full border border-black/15"
                                style={{ backgroundColor: preset.bg }}
                              />
                              <span
                                className="w-3.5 h-3.5 rounded-full border border-black/15"
                                style={{ backgroundColor: preset.accent }}
                              />
                            </div>
                          </div>
                          <p className="text-[11px] mt-1 leading-snug" style={{ color: 'var(--md-muted)' }}>
                            {preset.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Custom Palette Builder */}
                <section
                  className="pt-5 space-y-3"
                  style={{ borderTop: '1px solid var(--md-border)' }}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold">自定义主题配色</h3>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--md-muted)' }}>
                        自由设定画布、面板、正文与强调色，并随账号云端同步
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdatePrefs((prev) => ({
                          ...prev,
                          themeId: 'minimal-light',
                          colorMode: 'light',
                          customTheme: DEFAULT_CUSTOM_THEME,
                        }))
                      }
                      className="text-xs cursor-pointer hover:underline"
                      style={{ color: 'var(--md-muted)' }}
                    >
                      重置配色
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {(
                      [
                        { key: 'bg', label: '主画布背景' },
                        { key: 'surface', label: '侧栏与工具栏' },
                        { key: 'text', label: '正文文字' },
                        { key: 'accent', label: '主强调色' },
                      ] as const
                    ).map((field) => (
                      <label
                        key={field.key}
                        className="flex flex-col gap-1.5 p-2.5 rounded-xl text-xs cursor-pointer"
                        style={{
                          backgroundColor: 'var(--md-surface)',
                          border: '1px solid var(--md-border)',
                        }}
                      >
                        <span style={{ color: 'var(--md-muted)' }}>{field.label}</span>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={prefs.customTheme[field.key]}
                            onChange={(e) => {
                              const val = e.target.value;
                              onUpdatePrefs((prev) => ({
                                ...prev,
                                themeId: 'custom',
                                customTheme: { ...prev.customTheme, [field.key]: val },
                              }));
                            }}
                            className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent p-0"
                          />
                          <span className="font-mono text-[11px] tabular-nums uppercase">
                            {prefs.customTheme[field.key]}
                          </span>
                        </div>
                      </label>
                    ))}
                  </div>
                </section>

                {/* Typography */}
                <section
                  className="pt-5 space-y-4"
                  style={{ borderTop: '1px solid var(--md-border)' }}
                >
                  <h3 className="text-sm font-semibold">排版与字号参数</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <span className="text-xs" style={{ color: 'var(--md-muted)' }}>
                        正文默认字体风格
                      </span>
                      <div
                        className="grid grid-cols-3 gap-1 p-1 rounded-lg"
                        style={{ backgroundColor: 'var(--md-surface)' }}
                      >
                        {(
                          [
                            { id: 'sans', label: '极简无衬线' },
                            { id: 'serif', label: '书卷衬线' },
                            { id: 'mono', label: '等宽字体' },
                          ] as Array<{ id: EditorFont; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onUpdatePrefs((p) => ({ ...p, editorFont: opt.id }))}
                            className="py-1.5 text-xs font-medium rounded-md cursor-pointer"
                            style={{
                              backgroundColor: prefs.editorFont === opt.id ? 'var(--md-bg)' : 'transparent',
                              color: prefs.editorFont === opt.id ? 'var(--md-text)' : 'var(--md-muted)',
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="space-y-1.5 block">
                      <div className="flex justify-between text-xs">
                        <span style={{ color: 'var(--md-muted)' }}>基础字号</span>
                        <span className="font-mono tabular-nums">{prefs.fontSize}px</span>
                      </div>
                      <input
                        type="range"
                        min={13}
                        max={20}
                        step={1}
                        value={prefs.fontSize}
                        onChange={(e) =>
                          onUpdatePrefs((p) => ({ ...p, fontSize: Number(e.target.value) }))
                        }
                        className="w-full accent-blue-600 cursor-pointer"
                      />
                    </label>

                    <label className="space-y-1.5 block">
                      <div className="flex justify-between text-xs">
                        <span style={{ color: 'var(--md-muted)' }}>段落行高</span>
                        <span className="font-mono tabular-nums">{prefs.lineHeight.toFixed(1)}</span>
                      </div>
                      <input
                        type="range"
                        min={1.4}
                        max={2.1}
                        step={0.1}
                        value={prefs.lineHeight}
                        onChange={(e) =>
                          onUpdatePrefs((p) => ({ ...p, lineHeight: Number(e.target.value) }))
                        }
                        className="w-full accent-blue-600 cursor-pointer"
                      />
                    </label>

                    <label className="space-y-1.5 block">
                      <div className="flex justify-between text-xs">
                        <span style={{ color: 'var(--md-muted)' }}>页面内容最大宽度</span>
                        <span className="font-mono tabular-nums">{prefs.previewWidth}px</span>
                      </div>
                      <input
                        type="range"
                        min={640}
                        max={1100}
                        step={20}
                        value={prefs.previewWidth}
                        onChange={(e) =>
                          onUpdatePrefs((p) => ({ ...p, previewWidth: Number(e.target.value) }))
                        }
                        className="w-full accent-blue-600 cursor-pointer"
                      />
                    </label>
                  </div>
                </section>
              </>
            )}

            {activeTab === 'plugins' && (
              <PluginManagerPanel
                allPlugins={allPlugins}
                enabledPluginIds={enabledPluginIds}
                customManifests={customManifests}
                onTogglePlugin={onTogglePlugin}
                onInstallCustomPlugin={onInstallCustomPlugin}
                onRemoveCustomPlugin={onRemoveCustomPlugin}
              />
            )}

            {activeTab === 'shortcuts' && (
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">自定义快捷键</h3>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--md-muted)' }}>
                      点击任意快捷键按钮，然后按下新的组合键（按 Esc 取消录制）
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRecordingAction(null);
                      setConflictWarning('');
                      onUpdatePrefs((p) => ({ ...p, shortcuts: { ...DEFAULT_SHORTCUTS } }));
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                    style={{
                      backgroundColor: 'var(--md-surface)',
                      border: '1px solid var(--md-border)',
                    }}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    恢复默认
                  </button>
                </div>

                {conflictWarning && (
                  <div
                    role="alert"
                    className="px-3.5 py-2.5 rounded-xl text-xs text-red-600 dark:text-red-400"
                    style={{
                      backgroundColor: 'rgba(220, 38, 38, 0.08)',
                      border: '1px solid rgba(220, 38, 38, 0.25)',
                    }}
                  >
                    {conflictWarning}
                  </div>
                )}

                <div
                  className="divide-y rounded-xl overflow-hidden"
                  style={{ border: '1px solid var(--md-border)' }}
                >
                  {SHORTCUT_METADATA.map((item) => {
                    const isRecording = recordingAction === item.id;
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-4 py-2.5"
                        style={{ borderColor: 'var(--md-border)' }}
                      >
                        <div>
                          <div className="text-xs font-medium">{item.label}</div>
                          <div className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                            {item.category}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setConflictWarning('');
                            setRecordingAction(isRecording ? null : item.id);
                          }}
                          aria-label={`修改「${item.label}」快捷键，当前为 ${prefs.shortcuts[item.id]}`}
                          className="min-w-[126px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg transition-colors cursor-pointer text-center"
                          style={{
                            backgroundColor: isRecording ? 'var(--md-accent)' : 'var(--md-surface)',
                            color: isRecording ? '#FFFFFF' : 'var(--md-text)',
                            border: '1px solid var(--md-border)',
                          }}
                        >
                          {isRecording ? '请按下组合键...' : prefs.shortcuts[item.id]}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {activeTab === 'sync' && (
              <section className="space-y-5">
                <div>
                  <h3 className="text-sm font-semibold">跨端云同步（Windows / Android）</h3>
                  <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                    使用 Google 账号登录后，您的全部 Markdown 文档、主题配色与自定义快捷键都将通过 Firebase Firestore 实时同步至多端设备。
                  </p>
                </div>

                <div
                  className="p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  style={{
                    backgroundColor: 'var(--md-surface)',
                    border: '1px solid var(--md-border)',
                  }}
                >
                  <div className="space-y-1">
                    <div className="text-sm font-medium">
                      {user ? user.displayName || user.email || '已登录用户' : '当前为本地离线模式'}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--md-muted)' }}>
                      {user
                        ? `${user.email || ''} · 状态：${syncMessage || (syncState === 'synced' ? '已与云端同步' : '同步中')}`
                        : '登录后自动合并本地文档并在 Windows 与 Android 间实时同步'}
                    </div>
                  </div>

                  {user ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void onForceSync()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap"
                        style={{
                          backgroundColor: 'var(--md-bg)',
                          border: '1px solid var(--md-border)',
                        }}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        立即同步
                      </button>
                      <button
                        type="button"
                        onClick={() => void onSignOut()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap text-red-600 dark:text-red-400"
                        style={{
                          backgroundColor: 'var(--md-bg)',
                          border: '1px solid var(--md-border)',
                        }}
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        退出登录
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void onSignIn()}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg text-white cursor-pointer whitespace-nowrap shrink-0"
                      style={{ backgroundColor: 'var(--md-accent)' }}
                    >
                      <LogIn className="w-4 h-4" />
                      使用 Google 账号开启云同步
                    </button>
                  )}
                </div>
              </section>
            )}

            {activeTab === 'packaging' && (
              <section className="space-y-5">
                <div className="space-y-2.5">
                  <h3 className="text-sm font-semibold">导出当前文档</h3>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={onExportMd}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg cursor-pointer"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      导出 Markdown (.md)
                    </button>
                    <button
                      type="button"
                      onClick={onExportHtml}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg cursor-pointer"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      <Download className="w-3.5 h-3.5" />
                      导出独立网页 (.html)
                    </button>
                    <button
                      type="button"
                      onClick={onPrintPdf}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg cursor-pointer"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      <Printer className="w-3.5 h-3.5" />
                      打印 / 另存为 PDF
                    </button>
                  </div>
                </div>

                {/* GitHub CI/CD Automation */}
                <div
                  className="p-4 rounded-xl space-y-2.5"
                  style={{
                    backgroundColor: 'var(--md-surface)',
                    border: '1px solid var(--md-border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <GitPullRequest className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                      GitHub Actions CI/CD 自动化流水线（已就绪）
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyCommand('tag', BUILD_COMMANDS.releaseTag)}
                      className="inline-flex items-center gap-1 text-[11px] cursor-pointer"
                      style={{ color: 'var(--md-muted)' }}
                    >
                      {copiedCmd === 'tag' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedCmd === 'tag' ? '已复制' : '复制发版命令'}
                    </button>
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                    仓库已内置两套流水线：<code className="font-mono">.github/workflows/ci.yml</code>（每次 Push/PR 自动执行 TypeScript 检查、单元测试、Firestore 规则安全审计与 Web 构建）及{' '}
                    <code className="font-mono">.github/workflows/release-dual-platform.yml</code>（推送 <code className="font-mono">v*</code> 标签自动并行编译 Windows 便携 <code className="font-mono">.exe</code> 与 Android <code className="font-mono">.apk</code>、生成 SHA-256 校验并发布 GitHub Release）。
                  </p>
                  <pre
                    className="p-2.5 rounded-lg text-[11px] font-mono overflow-x-auto leading-relaxed"
                    style={{
                      backgroundColor: 'var(--md-bg)',
                      border: '1px solid var(--md-border)',
                    }}
                  >
                    {BUILD_COMMANDS.releaseTag}
                  </pre>
                </div>

                {/* PWA Install */}
                <div
                  className="p-4 rounded-xl space-y-2"
                  style={{
                    backgroundColor: 'var(--md-surface)',
                    border: '1px solid var(--md-border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-xs font-semibold">即时安装为独立应用（PWA）</h4>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--md-muted)' }}>
                        支持在 Android Chrome 与 Windows Edge/Chrome 一键安装离线独立运行。
                      </p>
                    </div>
                    {isInstalled ? (
                      <span className="text-xs font-medium" style={{ color: 'var(--md-accent)' }}>
                        当前已以独立应用运行
                      </span>
                    ) : isInstallable ? (
                      <button
                        type="button"
                        onClick={() => void install()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg text-white cursor-pointer whitespace-nowrap"
                        style={{ backgroundColor: 'var(--md-accent)' }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        立即安装到本设备
                      </button>
                    ) : isIOS ? (
                      <button
                        type="button"
                        onClick={() => setShowIOSGuide((v) => !v)}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer"
                        style={{
                          backgroundColor: 'var(--md-bg)',
                          border: '1px solid var(--md-border)',
                        }}
                      >
                        查看安装指引
                      </button>
                    ) : (
                      <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        可在浏览器地址栏点击「安装应用」
                      </span>
                    )}
                  </div>
                  {showIOSGuide && (
                    <p className="text-xs pt-1" style={{ color: 'var(--md-muted)' }}>
                      在 Safari 点击「分享」并选择「添加到主屏幕」。
                    </p>
                  )}
                </div>

                {/* Local Build Commands */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <div
                    className="p-4 rounded-xl space-y-2"
                    style={{
                      backgroundColor: 'var(--md-surface)',
                      border: '1px solid var(--md-border)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <Monitor className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                        Windows 便携 EXE 本地构建
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyCommand('win', BUILD_COMMANDS.windowsExe)}
                        className="inline-flex items-center gap-1 text-[11px] cursor-pointer"
                        style={{ color: 'var(--md-muted)' }}
                      >
                        {copiedCmd === 'win' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedCmd === 'win' ? '已复制' : '复制'}
                      </button>
                    </div>
                    <pre
                      className="p-2.5 rounded-lg text-[11px] font-mono overflow-x-auto leading-relaxed"
                      style={{
                        backgroundColor: 'var(--md-bg)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      {BUILD_COMMANDS.windowsExe}
                    </pre>
                  </div>

                  <div
                    className="p-4 rounded-xl space-y-2"
                    style={{
                      backgroundColor: 'var(--md-surface)',
                      border: '1px solid var(--md-border)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <Smartphone className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                        Android APK 本地构建
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyCommand('apk', BUILD_COMMANDS.androidApk)}
                        className="inline-flex items-center gap-1 text-[11px] cursor-pointer"
                        style={{ color: 'var(--md-muted)' }}
                      >
                        {copiedCmd === 'apk' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedCmd === 'apk' ? '已复制' : '复制'}
                      </button>
                    </div>
                    <pre
                      className="p-2.5 rounded-lg text-[11px] font-mono overflow-x-auto leading-relaxed"
                      style={{
                        backgroundColor: 'var(--md-bg)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      {BUILD_COMMANDS.androidApk}
                    </pre>
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
