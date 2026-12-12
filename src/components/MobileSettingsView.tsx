import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  ChevronRight,
  Cloud,
  Download,
  FileText,
  LogIn,
  LogOut,
  Moon,
  Palette,
  Printer,
  Puzzle,
  RefreshCw,
  Sun,
} from 'lucide-react';
import type {
  EditorFont,
  SyncState,
  ThemePreset,
  WorkspacePreferences,
} from '../types/editor';
import type { CustomPluginManifest, MoJianPlugin } from '../plugins/pluginApi';
import { THEME_PRESETS } from '../utils/themes';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { PluginManagerPanel } from './PluginManagerPanel';

type MobileSubPage = 'root' | 'theme' | 'plugins' | 'sync' | 'export';

interface MobileSettingsViewProps {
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
  onUpdatePrefs: (updater: (prev: WorkspacePreferences) => WorkspacePreferences) => void;
  onToggleDarkMode: () => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onForceSync: () => Promise<void>;
  onExportMd: () => void;
  onExportHtml: () => void;
  onPrintPdf: () => void;
}

const SUBPAGE_TITLES: Record<Exclude<MobileSubPage, 'root'>, string> = {
  theme: '外观与排版',
  plugins: '插件管理',
  sync: '云端同步',
  export: '导出与离线安装',
};

