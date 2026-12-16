import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Bold,
  CheckSquare,
  ChevronDown,
  Code,
  Download,
  FileCode2,
  GitBranch,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Printer,
  Quote,
  Search,
  ShieldCheck,
  Sigma,
  Sparkles,
  Strikethrough,
  Table2,
  FileText,
} from 'lucide-react';
import type { MarkdownEditCommand } from '../utils/shortcuts';
import type { ActiveFormatState } from './LiveMarkdownEditor';
import type { PluginCommandContext, PluginToolbarAction } from '../plugins/pluginApi';

interface FormatToolbarProps {
  activeFormat?: ActiveFormatState;
  onCommand: (cmd: MarkdownEditCommand, payload?: { rows?: number; cols?: number; lang?: string }) => void;
  onOpenDiagramBuilder: () => void;
  onOpenSlashMenu: () => void;
  onToggleFindReplace: () => void;
  rawDrawerOpen: boolean;
  onToggleRawDrawer: () => void;
  onExportMd?: () => void;
  onExportHtml?: () => void;
  onPrintPdf?: () => void;
  pluginActions: PluginToolbarAction[];
  pluginContext: PluginCommandContext;
}

export const FormatToolbar: React.FC<FormatToolbarProps> = React.memo(({
  activeFormat,
  onCommand,
  onOpenDiagramBuilder,
  onOpenSlashMenu,
  onToggleFindReplace,
  rawDrawerOpen,
  onToggleRawDrawer,
  onExportMd,
  onExportHtml,
  onPrintPdf,
  pluginActions,
  pluginContext,
}) => {
  const [showTablePicker, setShowTablePicker] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [hoverSize, setHoverSize] = useState<{ r: number; c: number }>({ r: 3, c: 3 });
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const tablePickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showExportMenu && !showTablePicker) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (showExportMenu && exportMenuRef.current && !exportMenuRef.current.contains(target)) {
        setShowExportMenu(false);
      }
      if (showTablePicker && tablePickerRef.current && !tablePickerRef.current.contains(target)) {
        setShowTablePicker(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowExportMenu(false);
        setShowTablePicker(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showExportMenu, showTablePicker]);

  const desktopItems: Array<{
    id: MarkdownEditCommand;
    label: string;
    active?: boolean;
    icon: React.ReactNode;
  }> = [
    { id: 'h1', label: '一级标题', active: activeFormat?.h1, icon: <Heading1 className="w-4 h-4" /> },
    { id: 'h2', label: '二级标题', active: activeFormat?.h2, icon: <Heading2 className="w-4 h-4" /> },
    { id: 'h3', label: '三级标题', active: activeFormat?.h3, icon: <Heading3 className="w-4 h-4" /> },
    { id: 'bold', label: '加粗', active: activeFormat?.bold, icon: <Bold className="w-4 h-4" /> },
    { id: 'italic', label: '斜体', active: activeFormat?.italic, icon: <Italic className="w-4 h-4" /> },
    { id: 'strikethrough', label: '删除线', active: activeFormat?.strike, icon: <Strikethrough className="w-4 h-4" /> },
    { id: 'inlineCode', label: '行内代码', active: activeFormat?.code, icon: <Code className="w-4 h-4" /> },
    { id: 'codeBlock', label: '代码块', active: activeFormat?.codeBlock, icon: <FileCode2 className="w-4 h-4" /> },
    { id: 'quote', label: '引用块', active: activeFormat?.quote, icon: <Quote className="w-4 h-4" /> },
    { id: 'ul', label: '无序列表', active: activeFormat?.ul, icon: <List className="w-4 h-4" /> },
    { id: 'ol', label: '有序列表', active: activeFormat?.ol, icon: <ListOrdered className="w-4 h-4" /> },
    { id: 'checklist', label: '任务列表', active: activeFormat?.checklist, icon: <CheckSquare className="w-4 h-4" /> },
    { id: 'link', label: '超链接', active: activeFormat?.link, icon: <Link2 className="w-4 h-4" /> },
    { id: 'image', label: '插入图片', icon: <ImagePlus className="w-4 h-4" /> },
    { id: 'mathBlock', label: '数学公式 (KaTeX)', icon: <Sigma className="w-4 h-4" /> },
    { id: 'hr', label: '分割线', icon: <Minus className="w-4 h-4" /> },
  ];

  // Simplified native mobile quick-action strip (only essential touch controls)
  const mobileQuickItems: Array<{
    id: string;
    label: string;
    active?: boolean;
    icon: React.ReactNode;
    onClick: () => void;
  }> = [
    {
      id: 'h2',
      label: '标题',
      active: activeFormat?.h1 || activeFormat?.h2 || activeFormat?.h3,
      icon: <Heading2 className="w-4 h-4" />,
      onClick: () => onCommand(activeFormat?.h2 ? 'h3' : activeFormat?.h3 ? 'h1' : 'h2'),
    },
    {
      id: 'bold',
      label: '加粗',
      active: activeFormat?.bold,
      icon: <Bold className="w-4 h-4" />,
      onClick: () => onCommand('bold'),
    },
    {
      id: 'checklist',
      label: '待办',
      active: activeFormat?.checklist,
      icon: <CheckSquare className="w-4 h-4" />,
      onClick: () => onCommand('checklist'),
    },
    {
      id: 'ul',
      label: '列表',
      active: activeFormat?.ul,
      icon: <List className="w-4 h-4" />,
      onClick: () => onCommand('ul'),
    },
    {
      id: 'image',
      label: '图片',
      icon: <ImagePlus className="w-4 h-4" />,
      onClick: () => onCommand('image'),
    },
    {
      id: 'link',
      label: '链接',
      active: activeFormat?.link,
      icon: <Link2 className="w-4 h-4" />,
      onClick: () => onCommand('link'),
    },
    {
      id: 'codeBlock',
      label: '代码',
      active: activeFormat?.codeBlock,
      icon: <FileCode2 className="w-4 h-4" />,
      onClick: () => onCommand('codeBlock'),
    },
    {
      id: 'table',
      label: '表格',
      active: activeFormat?.inTable,
      icon: <Table2 className="w-4 h-4" />,
      onClick: () => onCommand('table', { rows: 3, cols: 3 }),
    },
    {
      id: 'math',
      label: '公式',
      icon: <Sigma className="w-4 h-4" />,
      onClick: () => onCommand('mathBlock'),
    },
    {
      id: 'slash',
      label: '命令',
      icon: <Sparkles className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />,
      onClick: onOpenSlashMenu,
    },
  ];

  return (
    <>
      {/* Native Simplified Mobile Quick-Action Strip (< 768px) */}
      <div
        role="toolbar"
        aria-label="移动端快捷格式栏"
        className="flex md:hidden items-center gap-1 px-2.5 py-1.5 overflow-x-auto shrink-0 no-print"
        style={{
          backgroundColor: 'var(--md-surface)',
          borderBottom: '1px solid var(--md-border)',
        }}
      >
        {mobileQuickItems.map((item) => (
          <motion.button
            key={item.id}
            type="button"
            whileTap={{ scale: 0.9 }}
            onClick={item.onClick}
            aria-label={item.label}
            aria-pressed={item.active}
            className="min-h-[38px] px-2.5 flex items-center gap-1 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            style={{
              color: item.active ? 'var(--md-accent)' : 'var(--md-text)',
              backgroundColor: item.active ? 'var(--md-bg)' : 'transparent',
            }}
          >
            {item.icon}
            <span>{item.label}</span>
          </motion.button>
        ))}
      </div>

      {/* Desktop Full Format Toolbar (>= 768px) */}
      <div
        role="toolbar"
        aria-label="Markdown 格式工具栏"
        className="hidden md:flex relative items-center justify-between gap-2 px-3 py-1.5 shrink-0 no-print"
        style={{
          backgroundColor: 'var(--md-surface)',
          borderBottom: '1px solid var(--md-border)',
        }}
      >
        <div className="flex items-center gap-0.5 min-w-0 overflow-x-auto no-scrollbar">
          {desktopItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onCommand(item.id)}
              aria-label={item.label}
              aria-pressed={item.active}
              title={item.label}
              className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-md transition-colors cursor-pointer hover:opacity-80"
              style={{
                color: item.active ? 'var(--md-accent)' : 'var(--md-text)',
                backgroundColor: item.active ? 'var(--md-bg)' : 'transparent',
              }}
            >
              {item.icon}
            </button>
          ))}

          {/* Visual Interactive Table Grid Picker */}
          <div ref={tablePickerRef} className="relative">
            <button
              type="button"
              onClick={() => setShowTablePicker((v) => !v)}
              aria-label="插入表格"
              aria-expanded={showTablePicker}
              title="插入可编辑表格"
              className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-md transition-colors cursor-pointer hover:opacity-80"
              style={{
                color: showTablePicker || activeFormat?.inTable ? 'var(--md-accent)' : 'var(--md-text)',
                backgroundColor: activeFormat?.inTable ? 'var(--md-bg)' : 'transparent',
              }}
            >
              <Table2 className="w-4 h-4" />
            </button>

            {showTablePicker && (
              <div
                className="absolute left-0 top-full mt-1.5 z-40 p-3 rounded-xl shadow-lg w-48"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-medium">插入交互表格</span>
                  <span className="tabular-nums" style={{ color: 'var(--md-muted)' }}>
                    {hoverSize.r} 行 × {hoverSize.c} 列
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {Array.from({ length: 30 }, (_, idx) => {
                    const r = Math.floor(idx / 6) + 1;
                    const c = (idx % 6) + 1;
                    const active = r <= hoverSize.r && c <= hoverSize.c;
                    return (
                      <button
                        key={`${r}-${c}`}
                        type="button"
                        aria-label={`插入 ${r} 行 ${c} 列表格`}
                        onMouseEnter={() => setHoverSize({ r, c })}
                        onClick={() => {
                          onCommand('table', { rows: r, cols: c });
                          setShowTablePicker(false);
                        }}
                        className="w-5 h-5 rounded-sm transition-colors cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--md-accent)' : 'var(--md-surface-alt)',
                          opacity: active ? 0.85 : 1,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onCommand('totp')}
            aria-label="插入身份验证器"
            title="插入身份验证器 (2FA 动态验证码)"
            className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-md transition-colors cursor-pointer hover:opacity-80"
            style={{ color: 'var(--md-text)' }}
          >
            <ShieldCheck className="w-4 h-4" />
          </button>

          <span
            className="h-4 w-px mx-1.5 shrink-0"
            style={{ backgroundColor: 'var(--md-border)' }}
            aria-hidden="true"
          />

          {/* Graphical Diagram Editor button */}
          <button
            type="button"
            onClick={onOpenDiagramBuilder}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer hover:opacity-85"
            style={{
              color: 'var(--md-accent)',
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
            }}
          >
            <GitBranch className="w-3.5 h-3.5" />
            图形图表
          </button>

          {/* Quick Slash / Plugin Commands trigger */}
          <button
            type="button"
            onClick={onOpenSlashMenu}
            title="输入 / 或点击打开命令与插件面板"
            className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer hover:opacity-85"
            style={{
              color: 'var(--md-text)',
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
            }}
          >
            <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--md-accent)' }} />
            / 命令
          </button>

          {/* Plugin-contributed toolbar buttons */}
          {pluginActions.map((act) => (
            <button
              key={act.id}
              type="button"
              onClick={() => act.run(pluginContext)}
              title={act.label}
              aria-label={act.label}
              className="px-2 py-1 rounded-md text-xs whitespace-nowrap shrink-0 cursor-pointer hover:opacity-80"
              style={{
                color: 'var(--md-muted)',
                backgroundColor: 'transparent',
              }}
            >
              {act.shortLabel}
            </button>
          ))}
        </div>

        {/* Right utility toggles */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleFindReplace}
            aria-label="查找与替换"
            title="查找与替换 (Ctrl+F)"
            className="px-2 py-1 rounded-md text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:opacity-80"
            style={{ color: 'var(--md-muted)' }}
          >
            <Search className="w-3.5 h-3.5" />
            查找
          </button>
          <button
            type="button"
            onClick={onToggleRawDrawer}
            aria-label="切换 Markdown 源码抽屉"
            aria-pressed={rawDrawerOpen}
            title="临时查看或粘贴原始 Markdown 文本"
            className="px-2 py-1 rounded-md text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            style={{
              color: rawDrawerOpen ? 'var(--md-accent)' : 'var(--md-muted)',
              backgroundColor: rawDrawerOpen ? 'var(--md-bg)' : 'transparent',
            }}
          >
            <FileText className="w-3.5 h-3.5" />
            源码
          </button>

          {(onExportMd || onExportHtml || onPrintPdf) && (
            <div ref={exportMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setShowExportMenu((v) => !v)}
                aria-label="导出当前文档"
                aria-expanded={showExportMenu}
                title="导出当前文档 (.md / .html / PDF)"
                className="px-2 py-1 rounded-md text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:opacity-80"
                style={{
                  color: showExportMenu ? 'var(--md-accent)' : 'var(--md-muted)',
                  backgroundColor: showExportMenu ? 'var(--md-bg)' : 'transparent',
                }}
              >
                <Download className="w-3.5 h-3.5" />
                导出
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>

              {showExportMenu && (
                <div
                  role="menu"
                  aria-label="文档导出选项"
                  className="absolute right-0 top-full mt-1.5 z-50 w-48 py-1.5 rounded-xl shadow-xl"
                  style={{
                    backgroundColor: 'var(--md-bg)',
                    border: '1px solid var(--md-border)',
                  }}
                >
                  {onExportMd && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowExportMenu(false);
                        onExportMd();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs flex items-center gap-2.5 cursor-pointer hover:opacity-80"
                      style={{ color: 'var(--md-text)' }}
                    >
                      <FileText className="w-3.5 h-3.5" style={{ color: 'var(--md-accent)' }} />
                      导出 Markdown (.md)
                    </button>
                  )}
                  {onExportHtml && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowExportMenu(false);
                        onExportHtml();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs flex items-center gap-2.5 cursor-pointer hover:opacity-80"
                      style={{ color: 'var(--md-text)' }}
                    >
                      <Download className="w-3.5 h-3.5" style={{ color: 'var(--md-accent)' }} />
                      导出独立网页 (.html)
                    </button>
                  )}
                  {onPrintPdf && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowExportMenu(false);
                        onPrintPdf();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs flex items-center gap-2.5 cursor-pointer hover:opacity-80"
                      style={{ color: 'var(--md-text)' }}
                    >
                      <Printer className="w-3.5 h-3.5" style={{ color: 'var(--md-accent)' }} />
                      打印 / 另存为 PDF
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
});
