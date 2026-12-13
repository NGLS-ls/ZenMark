import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Code2,
  Download,
  Globe,
  Plus,
  Puzzle,
  Trash2,
  Upload,
} from 'lucide-react';
import type { CustomPluginManifest, MoJianPlugin } from '../plugins/pluginApi';
import { fetchPluginManifestFromUrl } from '../plugins/pluginManager';
import { triggerFileDownload } from '../utils/formatUtils';

interface PluginManagerPanelProps {
  allPlugins: MoJianPlugin[];
  enabledPluginIds: string[];
  customManifests: CustomPluginManifest[];
  onTogglePlugin: (pluginId: string, enabled: boolean) => void;
  onInstallCustomPlugin: (jsonText: string) => { ok: boolean; error?: string };
  onRemoveCustomPlugin: (pluginId: string) => void;
  compact?: boolean;
}

type InstallMode = 'none' | 'create' | 'json' | 'url';

export const PluginManagerPanel: React.FC<PluginManagerPanelProps> = ({
  allPlugins,
  enabledPluginIds,
  customManifests,
  onTogglePlugin,
  onInstallCustomPlugin,
  onRemoveCustomPlugin,
  compact = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [installMode, setInstallMode] = useState<InstallMode>('none');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create Plugin form state (real user input, zero mock defaults)
  const [pluginName, setPluginName] = useState('');
  const [pluginDesc, setPluginDesc] = useState('');
  const [cmdTitle, setCmdTitle] = useState('');
  const [cmdSnippet, setCmdSnippet] = useState('');

  // Raw JSON & Remote URL state
  const [jsonInput, setJsonInput] = useState('');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [loadingUrl, setLoadingUrl] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (!mountedRef.current) return;
      const text = typeof reader.result === 'string' ? reader.result : '';
      const res = onInstallCustomPlugin(text);
      setFeedback(
        res.ok
          ? { type: 'ok', text: `已从文件「${file.name}」安装插件并启用。` }
          : { type: 'err', text: res.error || '插件文件格式无效' }
      );
    };
    reader.onerror = () => {
      if (!mountedRef.current) return;
      setFeedback({ type: 'err', text: `读取文件「${file.name}」失败，请确认文件权限与编码。` });
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pluginName.trim() || !cmdTitle.trim() || !cmdSnippet.trim()) {
      setFeedback({ type: 'err', text: '请完整填写插件名称、斜杠命令名称以及插入内容。' });
      return;
    }

    const slug =
      pluginName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || `plugin-${Date.now().toString(36)}`;

    const manifest: CustomPluginManifest = {
      id: `${slug}-${Date.now().toString(36).slice(-4)}`,
      name: pluginName.trim(),
      version: '1.0.0',
      author: '本地创建',
      description: pluginDesc.trim() || `注册「/${cmdTitle.trim()}」自定义命令`,
      category: '编辑增强',
      snippets: [
        {
          id: 'cmd-1',
          title: cmdTitle.trim(),
          description: pluginDesc.trim() || `插入「${cmdTitle.trim()}」模板内容`,
          keywords: [cmdTitle.trim(), pluginName.trim()],
          content: cmdSnippet,
        },
      ],
    };

    const res = onInstallCustomPlugin(JSON.stringify(manifest));
    if (res.ok) {
      setPluginName('');
      setPluginDesc('');
      setCmdTitle('');
      setCmdSnippet('');
      setInstallMode('none');
      setFeedback({ type: 'ok', text: `插件「${manifest.name}」已创建并启用，在编辑器输入 / 即可调用。` });
    } else {
      setFeedback({ type: 'err', text: res.error || '创建失败' });
    }
  };

  const handleInstallRawJson = () => {
    if (!jsonInput.trim()) {
      setFeedback({ type: 'err', text: '请先粘贴插件 JSON 清单内容。' });
      return;
    }
    const res = onInstallCustomPlugin(jsonInput);
    if (res.ok) {
      setJsonInput('');
      setInstallMode('none');
      setFeedback({ type: 'ok', text: '插件已成功安装并生效。' });
    } else {
      setFeedback({ type: 'err', text: res.error || 'JSON 清单格式无效' });
    }
  };

  const handleFetchRemoteUrl = async () => {
    if (!remoteUrl.trim()) {
      setFeedback({ type: 'err', text: '请输入远程插件 JSON 地址。' });
      return;
    }
    setLoadingUrl(true);
    setFeedback(null);
    try {
      const text = await fetchPluginManifestFromUrl(remoteUrl);
      if (!mountedRef.current) return;
      const res = onInstallCustomPlugin(text);
      if (res.ok) {
        setRemoteUrl('');
        setInstallMode('none');
        setFeedback({ type: 'ok', text: '远程插件清单已校验并安装启用。' });
      } else {
        setFeedback({ type: 'err', text: res.error || '远程清单校验失败' });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : '无法加载远程插件清单',
      });
    } finally {
      if (mountedRef.current) {
        setLoadingUrl(false);
      }
    }
  };

  const handleExportPluginJson = (pluginId: string) => {
    const manifest = customManifests.find((m) => m.id === pluginId);
    if (!manifest) return;
    triggerFileDownload(
      `${manifest.id}.mojian-plugin.json`,
      JSON.stringify(manifest, null, 2),
      'application/json;charset=utf-8'
    );
  };

  return (
    <section className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleImportFile}
        className="hidden"
        aria-hidden="true"
      />

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h3 className="text-sm font-semibold">插件管理</h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--md-muted)' }}>
            {allPlugins.length > 0
              ? `已安装 ${allPlugins.length} 个插件，当前启用 ${enabledPluginIds.length} 个`
              : '通过本地文件、远程清单或自定义表单扩展斜杠命令与主题'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            onClick={() => {
              setFeedback(null);
              fileInputRef.current?.click();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: 'var(--md-surface)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-text)',
            }}
          >
            <Upload className="w-3.5 h-3.5" />
            导入 .json
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            onClick={() => {
              setFeedback(null);
              setInstallMode((m) => (m === 'create' ? 'none' : 'create'));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl text-white cursor-pointer whitespace-nowrap"
            style={{ backgroundColor: 'var(--md-accent)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            新建插件
          </motion.button>
        </div>
      </div>

      {/* Secondary install modes (URL / Raw JSON) */}
      <div className="flex items-center gap-3 text-xs" style={{ color: 'var(--md-muted)' }}>
        <button
          type="button"
          onClick={() => {
            setFeedback(null);
            setInstallMode((m) => (m === 'url' ? 'none' : 'url'));
          }}
          className="inline-flex items-center gap-1 hover:underline cursor-pointer"
          style={{ color: installMode === 'url' ? 'var(--md-accent)' : 'var(--md-muted)' }}
        >
          <Globe className="w-3.5 h-3.5" />
          从 URL 安装
        </button>
        <span aria-hidden="true">·</span>
        <button
          type="button"
          onClick={() => {
            setFeedback(null);
            setInstallMode((m) => (m === 'json' ? 'none' : 'json'));
          }}
          className="inline-flex items-center gap-1 hover:underline cursor-pointer"
          style={{ color: installMode === 'json' ? 'var(--md-accent)' : 'var(--md-muted)' }}
        >
          <Code2 className="w-3.5 h-3.5" />
          粘贴 JSON 清单
        </button>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`px-3.5 py-2.5 rounded-xl text-xs ${
            feedback.type === 'err'
              ? 'text-red-600 dark:text-red-400'
              : 'text-emerald-700 dark:text-emerald-400'
          }`}
          style={{
            backgroundColor:
              feedback.type === 'err'
                ? 'rgba(220, 38, 38, 0.08)'
                : 'rgba(16, 185, 129, 0.1)',
            border:
              feedback.type === 'err'
                ? '1px solid rgba(220, 38, 38, 0.25)'
                : '1px solid rgba(16, 185, 129, 0.25)',
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* Animated Installer Drawer */}
      <AnimatePresence mode="wait">
        {installMode === 'create' && (
          <motion.form
            key="create-form"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            onSubmit={handleCreateSubmit}
            className="p-4 rounded-2xl space-y-3"
            style={{
              backgroundColor: 'var(--md-surface)',
              border: '1px solid var(--md-border)',
            }}
          >
            <div className="text-xs font-semibold">创建自定义斜杠命令插件</div>
            <div className={`grid gap-2.5 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
              <label className="block space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                  插件名称 *
                </span>
                <input
                  type="text"
                  value={pluginName}
                  onChange={(e) => setPluginName(e.target.value)}
                  placeholder="例如：我的周报助手"
                  className="w-full px-3 py-2 text-xs rounded-xl outline-none"
                  style={{
                    backgroundColor: 'var(--md-bg)',
                    border: '1px solid var(--md-border)',
                    color: 'var(--md-text)',
                  }}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                  斜杠命令名称 *
                </span>
                <input
                  type="text"
                  value={cmdTitle}
                  onChange={(e) => setCmdTitle(e.target.value)}
                  placeholder="例如：插入本周进展"
                  className="w-full px-3 py-2 text-xs rounded-xl outline-none"
                  style={{
                    backgroundColor: 'var(--md-bg)',
                    border: '1px solid var(--md-border)',
                    color: 'var(--md-text)',
                  }}
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                插件说明（选填）
              </span>
              <input
                type="text"
                value={pluginDesc}
                onChange={(e) => setPluginDesc(e.target.value)}
                placeholder="简述该插件的用途"
                className="w-full px-3 py-2 text-xs rounded-xl outline-none"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                触发后插入的 Markdown 内容 *
              </span>
              <textarea
                value={cmdSnippet}
                onChange={(e) => setCmdSnippet(e.target.value)}
                rows={4}
                placeholder={'## 本周进展\n\n- [ ] 核心任务'}
                className="w-full p-3 text-xs font-mono rounded-xl outline-none resize-y"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setInstallMode('none')}
                className="px-3 py-1.5 text-xs rounded-xl cursor-pointer"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                }}
              >
                取消
              </button>
              <motion.button
                type="submit"
                whileTap={{ scale: 0.96 }}
                className="px-3.5 py-1.5 text-xs font-medium rounded-xl text-white cursor-pointer"
                style={{ backgroundColor: 'var(--md-accent)' }}
              >
                保存并启用
              </motion.button>
            </div>
          </motion.form>
        )}

        {installMode === 'url' && (
          <motion.div
            key="url-form"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="p-4 rounded-2xl space-y-3"
            style={{
              backgroundColor: 'var(--md-surface)',
              border: '1px solid var(--md-border)',
            }}
          >
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">远程插件清单地址（JSON Manifest URL）</span>
              <input
                type="url"
                value={remoteUrl}
                onChange={(e) => setRemoteUrl(e.target.value)}
                placeholder="https://example.com/my-plugin.json"
                className="w-full px-3 py-2 text-xs font-mono rounded-xl outline-none"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setInstallMode('none')}
                className="px-3 py-1.5 text-xs rounded-xl cursor-pointer"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                }}
              >
                取消
              </button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                disabled={loadingUrl}
                onClick={() => void handleFetchRemoteUrl()}
                className="px-3.5 py-1.5 text-xs font-medium rounded-xl text-white cursor-pointer disabled:opacity-60"
                style={{ backgroundColor: 'var(--md-accent)' }}
              >
                {loadingUrl ? '正在拉取...' : '拉取并安装'}
              </motion.button>
            </div>
          </motion.div>
        )}

        {installMode === 'json' && (
          <motion.div
            key="json-form"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="p-4 rounded-2xl space-y-3"
            style={{
              backgroundColor: 'var(--md-surface)',
              border: '1px solid var(--md-border)',
            }}
          >
            <div className="text-xs font-medium">
              粘贴符合规范的插件清单（需包含 id、name 以及 snippets 或 theme 字段）
            </div>
            <textarea
              value={jsonInput}
              onChange={(e) => setJsonInput(e.target.value)}
              rows={7}
              spellCheck={false}
              aria-label="自定义插件 JSON 清单"
              placeholder={'{\n  "id": "my-plugin",\n  "name": "我的插件",\n  "version": "1.0.0",\n  "description": "描述",\n  "snippets": [{ "id": "s1", "title": "命令名", "description": "说明", "content": "Markdown 文本" }]\n}'}
              className="w-full p-3 text-xs font-mono rounded-xl outline-none resize-y"
              style={{
                backgroundColor: 'var(--md-bg)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-text)',
              }}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setInstallMode('none')}
                className="px-3 py-1.5 text-xs rounded-xl cursor-pointer"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                }}
              >
                取消
              </button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={handleInstallRawJson}
                className="px-3.5 py-1.5 text-xs font-medium rounded-xl text-white cursor-pointer"
                style={{ backgroundColor: 'var(--md-accent)' }}
              >
                校验并安装
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Installed Plugins List (Zero Mock Items) */}
      {allPlugins.length === 0 ? (
        <div
          className="px-5 py-10 rounded-2xl text-center space-y-2.5"
          style={{
            backgroundColor: 'var(--md-surface)',
            border: '1px solid var(--md-border)',
          }}
        >
          <div
            className="w-10 h-10 rounded-2xl mx-auto flex items-center justify-center"
            style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
          >
            <Puzzle className="w-5 h-5" style={{ color: 'var(--md-muted)' }} />
          </div>
          <div className="text-sm font-medium">暂无已安装插件</div>
          <p className="text-xs max-w-sm mx-auto leading-relaxed" style={{ color: 'var(--md-muted)' }}>
            当前插件运行时已就绪，未预装任何模拟数据。您可以点击上方「导入 .json」加载本地插件包，或点击「新建插件」创建属于自己的斜杠命令扩展。
          </p>
        </div>
      ) : (
        <div
          className="divide-y rounded-2xl overflow-hidden"
          style={{ border: '1px solid var(--md-border)' }}
        >
          {allPlugins.map((plugin) => {
            const enabled = enabledPluginIds.includes(plugin.id);
            const capabilities: string[] = [];
            if (plugin.slashCommands?.length) capabilities.push(`${plugin.slashCommands.length} 条斜杠指令`);
            if (plugin.toolbarActions?.length) capabilities.push(`${plugin.toolbarActions.length} 个工具栏动作`);
            if (plugin.statusWidgets?.length) capabilities.push('状态栏微件');
            if (plugin.themes?.length) capabilities.push(`${plugin.themes.length} 套主题皮肤`);

            return (
              <div
                key={plugin.id}
                className="p-4 flex items-center justify-between gap-3"
                style={{ borderColor: 'var(--md-border)' }}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-sm truncate">{plugin.name}</span>
                    <span className="shrink-0" style={{ color: 'var(--md-muted)' }}>
                      v{plugin.version}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                    {plugin.description}
                  </p>
                  {capabilities.length > 0 && (
                    <div className="text-[11px]" style={{ color: 'var(--md-accent)' }}>
                      {capabilities.join(' · ')}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleExportPluginJson(plugin.id)}
                    aria-label={`导出插件 ${plugin.name}`}
                    title="导出 .json 插件包"
                    className="p-2 rounded-lg cursor-pointer hover:opacity-75"
                    style={{ color: 'var(--md-muted)' }}
                  >
                    <Download className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveCustomPlugin(plugin.id)}
                    aria-label={`卸载插件 ${plugin.name}`}
                    title="卸载插件"
                    className="p-2 rounded-lg hover:text-red-500 cursor-pointer"
                    style={{ color: 'var(--md-muted)' }}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    role="switch"
                    aria-checked={enabled}
                    aria-label={`${enabled ? '停用' : '启用'}插件「${plugin.name}」`}
                    onClick={() => onTogglePlugin(plugin.id, !enabled)}
                    className="w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer flex items-center"
                    style={{
                      backgroundColor: enabled ? 'var(--md-accent)' : 'var(--md-surface-alt)',
                      justifyContent: enabled ? 'flex-end' : 'flex-start',
                    }}
                  >
                    <motion.span
                      layout
                      transition={{ type: 'spring', stiffness: 500, damping: 32 }}
                      className="w-5 h-5 rounded-full bg-white shadow-xs block"
                    />
                  </motion.button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