export const MobileSettingsView: React.FC<MobileSettingsViewProps> = ({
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
  onUpdatePrefs,
  onToggleDarkMode,
  onSignIn,
  onSignOut,
  onForceSync,
  onExportMd,
  onExportHtml,
  onPrintPdf,
}) => {
  const [subPage, setSubPage] = useState<MobileSubPage>('root');
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const combinedThemes = [...THEME_PRESETS, ...pluginThemes];
  const activeThemeName =
    combinedThemes.find((t) => t.id === prefs.themeId)?.name || '自定义主题';

  return (
    <div
      data-testid="mobile-settings-view"
      className="flex-1 min-h-0 flex flex-col overflow-hidden pb-14"
      style={{ backgroundColor: 'var(--md-bg)', color: 'var(--md-text)' }}
    >
      {/* Native Top Sub-Header when drilled down */}
      {subPage !== 'root' && (
        <div
          className="h-12 px-3 flex items-center gap-2 shrink-0"
          style={{
            backgroundColor: 'var(--md-surface)',
            borderBottom: '1px solid var(--md-border)',
          }}
        >
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            onClick={() => setSubPage('root')}
            aria-label="返回设置列表"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl cursor-pointer"
            style={{ color: 'var(--md-text)' }}
          >
            <ArrowLeft className="w-5 h-5" />
          </motion.button>
          <h2 className="text-base font-semibold">{SUBPAGE_TITLES[subPage]}</h2>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          {subPage === 'root' && (
            <motion.div
              key="root"
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -16 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="p-4 space-y-4"
            >
              {/* Quick Dark Mode Toggle Row */}
              <div
                className="rounded-2xl overflow-hidden"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <div className="px-4 py-3.5 min-h-[60px] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                      style={{ backgroundColor: 'var(--md-bg)' }}
                    >
                      {prefs.colorMode === 'dark' ? (
                        <Moon className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                      ) : (
                        <Sun className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                      )}
                    </div>
                    <div>
                      <div className="text-sm font-medium">深色模式</div>
                      <div className="text-xs" style={{ color: 'var(--md-muted)' }}>
                        {prefs.colorMode === 'dark' ? '夜间护眼深色界面' : '清新纸感浅色界面'}
                      </div>
                    </div>
                  </div>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.92 }}
                    role="switch"
                    aria-checked={prefs.colorMode === 'dark'}
                    aria-label="切换深色模式"
                    onClick={onToggleDarkMode}
                    className="w-12 h-7 rounded-full p-0.5 cursor-pointer flex items-center transition-colors shrink-0"
                    style={{
                      backgroundColor:
                        prefs.colorMode === 'dark' ? 'var(--md-accent)' : 'var(--md-surface-alt)',
                      justifyContent: prefs.colorMode === 'dark' ? 'flex-end' : 'flex-start',
                    }}
                  >
                    <motion.span
                      layout
                      transition={{ type: 'spring', stiffness: 520, damping: 32 }}
                      className="w-6 h-6 rounded-full bg-white shadow-xs block"
                    />
                  </motion.button>
                </div>
              </div>

              {/* Native Grouped Settings List (No desktop shortcuts clutter!) */}
              <div
                className="rounded-2xl divide-y overflow-hidden"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                }}
              >
                {(
                  [
                    {
                      id: 'theme' as const,
                      title: '外观与排版',
                      subtitle: `${activeThemeName} · ${prefs.fontSize}px`,
                      icon: <Palette className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />,
                    },
                    {
                      id: 'plugins' as const,
                      title: '插件管理',
                      subtitle:
                        allPlugins.length > 0
                          ? `已安装 ${allPlugins.length} 个插件`
                          : '导入 .json 或创建自定义命令',
                      icon: <Puzzle className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />,
                    },
                    {
                      id: 'sync' as const,
                      title: '云端同步',
                      subtitle: user ? user.email || '已开启实时同步' : '本地离线保存',
                      icon: <Cloud className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />,
                    },
                    {
                      id: 'export' as const,
                      title: '导出与离线安装',
                      subtitle: '导出 Markdown / HTML / PDF',
                      icon: <Download className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />,
                    },
                  ]
                ).map((row) => (
                  <motion.button
                    key={row.id}
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    onClick={() => setSubPage(row.id)}
                    className="w-full px-4 py-3.5 min-h-[62px] flex items-center justify-between gap-3 text-left cursor-pointer"
                    style={{ borderColor: 'var(--md-border)' }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: 'var(--md-bg)' }}
                      >
                        {row.icon}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium">{row.title}</div>
                        <div className="text-xs truncate" style={{ color: 'var(--md-muted)' }}>
                          {row.subtitle}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--md-muted)' }} />
                  </motion.button>
                ))}
              </div>
            </motion.div>
          )}

          {subPage === 'theme' && (
            <motion.div
              key="theme"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="p-4 space-y-5"
            >
              <div className="space-y-2.5">
                <div className="text-xs font-semibold px-1" style={{ color: 'var(--md-muted)' }}>
                  主题风格
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {combinedThemes.map((preset) => {
                    const active = prefs.themeId === preset.id;
                    return (
                      <motion.button
                        key={preset.id}
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        onClick={() =>
                          onUpdatePrefs((prev) => ({
                            ...prev,
                            themeId: preset.id,
                            colorMode: preset.mode,
                          }))
                        }
                        className="p-3.5 rounded-2xl text-left cursor-pointer"
                        style={{
                          backgroundColor: 'var(--md-surface)',
                          border: active
                            ? '1.5px solid var(--md-accent)'
                            : '1px solid var(--md-border)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold truncate">{preset.name}</span>
                          <span
                            className="w-4 h-4 rounded-full shrink-0 border border-black/15"
                            style={{ backgroundColor: preset.accent }}
                            aria-hidden="true"
                          />
                        </div>
                        <div className="text-[11px] mt-1 line-clamp-1" style={{ color: 'var(--md-muted)' }}>
                          {preset.mode === 'dark' ? '深色' : '浅色'}
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              <div
                className="p-4 rounded-2xl space-y-4"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <div className="space-y-2">
                  <span className="text-xs font-medium">字体风格</span>
                  <div
                    className="grid grid-cols-3 gap-1 p-1 rounded-xl"
                    style={{ backgroundColor: 'var(--md-bg)' }}
                  >
                    {(
                      [
                        { id: 'sans', label: '无衬线' },
                        { id: 'serif', label: '衬线体' },
                        { id: 'mono', label: '等宽' },
                      ] as Array<{ id: EditorFont; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdatePrefs((p) => ({ ...p, editorFont: opt.id }))}
                        className="py-2 text-xs font-medium rounded-lg cursor-pointer transition-colors"
                        style={{
                          backgroundColor:
                            prefs.editorFont === opt.id ? 'var(--md-surface)' : 'transparent',
                          color:
                            prefs.editorFont === opt.id ? 'var(--md-accent)' : 'var(--md-muted)',
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block space-y-2">
                  <div className="flex justify-between text-xs">
                    <span>正文字号</span>
                    <span className="font-mono tabular-nums" style={{ color: 'var(--md-muted)' }}>
                      {prefs.fontSize}px
                    </span>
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

                <label className="block space-y-2">
                  <div className="flex justify-between text-xs">
                    <span>段落行距</span>
                    <span className="font-mono tabular-nums" style={{ color: 'var(--md-muted)' }}>
                      {prefs.lineHeight.toFixed(1)}
                    </span>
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
              </div>
            </motion.div>
          )}

          {subPage === 'plugins' && (
            <motion.div
              key="plugins"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="p-4"
            >
              <PluginManagerPanel
                allPlugins={allPlugins}
                enabledPluginIds={enabledPluginIds}
                customManifests={customManifests}
                onTogglePlugin={onTogglePlugin}
                onInstallCustomPlugin={onInstallCustomPlugin}
                onRemoveCustomPlugin={onRemoveCustomPlugin}
                compact
              />
            </motion.div>
          )}

          {subPage === 'sync' && (
            <motion.div
              key="sync"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="p-4 space-y-4"
            >
              <div
                className="p-4 rounded-2xl space-y-4"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <div className="space-y-1">
                  <div className="text-sm font-semibold">
                    {user ? user.displayName || user.email || '已登录账号' : '当前为本地离线模式'}
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                    {user
                      ? `${user.email || ''} · ${syncMessage || (syncState === 'synced' ? '已实时同步' : '同步中')}`
                      : '登录后自动与 Windows 桌面端实时同步全部文档与主题设置。'}
                  </p>
                </div>

                {user ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      onClick={() => void onForceSync()}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl cursor-pointer"
                      style={{
                        backgroundColor: 'var(--md-bg)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      <RefreshCw className="w-4 h-4" />
                      立即同步
                    </motion.button>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      onClick={() => void onSignOut()}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl cursor-pointer text-red-600 dark:text-red-400"
                      style={{
                        backgroundColor: 'var(--md-bg)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      <LogOut className="w-4 h-4" />
                      退出登录
                    </motion.button>
                  </div>
                ) : (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    onClick={() => void onSignIn()}
                    className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--md-accent)' }}
                  >
                    <LogIn className="w-4 h-4" />
                    使用 Google 账号开启云同步
                  </motion.button>
                )}
              </div>
            </motion.div>
          )}

          {subPage === 'export' && (
            <motion.div
              key="export"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="p-4 space-y-4"
            >
              <div
                className="rounded-2xl divide-y overflow-hidden"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.985 }}
                  onClick={onExportMd}
                  className="w-full px-4 py-3.5 min-h-[56px] flex items-center gap-3 text-left cursor-pointer"
                  style={{ borderColor: 'var(--md-border)' }}
                >
                  <FileText className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                  <span className="text-sm font-medium">导出 Markdown 文件 (.md)</span>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.985 }}
                  onClick={onExportHtml}
                  className="w-full px-4 py-3.5 min-h-[56px] flex items-center gap-3 text-left cursor-pointer"
                  style={{ borderColor: 'var(--md-border)' }}
                >
                  <Download className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                  <span className="text-sm font-medium">导出离线网页 (.html)</span>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.985 }}
                  onClick={onPrintPdf}
                  className="w-full px-4 py-3.5 min-h-[56px] flex items-center gap-3 text-left cursor-pointer"
                  style={{ borderColor: 'var(--md-border)' }}
                >
                  <Printer className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                  <span className="text-sm font-medium">打印 / 另存为 PDF</span>
                </motion.button>
              </div>

              <div
                className="p-4 rounded-2xl space-y-3"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <div className="text-sm font-semibold">安装到手机桌面</div>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                  {isInstalled
                    ? '当前已以独立应用形态运行，支持完全离线写作。'
                    : isIOS
                      ? '在 Safari 浏览器底部点击「分享」按钮，选择「添加到主屏幕」即可离线使用。'
                      : '将墨简安装至手机主屏幕，获得全屏离线写作体验。'}
                </p>
                {isInstallable && !isInstalled && (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    onClick={() => void install()}
                    className="w-full min-h-[44px] rounded-xl text-xs font-medium text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--md-accent)' }}
                  >
                    立即安装到本设备
                  </motion.button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
