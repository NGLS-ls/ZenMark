import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import { EditorState } from '@tiptap/pm/state';
import { DOMParser as ProseMirrorDOMParser } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import Typography from '@tiptap/extension-typography';
import Highlight from '@tiptap/extension-highlight';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { common, createLowlight } from 'lowlight';
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Bold,
  CalendarClock,
  CheckSquare,
  Clipboard,
  ClipboardType,
  Code,
  Code2,
  Columns3,
  Copy,
  CornerDownLeft,
  Eraser,
  ExternalLink,
  FileCode2,
  GitBranch,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Pencil,
  Pilcrow,
  Plus,
  Quote,
  Rows3,
  Scissors,
  Search,
  Sigma,
  Sparkles,
  Strikethrough,
  Table2,
  Trash2,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import type { HeadingItem } from '../types/editor';
import type { MarkdownEditCommand } from '../utils/shortcuts';
import type { PluginCommandContext, PluginSlashCommand } from '../plugins/pluginApi';
import { editorJsonToMarkdown, markdownToEditorHtml } from '../utils/markdownCodec';
import { formatLocalDateTime } from '../utils/contextMenuUtils';
import {
  extractUrlAtOffset,
  isValidImageSrc,
  normalizeDocumentLink,
  openDocumentLinkInBrowser,
  readImageFileToDataUrl,
} from '../utils/editorMediaUtils';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import {
  CodeBlockNodeView,
  InlineMathExtension,
  MathBlockExtension,
  MermaidBlockExtension,
} from './editor/CustomNodes';

const lowlight = createLowlight(common);

const CustomCodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockNodeView);
  },
}).configure({
  lowlight,
  defaultLanguage: 'typescript',
});

export interface LiveEditorHandle {
  runCommand: (cmd: MarkdownEditCommand, payload?: { rows?: number; cols?: number; lang?: string }) => void;
  insertMarkdown: (snippet: string) => void;
  insertMermaid: (code: string) => void;
  openSlashMenu: () => void;
  jumpToHeading: (heading: HeadingItem) => void;
  focus: () => void;
}

export interface ActiveFormatState {
  h1: boolean;
  h2: boolean;
  h3: boolean;
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  codeBlock: boolean;
  quote: boolean;
  ul: boolean;
  ol: boolean;
  checklist: boolean;
  inTable: boolean;
  link?: boolean;
}

interface LiveMarkdownEditorProps {
  docId: string;
  markdown: string;
  onChangeMarkdown: (nextMarkdown: string) => void;
  onOpenDiagramBuilder: () => void;
  onFindText?: (query: string) => void;
  onNotify?: (msg: string) => void;
  onActiveFormatChange?: (state: ActiveFormatState) => void;
  pluginSlashCommands: PluginSlashCommand[];
  pluginContext: PluginCommandContext;
}

interface BuiltinSlashItem {
  id: string;
  title: string;
  description: string;
  keywords: string[];
  category: '基础排版' | '图表与公式' | '插件扩展';
  icon: React.ReactNode;
  run: () => void;
}

export const LiveMarkdownEditor = forwardRef<LiveEditorHandle, LiveMarkdownEditorProps>(
  function LiveMarkdownEditor(
    {
      docId,
      markdown,
      onChangeMarkdown,
      onOpenDiagramBuilder,
      onFindText,
      onNotify,
      onActiveFormatChange,
      pluginSlashCommands,
      pluginContext,
    },
    ref
  ) {
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const lastEmittedMarkdownRef = useRef<string>(markdown);
    const lastDocIdRef = useRef<string>(docId);
    const onChangeMarkdownRef = useRef(onChangeMarkdown);
    onChangeMarkdownRef.current = onChangeMarkdown;

    // Slash Command Palette state
    const [slashOpen, setSlashOpen] = useState(false);
    const [slashQuery, setSlashQuery] = useState('');
    const [slashIndex, setSlashIndex] = useState(0);
    const [inTable, setInTable] = useState(false);
    const [activeLink, setActiveLink] = useState<{ href: string; fromMark: boolean } | null>(null);
    const [ctrlLinkMode, setCtrlLinkMode] = useState(false);

    // Insert Image modal state
    const [imageModalOpen, setImageModalOpen] = useState(false);
    const [imageUrlInput, setImageUrlInput] = useState('');
    const [imageAltInput, setImageAltInput] = useState('');
    const [imageBusy, setImageBusy] = useState(false);
    const imageFileInputRef = useRef<HTMLInputElement | null>(null);

    // Edit / Insert Link modal state
    const [linkModalOpen, setLinkModalOpen] = useState(false);
    const [linkUrlInput, setLinkUrlInput] = useState('');
    const [linkTextInput, setLinkTextInput] = useState('');
    const [linkHasExisting, setLinkHasExisting] = useState(false);
    const [linkNeedsTextInput, setLinkNeedsTextInput] = useState(false);

    const [ctxMenu, setCtxMenu] = useState<{
      open: boolean;
      x: number;
      y: number;
      items: ContextMenuEntry[];
    }>({ open: false, x: 0, y: 0, items: [] });

    const insertImageFilesRef = useRef<(files: Blob[], dropPos?: number) => Promise<void>>(
      async () => {}
    );
    const handleOpenLinkRef = useRef<(rawUrl: string) => Promise<void>>(async () => {});
    const slashTriggeredByKeyRef = useRef<boolean>(false);
    const lastFormatRef = useRef<ActiveFormatState | null>(null);
    const serializeTimerRef = useRef<number | null>(null);
    const pendingEditorForFlushRef = useRef<ReturnType<typeof useEditor>>(null);

    const flushPendingMarkdown = useCallback(() => {
      if (serializeTimerRef.current) {
        window.clearTimeout(serializeTimerRef.current);
        serializeTimerRef.current = null;
      }
      const ed = pendingEditorForFlushRef.current;
      if (!ed) return;
      pendingEditorForFlushRef.current = null;
      const nextMd = editorJsonToMarkdown(ed.getJSON());
      if (nextMd !== lastEmittedMarkdownRef.current) {
        lastEmittedMarkdownRef.current = nextMd;
        onChangeMarkdownRef.current(nextMd);
      }
    }, []);

    useEffect(() => {
      return () => {
        flushPendingMarkdown();
      };
    }, [flushPendingMarkdown]);

    const detectActiveLink = useCallback((ed: ReturnType<typeof useEditor>) => {
      if (!ed) {
        setActiveLink(null);
        return;
      }
      const markHref = ed.getAttributes('link')?.href as string | undefined;
      if (markHref) {
        const normalized = normalizeDocumentLink(markHref);
        if (normalized) {
          setActiveLink({ href: normalized, fromMark: true });
          return;
        }
      }
      const { $from } = ed.state.selection;
      const blockText = $from.parent.textBetween(0, $from.parent.content.size, undefined, '\ufffc');
      const detected = extractUrlAtOffset(blockText, $from.parentOffset);
      if (detected) {
        setActiveLink({ href: detected, fromMark: false });
        return;
      }
      setActiveLink(null);
    }, []);

    const emitFormatState = useCallback(
      (ed: ReturnType<typeof useEditor>) => {
        if (!ed) return;
        const nextTable = ed.isActive('table');
        setInTable(nextTable);
        detectActiveLink(ed);
        const nextFormat: ActiveFormatState = {
          h1: ed.isActive('heading', { level: 1 }),
          h2: ed.isActive('heading', { level: 2 }),
          h3: ed.isActive('heading', { level: 3 }),
          bold: ed.isActive('bold'),
          italic: ed.isActive('italic'),
          strike: ed.isActive('strike'),
          code: ed.isActive('code'),
          codeBlock: ed.isActive('codeBlock'),
          quote: ed.isActive('blockquote'),
          ul: ed.isActive('bulletList'),
          ol: ed.isActive('orderedList'),
          checklist: ed.isActive('taskList'),
          inTable: nextTable,
          link: ed.isActive('link'),
        };
        const prev = lastFormatRef.current;
        if (
          !prev ||
          prev.h1 !== nextFormat.h1 ||
          prev.h2 !== nextFormat.h2 ||
          prev.h3 !== nextFormat.h3 ||
          prev.bold !== nextFormat.bold ||
          prev.italic !== nextFormat.italic ||
          prev.strike !== nextFormat.strike ||
          prev.code !== nextFormat.code ||
          prev.codeBlock !== nextFormat.codeBlock ||
          prev.quote !== nextFormat.quote ||
          prev.ul !== nextFormat.ul ||
          prev.ol !== nextFormat.ol ||
          prev.checklist !== nextFormat.checklist ||
          prev.inTable !== nextFormat.inTable ||
          prev.link !== nextFormat.link
        ) {
          lastFormatRef.current = nextFormat;
          onActiveFormatChange?.(nextFormat);
        }
      },
      [onActiveFormatChange, detectActiveLink]
    );
    const emitFormatStateRef = useRef(emitFormatState);
    emitFormatStateRef.current = emitFormatState;

    // Visual cursor hint when holding Ctrl / Cmd on desktop
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Control' || e.key === 'Meta') {
          setCtrlLinkMode(true);
        }
      };
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.key === 'Control' || e.key === 'Meta') {
          setCtrlLinkMode(false);
        }
      };
      const onBlur = () => setCtrlLinkMode(false);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
      };
    }, []);

    const editor = useEditor({
      extensions: [
        StarterKit.configure({
          codeBlock: false,
          link: false,
          heading: { levels: [1, 2, 3, 4, 5, 6] },
        }),
        CustomCodeBlock,
        Table.configure({ resizable: true }),
        TableRow,
        TableHeader,
        TableCell,
        TaskList,
        TaskItem.configure({ nested: true }),
        Link.configure({
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          defaultProtocol: 'https',
          isAllowedUri: (url) => Boolean(normalizeDocumentLink(url)),
          HTMLAttributes: {
            rel: 'noopener noreferrer',
            target: '_blank',
            title: '按住 Ctrl 点击在默认浏览器中打开',
          },
        }),
        Image.configure({
          inline: false,
          allowBase64: true,
          HTMLAttributes: {
            class: 'md-editor-image',
          },
        }),
        Highlight,
        Typography,
        Placeholder.configure({
          placeholder: '直接输入 Markdown（如 # 标题、**加粗**、```代码块、- [ ] 待办），或输入 / 唤起命令与插件菜单...',
        }),
        MermaidBlockExtension,
        MathBlockExtension,
        InlineMathExtension,
      ],
      content: markdownToEditorHtml(markdown),
      editorProps: {
        attributes: {
          class: 'md-live-editor focus:outline-none',
          'aria-label': '所见即所得 Markdown 编辑器',
          spellcheck: 'false',
        },
        handleDOMEvents: {
          click: (_view, event) => {
            const anchor = (event.target as HTMLElement | null)?.closest('a[href]');
            if (anchor) {
              event.preventDefault();
            }
            return false;
          },
        },
        handleClick: (view, pos, event) => {
          if (event.ctrlKey || event.metaKey) {
            const anchor = (event.target as HTMLElement | null)?.closest(
              'a[href]'
            ) as HTMLAnchorElement | null;
            let rawHref = anchor?.getAttribute('href') || '';
            if (!rawHref) {
              try {
                const $pos = view.state.doc.resolve(pos);
                const linkMark = $pos.marks().find((m) => m.type.name === 'link');
                if (linkMark?.attrs?.href) {
                  rawHref = String(linkMark.attrs.href);
                } else {
                  const blockText = $pos.parent.textBetween(
                    0,
                    $pos.parent.content.size,
                    undefined,
                    '\ufffc'
                  );
                  rawHref = extractUrlAtOffset(blockText, $pos.parentOffset) || '';
                }
              } catch {
                rawHref = '';
              }
            }
            const normalized = normalizeDocumentLink(rawHref);
            if (normalized) {
              event.preventDefault();
              event.stopPropagation();
              void handleOpenLinkRef.current(normalized);
              return true;
            }
          }
          return false;
        },
        handlePaste: (_view, event) => {
          const files: File[] = [];
          const items = event.clipboardData?.items;
          if (items) {
            for (let i = 0; i < items.length; i++) {
              const item = items[i];
              if (item.kind === 'file' && item.type.startsWith('image/')) {
                const f = item.getAsFile();
                if (f) files.push(f);
              }
            }
          }
          if (files.length === 0 && event.clipboardData?.files?.length) {
            for (let i = 0; i < event.clipboardData.files.length; i++) {
              const f = event.clipboardData.files[i];
              if (f && f.type.startsWith('image/')) {
                files.push(f);
              }
            }
          }
          if (files.length > 0) {
            event.preventDefault();
            void insertImageFilesRef.current(files);
            return true;
          }
          return false;
        },
        handleDrop: (view, event) => {
          const dtFiles = event.dataTransfer?.files;
          if (!dtFiles || dtFiles.length === 0) return false;
          const imageFiles: File[] = [];
          for (let i = 0; i < dtFiles.length; i++) {
            const f = dtFiles[i];
            if (
              f &&
              (f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name))
            ) {
              imageFiles.push(f);
            }
          }
          if (imageFiles.length === 0) return false;
          event.preventDefault();
          event.stopPropagation();
          const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
          void insertImageFilesRef.current(imageFiles, coords?.pos);
          return true;
        },
        handleKeyDown: (view, event) => {
          if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
            // Open slash palette when '/' is pressed at start of line or after whitespace (never inside code)
            const { $from } = view.state.selection;
            const inCodeBlock = $from.parent.type.name === 'codeBlock';
            const inInlineCode = $from.marks().some((m) => m.type.name === 'code');
            if (!inCodeBlock && !inInlineCode) {
              const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
              if (textBefore.trim() === '' || textBefore.endsWith(' ')) {
                window.setTimeout(() => {
                  slashTriggeredByKeyRef.current = true;
                  setSlashQuery('');
                  setSlashIndex(0);
                  setSlashOpen(true);
                }, 0);
              }
            }
          }
          return false;
        },
      },
      onUpdate: ({ editor: ed }) => {
        pendingEditorForFlushRef.current = ed;
        emitFormatStateRef.current(ed);
        if (serializeTimerRef.current) {
          window.clearTimeout(serializeTimerRef.current);
        }
        serializeTimerRef.current = window.setTimeout(() => {
          serializeTimerRef.current = null;
          pendingEditorForFlushRef.current = null;
          const nextMd = editorJsonToMarkdown(ed.getJSON());
          if (nextMd !== lastEmittedMarkdownRef.current) {
            lastEmittedMarkdownRef.current = nextMd;
            onChangeMarkdownRef.current(nextMd);
          }
        }, 200);
      },
      onBlur: () => {
        flushPendingMarkdown();
      },
      onSelectionUpdate: ({ editor: ed }) => {
        emitFormatStateRef.current(ed);
      },
    });

    // Sync external document changes (switching documents, cloud sync merge, lint auto-fix, Find & Replace)
    useEffect(() => {
      if (!editor) return;
      const docChanged = lastDocIdRef.current !== docId;
      const externalTextChanged = markdown !== lastEmittedMarkdownRef.current;

      if (docChanged) {
        // Cancel any pending debounced update belonging to the previous doc (flush already ran or doc switched)
        if (serializeTimerRef.current) {
          window.clearTimeout(serializeTimerRef.current);
          serializeTimerRef.current = null;
          pendingEditorForFlushRef.current = null;
        }
        lastDocIdRef.current = docId;
        lastEmittedMarkdownRef.current = markdown;
        setActiveLink(null);
        // Recreate a fresh ProseMirror EditorState so undo/redo history never leaks across documents
        const container = document.createElement('div');
        container.innerHTML = markdownToEditorHtml(markdown);
        const parsedDoc = ProseMirrorDOMParser.fromSchema(editor.state.schema).parse(container);
        const freshState = EditorState.create({
          doc: parsedDoc,
          schema: editor.state.schema,
          plugins: editor.state.plugins,
        });
        editor.view.updateState(freshState);
        emitFormatState(editor);
      } else if (externalTextChanged) {
        if (serializeTimerRef.current) {
          window.clearTimeout(serializeTimerRef.current);
          serializeTimerRef.current = null;
          pendingEditorForFlushRef.current = null;
        }
        lastEmittedMarkdownRef.current = markdown;
        const { from, to } = editor.state.selection;
        editor.commands.setContent(markdownToEditorHtml(markdown), { emitUpdate: false });
        const maxPos = editor.state.doc.content.size;
        if (maxPos > 1) {
          editor.commands.setTextSelection({
            from: Math.min(from, maxPos),
            to: Math.min(to, maxPos),
          });
        }
        emitFormatState(editor);
      }
    }, [docId, markdown, editor, emitFormatState]);

    const removeTrailingSlashTrigger = useCallback(() => {
      if (!editor || !slashTriggeredByKeyRef.current) return;
      slashTriggeredByKeyRef.current = false;
      const { from } = editor.state.selection;
      if (from > 1) {
        const charBefore = editor.state.doc.textBetween(from - 1, from);
        if (charBefore === '/') {
          editor.chain().focus().deleteRange({ from: from - 1, to: from }).run();
        }
      }
    }, [editor]);

    const insertMarkdownAtCursor = useCallback(
      (snippet: string) => {
        if (!editor) return;
        const html = markdownToEditorHtml(snippet);
        editor.chain().focus().insertContent(html).run();
      },
      [editor]
    );

    const handleOpenLink = useCallback(
      async (rawUrl: string) => {
        const ok = await openDocumentLinkInBrowser(rawUrl);
        if (!ok) {
          onNotify?.('无法打开该链接，仅支持 http / https / mailto 协议');
        }
      },
      [onNotify]
    );
    handleOpenLinkRef.current = handleOpenLink;

    const insertImageFiles = useCallback(
      async (files: Blob[], dropPos?: number) => {
        if (!editor || files.length === 0) return;
        setImageBusy(true);
        try {
          const nodes: Array<{ type: 'image'; attrs: { src: string; alt: string } }> = [];
          for (const file of files) {
            const dataUrl = await readImageFileToDataUrl(file);
            if (!isValidImageSrc(dataUrl)) continue;
            const rawName = 'name' in file && typeof (file as File).name === 'string' ? (file as File).name : '';
            const alt = rawName ? rawName.replace(/\.[^.]+$/, '') : '图片';
            nodes.push({ type: 'image', attrs: { src: dataUrl, alt } });
          }
          if (nodes.length === 0) {
            onNotify?.('未检测到可插入的有效图片');
            return;
          }
          if (typeof dropPos === 'number' && dropPos >= 0 && dropPos <= editor.state.doc.content.size) {
            editor.chain().focus().insertContentAt(dropPos, nodes).run();
          } else {
            editor.chain().focus().insertContent(nodes).run();
          }
          onNotify?.(nodes.length > 1 ? `已插入 ${nodes.length} 张图片` : '已插入图片');
        } catch {
          onNotify?.('读取图片失败，请检查图片格式后重试');
        } finally {
          setImageBusy(false);
        }
      },
      [editor, onNotify]
    );
    insertImageFilesRef.current = insertImageFiles;

    const openImageModal = useCallback(() => {
      setImageUrlInput('');
      setImageAltInput('');
      setImageModalOpen(true);
    }, []);

    const handleInsertImageFromUrl = useCallback(() => {
      if (!editor) return;
      const src = imageUrlInput.trim();
      if (!isValidImageSrc(src)) {
        onNotify?.('请输入有效的图片地址（https://、http:// 或本地相对路径）');
        return;
      }
      const alt = imageAltInput.trim() || '图片';
      editor.chain().focus().setImage({ src, alt }).run();
      setImageModalOpen(false);
      setImageUrlInput('');
      setImageAltInput('');
      onNotify?.('已插入图片');
    }, [editor, imageUrlInput, imageAltInput, onNotify]);

    const openLinkModal = useCallback(
      (presetHref?: string) => {
        if (!editor) return;
        const { from, to, empty } = editor.state.selection;
        const selectedText = empty ? '' : editor.state.doc.textBetween(from, to, ' ').trim();
        const existingHref =
          presetHref ??
          (editor.getAttributes('link')?.href as string | undefined) ??
          (selectedText ? normalizeDocumentLink(selectedText) || '' : '');
        const hasMark = Boolean(editor.isActive('link'));
        setLinkUrlInput(existingHref || '');
        setLinkTextInput(selectedText || '');
        setLinkHasExisting(hasMark);
        setLinkNeedsTextInput(empty && !hasMark);
        setLinkModalOpen(true);
      },
      [editor]
    );

    const handleApplyLinkModal = useCallback(() => {
      if (!editor) return;
      const rawUrl = linkUrlInput.trim();
      if (!rawUrl) {
        if (linkHasExisting) {
          editor.chain().focus().extendMarkRange('link').unsetLink().run();
          onNotify?.('已取消链接');
        }
        setLinkModalOpen(false);
        return;
      }
      const normalized = normalizeDocumentLink(rawUrl);
      if (!normalized) {
        onNotify?.('链接格式无效，仅支持 https://、http:// 或 mailto: 链接');
        return;
      }
      if (linkNeedsTextInput) {
        const displayText = linkTextInput.trim() || normalized;
        editor
          .chain()
          .focus()
          .insertContent({
            type: 'text',
            text: displayText,
            marks: [{ type: 'link', attrs: { href: normalized } }],
          })
          .run();
      } else {
        editor.chain().focus().extendMarkRange('link').setLink({ href: normalized }).run();
      }
      setLinkModalOpen(false);
      onNotify?.('已更新链接');
    }, [editor, linkUrlInput, linkTextInput, linkHasExisting, linkNeedsTextInput, onNotify]);

    const runCommand = useCallback(
      (
        cmd: MarkdownEditCommand,
        payload?: { rows?: number; cols?: number; lang?: string }
      ) => {
        if (!editor) return;
        const chain = editor.chain().focus();
        switch (cmd) {
          case 'h1':
            chain.toggleHeading({ level: 1 }).run();
            break;
          case 'h2':
            chain.toggleHeading({ level: 2 }).run();
            break;
          case 'h3':
            chain.toggleHeading({ level: 3 }).run();
            break;
          case 'bold':
            chain.toggleBold().run();
            break;
          case 'italic':
            chain.toggleItalic().run();
            break;
          case 'strikethrough':
            chain.toggleStrike().run();
            break;
          case 'inlineCode':
            chain.toggleCode().run();
            break;
          case 'codeBlock':
            chain.toggleCodeBlock({ language: payload?.lang || 'typescript' }).run();
            break;
          case 'quote':
            chain.toggleBlockquote().run();
            break;
          case 'ul':
            chain.toggleBulletList().run();
            break;
          case 'ol':
            chain.toggleOrderedList().run();
            break;
          case 'checklist':
            chain.toggleTaskList().run();
            break;
          case 'link': {
            openLinkModal();
            break;
          }
          case 'image':
            openImageModal();
            break;
          case 'hr':
            chain.setHorizontalRule().run();
            break;
          case 'mathInline':
            chain
              .insertContent({
                type: 'inlineMath',
                attrs: { tex: 'E = mc^2' },
              })
              .run();
            break;
          case 'mathBlock':
            chain
              .insertContent({
                type: 'mathBlock',
                attrs: { tex: 'f(x) = \\int_{-\\infty}^{\\infty} \\hat{f}(\\xi) e^{2\\pi i \\xi x} d\\xi' },
              })
              .run();
            break;
          case 'table':
            chain
              .insertTable({
                rows: payload?.rows || 3,
                cols: payload?.cols || 3,
                withHeaderRow: true,
              })
              .run();
            break;
        }
      },
      [editor, openLinkModal, openImageModal]
    );

    useImperativeHandle(
      ref,
      () => ({
        runCommand,
        insertMarkdown: insertMarkdownAtCursor,
        insertMermaid: (code: string) => {
          if (!editor) return;
          editor
            .chain()
            .focus()
            .insertContent({ type: 'mermaidBlock', attrs: { code } })
            .run();
        },
        openSlashMenu: () => {
          slashTriggeredByKeyRef.current = false;
          setSlashQuery('');
          setSlashIndex(0);
          setSlashOpen(true);
        },
        jumpToHeading: (heading: HeadingItem) => {
          const container = scrollContainerRef.current;
          if (!container) return;
          const allHeadings = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6'));
          const matchingText = allHeadings.filter(
            (el) => (el.textContent || '').trim() === heading.text.trim()
          );
          const dupMatch = heading.id.match(/-(\d+)$/);
          const dupIdx = dupMatch ? Math.max(0, Number(dupMatch[1]) - 1) : 0;
          const match = matchingText[dupIdx] || matchingText[0];
          if (match) {
            match.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        },
        focus: () => {
          editor?.commands.focus();
        },
      }),
      [editor, runCommand, insertMarkdownAtCursor]
    );

    // Combined Built-in + Plugin Slash Commands
    const allSlashItems = useMemo<BuiltinSlashItem[]>(() => {
      const builtins: BuiltinSlashItem[] = [
        {
          id: 'slash-h1',
          title: '一级标题 (H1)',
          description: '大号章节标题',
          keywords: ['h1', 'heading', '标题', '一级'],
          category: '基础排版',
          icon: <Heading1 className="w-4 h-4" />,
          run: () => runCommand('h1'),
        },
        {
          id: 'slash-h2',
          title: '二级标题 (H2)',
          description: '小节标题，自动收录至大纲',
          keywords: ['h2', 'heading', '标题', '二级'],
          category: '基础排版',
          icon: <Heading2 className="w-4 h-4" />,
          run: () => runCommand('h2'),
        },
        {
          id: 'slash-image',
          title: '插入图片',
          description: '上传本地图片或输入图片链接，也支持 Ctrl+V 粘贴截图',
          keywords: ['image', 'img', 'pic', 'photo', '图片', '插图', '截图'],
          category: '基础排版',
          icon: <ImagePlus className="w-4 h-4" />,
          run: () => runCommand('image'),
        },
        {
          id: 'slash-table',
          title: '可编辑交互表格',
          description: '插入 3×3 表格，支持直接单元格编辑与增删行列',
          keywords: ['table', 'grid', '表格'],
          category: '基础排版',
          icon: <Table2 className="w-4 h-4" />,
          run: () => runCommand('table', { rows: 3, cols: 3 }),
        },
        {
          id: 'slash-code',
          title: '语法高亮代码块',
          description: '支持 15+ 编程语言切换与实时高亮',
          keywords: ['code', 'snippet', '代码', '代码块'],
          category: '基础排版',
          icon: <Code2 className="w-4 h-4" />,
          run: () => runCommand('codeBlock'),
        },
        {
          id: 'slash-checklist',
          title: '任务待办清单',
          description: '可直接勾选完成的复选框列表',
          keywords: ['todo', 'task', '待办', '任务', '清单'],
          category: '基础排版',
          icon: <CheckSquare className="w-4 h-4" />,
          run: () => runCommand('checklist'),
        },
        {
          id: 'slash-quote',
          title: '引用块',
          description: '突出重点摘录与说明文字',
          keywords: ['quote', '引用'],
          category: '基础排版',
          icon: <Quote className="w-4 h-4" />,
          run: () => runCommand('quote'),
        },
        {
          id: 'slash-diagram',
          title: '可视化图形图表编辑器',
          description: '打开拖拽画布绘制流程图、时序图、思维导图等',
          keywords: ['diagram', 'mermaid', 'chart', '图表', '流程图', '时序图'],
          category: '图表与公式',
          icon: <GitBranch className="w-4 h-4" />,
          run: () => onOpenDiagramBuilder(),
        },
        {
          id: 'slash-math',
          title: 'LaTeX 数学公式块',
          description: '插入 KaTeX 渲染公式，点击即可行内编辑',
          keywords: ['math', 'katex', 'latex', '公式', '数学'],
          category: '图表与公式',
          icon: <Sigma className="w-4 h-4" />,
          run: () => runCommand('mathBlock'),
        },
      ];

      const pluginItems: BuiltinSlashItem[] = pluginSlashCommands.map((cmd) => ({
        id: cmd.id,
        title: cmd.title,
        description: cmd.description,
        keywords: cmd.keywords,
        category: cmd.category,
        icon: <Sparkles className="w-4 h-4" />,
        run: () => cmd.run(pluginContext),
      }));

      return [...builtins, ...pluginItems];
    }, [runCommand, onOpenDiagramBuilder, pluginSlashCommands, pluginContext]);

    const filteredSlashItems = useMemo(() => {
      const q = slashQuery.trim().toLowerCase();
      if (!q) return allSlashItems;
      return allSlashItems.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.keywords.some((k) => k.toLowerCase().includes(q))
      );
    }, [allSlashItems, slashQuery]);

    const executeSlashItem = (item: BuiltinSlashItem) => {
      setSlashOpen(false);
      removeTrailingSlashTrigger();
      item.run();
    };

    const writeClipboardSafe = useCallback(
      async (text: string, successMsg?: string): Promise<boolean> => {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            if (successMsg) onNotify?.(successMsg);
            return true;
          }
          onNotify?.('当前环境不支持剪贴板写入');
          return false;
        } catch {
          onNotify?.('复制失败，请检查剪贴板权限');
          return false;
        }
      },
      [onNotify]
    );

    const pasteFromClipboard = useCallback(
      async (plainTextOnly: boolean) => {
        if (!editor) return;
        try {
          // Check clipboard for image items first when doing a rich paste
          if (!plainTextOnly && typeof navigator.clipboard?.read === 'function') {
            try {
              const clipboardItems = await navigator.clipboard.read();
              const imageBlobs: Blob[] = [];
              for (const item of clipboardItems) {
                const imgType = item.types.find((t) => t.startsWith('image/'));
                if (imgType) {
                  const blob = await item.getType(imgType);
                  if (blob) imageBlobs.push(blob);
                }
              }
              if (imageBlobs.length > 0) {
                await insertImageFiles(imageBlobs);
                return;
              }
            } catch {
              // Fall back to reading clipboard text if image read is unavailable
            }
          }

          if (!navigator.clipboard?.readText) {
            onNotify?.('当前环境不支持直接读取剪贴板，请使用 Ctrl+V');
            return;
          }
          const text = await navigator.clipboard.readText();
          if (!text) return;
          if (plainTextOnly) {
            editor.chain().focus().insertContent({ type: 'text', text }).run();
          } else {
            insertMarkdownAtCursor(text);
          }
        } catch {
          onNotify?.('读取剪贴板受限，请直接使用 Ctrl+V 粘贴');
        }
      },
      [editor, insertImageFiles, insertMarkdownAtCursor, onNotify]
    );

    const handleEditorContextMenu = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        if (!editor) return;
        e.preventDefault();
        e.stopPropagation();

        const targetEl = e.target as HTMLElement | null;

        // 1. Mermaid diagram block context
        const mermaidEl = targetEl?.closest('[data-testid="live-mermaid-block"]') as HTMLElement | null;
        if (mermaidEl) {
          let foundPos = -1;
          let foundCode = '';
          let foundSize = 0;
          try {
            const rawPos = editor.view.posAtDOM(mermaidEl, 0);
            for (const probe of [rawPos, rawPos - 1, rawPos + 1]) {
              if (probe >= 0 && probe <= editor.state.doc.content.size) {
                const node = editor.state.doc.nodeAt(probe);
                if (node && node.type.name === 'mermaidBlock') {
                  foundPos = probe;
                  foundCode = String(node.attrs.code || '');
                  foundSize = node.nodeSize;
                  break;
                }
              }
            }
          } catch {
            // Fallback below
          }

          if (foundPos >= 0) {
            const mermaidPos = foundPos;
            const mermaidCode = foundCode;
            const mermaidSize = foundSize;
            setCtxMenu({
              open: true,
              x: e.clientX,
              y: e.clientY,
              items: [
                { type: 'header', id: 'hdr-mermaid', label: '图形图表块操作' },
                {
                  type: 'action',
                  id: 'mermaid-edit',
                  label: '打开图形化图表编辑器',
                  icon: <GitBranch className="w-3.5 h-3.5" />,
                  onClick: () => {
                    window.dispatchEvent(
                      new CustomEvent('mojian:edit-diagram', {
                        detail: {
                          code: mermaidCode,
                          onSave: (nextCode: string) => {
                            let targetPos = -1;
                            const direct = editor.state.doc.nodeAt(mermaidPos);
                            if (direct && direct.type.name === 'mermaidBlock' && String(direct.attrs.code || '') === mermaidCode) {
                              targetPos = mermaidPos;
                            } else {
                              editor.state.doc.descendants((n, p) => {
                                if (targetPos < 0 && n.type.name === 'mermaidBlock' && String(n.attrs.code || '') === mermaidCode) {
                                  targetPos = p;
                                  return false;
                                }
                                return true;
                              });
                            }
                            if (targetPos >= 0) {
                              const liveNode = editor.state.doc.nodeAt(targetPos);
                              if (liveNode && liveNode.type.name === 'mermaidBlock') {
                                const tr = editor.state.tr.setNodeMarkup(targetPos, undefined, {
                                  ...liveNode.attrs,
                                  code: nextCode,
                                });
                                editor.view.dispatch(tr);
                              }
                            }
                          },
                        },
                      })
                    );
                  },
                },
                {
                  type: 'action',
                  id: 'mermaid-copy',
                  label: '复制 Mermaid 源码',
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onClick: () => void writeClipboardSafe(mermaidCode, '已复制 Mermaid 源码'),
                },
                {
                  type: 'action',
                  id: 'mermaid-insert-below',
                  label: '在下方新建段落',
                  icon: <CornerDownLeft className="w-3.5 h-3.5" />,
                  onClick: () => {
                    editor
                      .chain()
                      .focus()
                      .insertContentAt(mermaidPos + mermaidSize, { type: 'paragraph' })
                      .setTextSelection(mermaidPos + mermaidSize + 1)
                      .run();
                  },
                },
                { type: 'separator', id: 'sep-mermaid' },
                {
                  type: 'action',
                  id: 'mermaid-delete',
                  label: '删除图表',
                  danger: true,
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  onClick: () => {
                    editor
                      .chain()
                      .focus()
                      .deleteRange({ from: mermaidPos, to: mermaidPos + mermaidSize })
                      .run();
                  },
                },
              ],
            });
            return;
          }
        }

        // 1b. Image node context
        const imgEl = targetEl?.closest('img') as HTMLImageElement | null;
        if (imgEl) {
          let foundPos = -1;
          let foundSize = 0;
          let foundSrc = imgEl.getAttribute('src') || '';
          try {
            const rawPos = editor.view.posAtDOM(imgEl, 0);
            for (const probe of [rawPos, rawPos - 1, rawPos + 1]) {
              if (probe >= 0 && probe <= editor.state.doc.content.size) {
                const node = editor.state.doc.nodeAt(probe);
                if (node && node.type.name === 'image') {
                  foundPos = probe;
                  foundSize = node.nodeSize;
                  foundSrc = String(node.attrs.src || foundSrc);
                  break;
                }
              }
            }
          } catch {
            // Fallback below
          }

          if (foundPos >= 0) {
            const imgPos = foundPos;
            const imgSize = foundSize;
            const imgSrc = foundSrc;
            const openableImgUrl = normalizeDocumentLink(imgSrc);
            setCtxMenu({
              open: true,
              x: e.clientX,
              y: e.clientY,
              items: [
                { type: 'header', id: 'hdr-img', label: '图片操作' },
                ...(openableImgUrl
                  ? [
                      {
                        type: 'action' as const,
                        id: 'img-open-browser',
                        label: '在默认浏览器中打开图片',
                        icon: <ExternalLink className="w-3.5 h-3.5" />,
                        onClick: () => void handleOpenLink(openableImgUrl),
                      },
                    ]
                  : []),
                {
                  type: 'action',
                  id: 'img-copy-src',
                  label: imgSrc.startsWith('data:') ? '复制图片 Data URL' : '复制图片地址',
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onClick: () => void writeClipboardSafe(imgSrc, '已复制图片地址'),
                },
                {
                  type: 'action',
                  id: 'img-insert-below',
                  label: '在下方新建段落',
                  icon: <CornerDownLeft className="w-3.5 h-3.5" />,
                  onClick: () => {
                    editor
                      .chain()
                      .focus()
                      .insertContentAt(imgPos + imgSize, { type: 'paragraph' })
                      .setTextSelection(imgPos + imgSize + 1)
                      .run();
                  },
                },
                { type: 'separator', id: 'sep-img' },
                {
                  type: 'action',
                  id: 'img-delete',
                  label: '删除图片',
                  danger: true,
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  onClick: () => {
                    editor
                      .chain()
                      .focus()
                      .deleteRange({ from: imgPos, to: imgPos + imgSize })
                      .run();
                  },
                },
              ],
            });
            return;
          }
        }

        // If right-clicked with empty selection, move caret to clicked position so table/code detection is accurate
        if (editor.state.selection.empty) {
          const coords = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
          if (coords && typeof coords.pos === 'number') {
            editor.commands.setTextSelection(coords.pos);
          }
        }

        // 2. Code block context
        const codeEl = targetEl?.closest('[data-testid="live-code-block"]') as HTMLElement | null;
        if (codeEl || editor.isActive('codeBlock')) {
          const getCodeBlockText = () => {
            const { $from } = editor.state.selection;
            for (let depth = $from.depth; depth >= 0; depth--) {
              if ($from.node(depth).type.name === 'codeBlock') {
                return $from.node(depth).textContent;
              }
            }
            return codeEl?.querySelector('code')?.textContent || '';
          };

          setCtxMenu({
            open: true,
            x: e.clientX,
            y: e.clientY,
            items: [
              { type: 'header', id: 'hdr-code', label: '代码块操作' },
              {
                type: 'action',
                id: 'code-copy',
                label: '复制全部代码',
                icon: <Copy className="w-3.5 h-3.5" />,
                onClick: () => void writeClipboardSafe(getCodeBlockText(), '已复制代码块内容'),
              },
              {
                type: 'action',
                id: 'code-paste',
                label: '粘贴代码',
                shortcut: 'Ctrl+V',
                icon: <Clipboard className="w-3.5 h-3.5" />,
                onClick: () => void pasteFromClipboard(true),
              },
              {
                type: 'action',
                id: 'code-exit',
                label: '在下方跳出并新建段落',
                icon: <CornerDownLeft className="w-3.5 h-3.5" />,
                onClick: () => {
                  const { $from } = editor.state.selection;
                  for (let depth = $from.depth; depth >= 0; depth--) {
                    if ($from.node(depth).type.name === 'codeBlock') {
                      const afterPos = $from.after(depth);
                      editor
                        .chain()
                        .focus()
                        .insertContentAt(afterPos, { type: 'paragraph' })
                        .setTextSelection(afterPos + 1)
                        .run();
                      return;
                    }
                  }
                  editor.chain().focus().exitCode().run();
                },
              },
              { type: 'separator', id: 'sep-code' },
              {
                type: 'action',
                id: 'code-delete',
                label: '删除代码块',
                danger: true,
                icon: <Trash2 className="w-3.5 h-3.5" />,
                onClick: () => editor.chain().focus().deleteNode('codeBlock').run(),
              },
            ],
          });
          return;
        }

        const { from, to, empty } = editor.state.selection;
        const selectedPlain = empty ? '' : editor.state.doc.textBetween(from, to, '\n');

        // 3. Table cell context
        if (editor.isActive('table') || Boolean(targetEl?.closest('table'))) {
          setCtxMenu({
            open: true,
            x: e.clientX,
            y: e.clientY,
            items: [
              { type: 'header', id: 'hdr-table', label: '表格单元格操作' },
              {
                type: 'action',
                id: 'tbl-cut',
                label: '剪切',
                shortcut: 'Ctrl+X',
                disabled: empty,
                icon: <Scissors className="w-3.5 h-3.5" />,
                onClick: () => {
                  void writeClipboardSafe(selectedPlain).then((ok) => {
                    if (ok) editor.chain().focus().deleteSelection().run();
                  });
                },
              },
              {
                type: 'action',
                id: 'tbl-copy',
                label: '复制',
                shortcut: 'Ctrl+C',
                disabled: empty,
                icon: <Copy className="w-3.5 h-3.5" />,
                onClick: () => void writeClipboardSafe(selectedPlain, '已复制所选文本'),
              },
              {
                type: 'action',
                id: 'tbl-paste',
                label: '粘贴',
                shortcut: 'Ctrl+V',
                icon: <Clipboard className="w-3.5 h-3.5" />,
                onClick: () => void pasteFromClipboard(true),
              },
              { type: 'separator', id: 'sep-tbl-1' },
              {
                type: 'action',
                id: 'tbl-row-before',
                label: '在上方插入行',
                icon: <ArrowUpToLine className="w-3.5 h-3.5" />,
                onClick: () => editor.chain().focus().addRowBefore().run(),
              },
              {
                type: 'action',
                id: 'tbl-row-after',
                label: '在下方插入行',
                icon: <ArrowDownToLine className="w-3.5 h-3.5" />,
                onClick: () => editor.chain().focus().addRowAfter().run(),
              },
              {
                type: 'action',
                id: 'tbl-col-before',
                label: '在左侧插入列',
                icon: <ArrowLeftToLine className="w-3.5 h-3.5" />,
                onClick: () => editor.chain().focus().addColumnBefore().run(),
              },
              {
                type: 'action',
                id: 'tbl-col-after',
                label: '在右侧插入列',
                icon: <ArrowRightToLine className="w-3.5 h-3.5" />,
                onClick: () => editor.chain().focus().addColumnAfter().run(),
              },
              { type: 'separator', id: 'sep-tbl-2' },
              {
                type: 'action',
                id: 'tbl-del-row',
                label: '删除当前行',
                danger: true,
                icon: <Rows3 className="w-3.5 h-3.5" />,
                onClick: () => editor.chain().focus().deleteRow().run(),
              },
              {
                type: 'action',
                id: 'tbl-del-col',
                label: '删除当前列',
                danger: true,
                icon: <Columns3 className="w-3.5 h-3.5" />,
                onClick: () => editor.chain().focus().deleteColumn().run(),
              },
              {
                type: 'action',
                id: 'tbl-del-all',
                label: '删除整个表格',
                danger: true,
                icon: <Trash2 className="w-3.5 h-3.5" />,
                onClick: () => editor.chain().focus().deleteTable().run(),
              },
            ],
          });
          return;
        }

        // Detect link under right-click target / cursor for quick external open & edit actions
        const linkAnchor = targetEl?.closest('a[href]') as HTMLAnchorElement | null;
        const ctxLinkRaw =
          linkAnchor?.getAttribute('href') ||
          (editor.getAttributes('link')?.href as string | undefined) ||
          (() => {
            const { $from } = editor.state.selection;
            const blockText = $from.parent.textBetween(
              0,
              $from.parent.content.size,
              undefined,
              '\ufffc'
            );
            return extractUrlAtOffset(blockText, $from.parentOffset) || '';
          })();
        const ctxLinkHref = normalizeDocumentLink(ctxLinkRaw);
        const ctxLinkFromMark = Boolean(linkAnchor || editor.isActive('link'));
        const linkContextEntries: ContextMenuEntry[] = ctxLinkHref
          ? [
              {
                type: 'action',
                id: 'link-open-ext',
                label: '在默认浏览器中打开链接',
                shortcut: 'Ctrl+点击',
                icon: <ExternalLink className="w-3.5 h-3.5" />,
                onClick: () => void handleOpenLink(ctxLinkHref),
              },
              {
                type: 'action',
                id: 'link-copy-href',
                label: '复制链接地址',
                icon: <Copy className="w-3.5 h-3.5" />,
                onClick: () => void writeClipboardSafe(ctxLinkHref, '已复制链接地址'),
              },
              {
                type: 'action',
                id: 'link-edit',
                label: '编辑链接',
                icon: <Pencil className="w-3.5 h-3.5" />,
                onClick: () => openLinkModal(ctxLinkHref),
              },
              ...(ctxLinkFromMark
                ? [
                    {
                      type: 'action' as const,
                      id: 'link-unset',
                      label: '取消链接',
                      icon: <Unlink className="w-3.5 h-3.5" />,
                      onClick: () =>
                        editor.chain().focus().extendMarkRange('link').unsetLink().run(),
                    },
                  ]
                : []),
              { type: 'separator', id: 'sep-link-ctx' },
            ]
          : [];

        // 4. Text selection context (Format strip + Clipboard + Copy as Markdown + Convert + Find)
        if (!empty) {
          const copySelectedAsMarkdown = () => {
            try {
              const slice = editor.state.selection.content();
              const jsonContent = slice.content.toJSON();
              const md = editorJsonToMarkdown({
                type: 'doc',
                content: Array.isArray(jsonContent) ? jsonContent : [],
              });
              void writeClipboardSafe(md || selectedPlain, '已复制为 Markdown 源码');
            } catch {
              void writeClipboardSafe(selectedPlain, '已复制所选文本');
            }
          };

          setCtxMenu({
            open: true,
            x: e.clientX,
            y: e.clientY,
            items: [
              ...linkContextEntries,
              {
                type: 'format-strip',
                id: 'sel-fmt-strip',
                items: [
                  {
                    id: 'fmt-bold',
                    label: '加粗',
                    title: '加粗 (Ctrl+B)',
                    active: editor.isActive('bold'),
                    icon: <Bold className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('bold'),
                  },
                  {
                    id: 'fmt-italic',
                    label: '斜体',
                    title: '斜体 (Ctrl+I)',
                    active: editor.isActive('italic'),
                    icon: <Italic className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('italic'),
                  },
                  {
                    id: 'fmt-strike',
                    label: '删除线',
                    title: '删除线',
                    active: editor.isActive('strike'),
                    icon: <Strikethrough className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('strikethrough'),
                  },
                  {
                    id: 'fmt-code',
                    label: '行内代码',
                    title: '行内代码',
                    active: editor.isActive('code'),
                    icon: <Code className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('inlineCode'),
                  },
                  {
                    id: 'fmt-highlight',
                    label: '高亮',
                    title: '高亮标记',
                    active: editor.isActive('highlight'),
                    icon: <Highlighter className="w-3.5 h-3.5" />,
                    onClick: () => editor.chain().focus().toggleHighlight().run(),
                  },
                  {
                    id: 'fmt-link',
                    label: '链接',
                    title: '插入 / 取消链接',
                    active: editor.isActive('link'),
                    icon: <Link2 className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('link'),
                  },
                ],
              },
              { type: 'separator', id: 'sep-sel-1' },
              {
                type: 'action',
                id: 'sel-cut',
                label: '剪切',
                shortcut: 'Ctrl+X',
                icon: <Scissors className="w-3.5 h-3.5" />,
                onClick: () => {
                  void writeClipboardSafe(selectedPlain).then((ok) => {
                    if (ok) editor.chain().focus().deleteSelection().run();
                  });
                },
              },
              {
                type: 'action',
                id: 'sel-copy',
                label: '复制',
                shortcut: 'Ctrl+C',
                icon: <Copy className="w-3.5 h-3.5" />,
                onClick: () => void writeClipboardSafe(selectedPlain, '已复制所选文本'),
              },
              {
                type: 'action',
                id: 'sel-copy-md',
                label: '复制为 Markdown 源码',
                icon: <FileCode2 className="w-3.5 h-3.5" />,
                onClick: copySelectedAsMarkdown,
              },
              {
                type: 'action',
                id: 'sel-paste',
                label: '粘贴',
                shortcut: 'Ctrl+V',
                icon: <Clipboard className="w-3.5 h-3.5" />,
                onClick: () => void pasteFromClipboard(false),
              },
              {
                type: 'action',
                id: 'sel-paste-plain',
                label: '粘贴为纯文本',
                shortcut: 'Ctrl+Shift+V',
                icon: <ClipboardType className="w-3.5 h-3.5" />,
                onClick: () => void pasteFromClipboard(true),
              },
              { type: 'separator', id: 'sep-sel-2' },
              {
                type: 'action',
                id: 'sel-convert',
                label: '转换为',
                icon: <Pilcrow className="w-3.5 h-3.5" />,
                children: [
                  {
                    type: 'action',
                    id: 'conv-h1',
                    label: '一级标题 H1',
                    icon: <Heading1 className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('h1'),
                  },
                  {
                    type: 'action',
                    id: 'conv-h2',
                    label: '二级标题 H2',
                    icon: <Heading2 className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('h2'),
                  },
                  {
                    type: 'action',
                    id: 'conv-h3',
                    label: '三级标题 H3',
                    icon: <Heading3 className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('h3'),
                  },
                  {
                    type: 'action',
                    id: 'conv-quote',
                    label: '引用块',
                    icon: <Quote className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('quote'),
                  },
                  {
                    type: 'action',
                    id: 'conv-ul',
                    label: '无序列表',
                    icon: <List className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('ul'),
                  },
                  {
                    type: 'action',
                    id: 'conv-ol',
                    label: '有序列表',
                    icon: <ListOrdered className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('ol'),
                  },
                  {
                    type: 'action',
                    id: 'conv-task',
                    label: '任务列表',
                    icon: <CheckSquare className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('checklist'),
                  },
                  {
                    type: 'action',
                    id: 'conv-code',
                    label: '代码块',
                    icon: <Code2 className="w-3.5 h-3.5" />,
                    onClick: () => runCommand('codeBlock'),
                  },
                  { type: 'separator', id: 'sep-conv' },
                  {
                    type: 'action',
                    id: 'conv-clear',
                    label: '清除行内格式',
                    icon: <Eraser className="w-3.5 h-3.5" />,
                    onClick: () => editor.chain().focus().unsetAllMarks().run(),
                  },
                ],
              },
              ...(onFindText
                ? [
                    {
                      type: 'action' as const,
                      id: 'sel-find',
                      label: '在文档中查找所选文本',
                      shortcut: 'Ctrl+F',
                      icon: <Search className="w-3.5 h-3.5" />,
                      onClick: () => onFindText(selectedPlain.split('\n')[0].trim().slice(0, 80)),
                    },
                  ]
                : []),
            ],
          });
          return;
        }

        // 5. Empty caret / normal paragraph context
        const caretItems: ContextMenuEntry[] = [
          ...linkContextEntries,
          {
            type: 'action',
            id: 'caret-paste',
            label: '粘贴',
            shortcut: 'Ctrl+V',
            icon: <Clipboard className="w-3.5 h-3.5" />,
            onClick: () => void pasteFromClipboard(false),
          },
          {
            type: 'action',
            id: 'caret-paste-plain',
            label: '粘贴为纯文本',
            shortcut: 'Ctrl+Shift+V',
            icon: <ClipboardType className="w-3.5 h-3.5" />,
            onClick: () => void pasteFromClipboard(true),
          },
          {
            type: 'action',
            id: 'caret-select-all',
            label: '全选文档',
            shortcut: 'Ctrl+A',
            icon: <CheckSquare className="w-3.5 h-3.5" />,
            onClick: () => editor.chain().focus().selectAll().run(),
          },
          { type: 'separator', id: 'sep-caret-1' },
          {
            type: 'action',
            id: 'caret-insert',
            label: '快速插入',
            icon: <Plus className="w-3.5 h-3.5" />,
            children: [
              {
                type: 'action',
                id: 'ins-image',
                label: '插入图片（本地 / 链接）',
                icon: <ImagePlus className="w-3.5 h-3.5" />,
                onClick: () => runCommand('image'),
              },
              {
                type: 'action',
                id: 'ins-table',
                label: '交互表格 (3×3)',
                icon: <Table2 className="w-3.5 h-3.5" />,
                onClick: () => runCommand('table', { rows: 3, cols: 3 }),
              },
              {
                type: 'action',
                id: 'ins-code',
                label: '代码块',
                icon: <Code2 className="w-3.5 h-3.5" />,
                onClick: () => runCommand('codeBlock'),
              },
              {
                type: 'action',
                id: 'ins-diagram',
                label: '图形化图表',
                icon: <GitBranch className="w-3.5 h-3.5" />,
                onClick: onOpenDiagramBuilder,
              },
              {
                type: 'action',
                id: 'ins-math',
                label: '数学公式块',
                icon: <Sigma className="w-3.5 h-3.5" />,
                onClick: () => runCommand('mathBlock'),
              },
              {
                type: 'action',
                id: 'ins-task',
                label: '任务清单',
                icon: <CheckSquare className="w-3.5 h-3.5" />,
                onClick: () => runCommand('checklist'),
              },
              {
                type: 'action',
                id: 'ins-hr',
                label: '水平分割线',
                icon: <Minus className="w-3.5 h-3.5" />,
                onClick: () => runCommand('hr'),
              },
              {
                type: 'action',
                id: 'ins-datetime',
                label: '当前日期时间',
                icon: <CalendarClock className="w-3.5 h-3.5" />,
                onClick: () =>
                  editor.chain().focus().insertContent(formatLocalDateTime()).run(),
              },
            ],
          },
          {
            type: 'action',
            id: 'caret-para',
            label: '段落类型',
            icon: <Pilcrow className="w-3.5 h-3.5" />,
            children: [
              {
                type: 'action',
                id: 'para-p',
                label: '正文段落',
                icon: <Pilcrow className="w-3.5 h-3.5" />,
                onClick: () => editor.chain().focus().setParagraph().run(),
              },
              {
                type: 'action',
                id: 'para-h1',
                label: '一级标题 H1',
                icon: <Heading1 className="w-3.5 h-3.5" />,
                onClick: () => runCommand('h1'),
              },
              {
                type: 'action',
                id: 'para-h2',
                label: '二级标题 H2',
                icon: <Heading2 className="w-3.5 h-3.5" />,
                onClick: () => runCommand('h2'),
              },
              {
                type: 'action',
                id: 'para-h3',
                label: '三级标题 H3',
                icon: <Heading3 className="w-3.5 h-3.5" />,
                onClick: () => runCommand('h3'),
              },
              {
                type: 'action',
                id: 'para-quote',
                label: '引用块',
                icon: <Quote className="w-3.5 h-3.5" />,
                onClick: () => runCommand('quote'),
              },
              {
                type: 'action',
                id: 'para-ul',
                label: '无序列表',
                icon: <List className="w-3.5 h-3.5" />,
                onClick: () => runCommand('ul'),
              },
              {
                type: 'action',
                id: 'para-ol',
                label: '有序列表',
                icon: <ListOrdered className="w-3.5 h-3.5" />,
                onClick: () => runCommand('ol'),
              },
            ],
          },
        ];

        if (pluginSlashCommands.length > 0) {
          caretItems.push({
            type: 'action',
            id: 'caret-plugins',
            label: '插件命令',
            icon: <Sparkles className="w-3.5 h-3.5" />,
            children: pluginSlashCommands.map((cmd) => ({
              type: 'action',
              id: `plugin-cmd-${cmd.id}`,
              label: cmd.title,
              icon: <Sparkles className="w-3.5 h-3.5" />,
              onClick: () => cmd.run(pluginContext),
            })),
          });
        }

        caretItems.push({
          type: 'action',
          id: 'caret-slash',
          label: '唤起 / 命令与插件面板',
          shortcut: '/',
          icon: <Sparkles className="w-3.5 h-3.5" />,
          onClick: () => {
            slashTriggeredByKeyRef.current = false;
            setSlashQuery('');
            setSlashIndex(0);
            setSlashOpen(true);
          },
        });

        setCtxMenu({
          open: true,
          x: e.clientX,
          y: e.clientY,
          items: caretItems,
        });
      },
      [
        editor,
        runCommand,
        onOpenDiagramBuilder,
        onFindText,
        pluginSlashCommands,
        pluginContext,
        writeClipboardSafe,
        pasteFromClipboard,
        handleOpenLink,
        openLinkModal,
      ]
    );

    return (
      <div
        className={`relative flex-1 min-h-0 flex flex-col overflow-hidden${ctrlLinkMode ? ' md-ctrl-link-mode' : ''}`}
      >
        {/* Contextual Link Action Bar — tap/select any link on mobile or desktop to jump, copy, or edit */}
        {activeLink && editor && (
          <div
            role="toolbar"
            aria-label="链接快捷操作栏"
            className="flex items-center gap-1.5 px-3 sm:px-4 py-1.5 text-xs overflow-x-auto shrink-0 no-print"
            style={{
              backgroundColor: 'var(--md-surface)',
              borderBottom: '1px solid var(--md-border)',
            }}
          >
            <Link2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--md-accent)' }} />
            <span
              className="truncate max-w-[160px] sm:max-w-[340px] font-mono text-[11px]"
              style={{ color: 'var(--md-muted)' }}
              title={activeLink.href}
            >
              {activeLink.href}
            </span>
            <button
              type="button"
              onClick={() => void handleOpenLink(activeLink.href)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-white font-medium cursor-pointer whitespace-nowrap shrink-0"
              style={{ backgroundColor: 'var(--md-accent)' }}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>打开链接</span>
              <span className="hidden md:inline opacity-80 text-[10px]">(Ctrl+点击)</span>
            </button>
            <button
              type="button"
              onClick={() => void writeClipboardSafe(activeLink.href, '已复制链接地址')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0"
              style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
            >
              <Copy className="w-3.5 h-3.5" />
              <span>复制</span>
            </button>
            <button
              type="button"
              onClick={() => openLinkModal(activeLink.href)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0"
              style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>编辑</span>
            </button>
            {activeLink.fromMark && (
              <button
                type="button"
                onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-red-600 dark:text-red-400 cursor-pointer whitespace-nowrap shrink-0"
                style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>取消链接</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveLink(null)}
              aria-label="关闭链接操作栏"
              className="ml-auto p-1 rounded-md cursor-pointer shrink-0 opacity-70 hover:opacity-100"
              style={{ color: 'var(--md-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Contextual Table Editing Bar — appears cleanly whenever cursor is inside a table */}
        {inTable && editor && (
          <div
            role="toolbar"
            aria-label="表格快捷编辑栏"
            className="flex items-center gap-1.5 px-4 py-1.5 text-xs overflow-x-auto shrink-0 no-print"
            style={{
              backgroundColor: 'var(--md-surface)',
              borderBottom: '1px solid var(--md-border)',
            }}
          >
            <span className="font-medium mr-1 whitespace-nowrap" style={{ color: 'var(--md-muted)' }}>
              表格操作：
            </span>
            <button
              type="button"
              onClick={() => editor.chain().focus().addRowAfter().run()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap"
              style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
            >
              <Rows3 className="w-3.5 h-3.5" />
              下方插行
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().addColumnAfter().run()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap"
              style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
            >
              <Columns3 className="w-3.5 h-3.5" />
              右侧插列
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().deleteRow().run()}
              className="px-2 py-1 rounded-md cursor-pointer whitespace-nowrap"
              style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
            >
              删除当前行
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().deleteColumn().run()}
              className="px-2 py-1 rounded-md cursor-pointer whitespace-nowrap"
              style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
            >
              删除当前列
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().deleteTable().run()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-red-600 dark:text-red-400 cursor-pointer whitespace-nowrap ml-auto"
              style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              删除表格
            </button>
          </div>
        )}

        {/* Unified Full-Canvas Live WYSIWYG Markdown Document */}
        <div
          ref={scrollContainerRef}
          data-testid="live-markdown-editor-canvas"
          onContextMenu={handleEditorContextMenu}
          onClick={(e) => {
            if (e.target === scrollContainerRef.current) {
              editor?.commands.focus('end');
            }
          }}
          className="flex-1 overflow-y-auto px-5 py-7 sm:px-10 sm:py-10 pb-24 md:pb-16 cursor-text"
          style={{ backgroundColor: 'var(--md-bg)' }}
        >
          <div className="md-preview-prose">
            <EditorContent editor={editor} />
          </div>
        </div>

        <ContextMenu
          open={ctxMenu.open}
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={ctxMenu.items}
          ariaLabel="正文编辑区快捷菜单"
          onClose={() => setCtxMenu((prev) => ({ ...prev, open: false }))}
        />

        {/* Slash Command / Plugin Palette Modal */}
        {slashOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="斜杠命令与插件菜单"
            className="fixed inset-0 z-50 flex items-start justify-center pt-20 px-4 bg-black/25"
            onClick={() => setSlashOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
              style={{
                backgroundColor: 'var(--md-bg)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-text)',
              }}
            >
              <div
                className="px-3.5 py-2.5 flex items-center gap-2"
                style={{ borderBottom: '1px solid var(--md-border)' }}
              >
                <Plus className="w-4 h-4 shrink-0" style={{ color: 'var(--md-accent)' }} />
                <input
                  type="text"
                  autoFocus
                  value={slashQuery}
                  onChange={(e) => {
                    setSlashQuery(e.target.value);
                    setSlashIndex(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSlashOpen(false);
                      editor?.commands.focus();
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setSlashIndex((i) => Math.min(filteredSlashItems.length - 1, i + 1));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setSlashIndex((i) => Math.max(0, i - 1));
                    } else if (e.key === 'Enter' && filteredSlashItems[slashIndex]) {
                      e.preventDefault();
                      executeSlashItem(filteredSlashItems[slashIndex]);
                    }
                  }}
                  placeholder="搜索 Markdown 模块或插件命令（如 表格、图表、目录、会议）..."
                  aria-label="筛选命令"
                  className="flex-1 bg-transparent text-xs outline-none"
                />
              </div>

              <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
                {filteredSlashItems.length === 0 ? (
                  <div className="py-6 text-center text-xs" style={{ color: 'var(--md-muted)' }}>
                    没有匹配的命令或插件指令
                  </div>
                ) : (
                  filteredSlashItems.map((item, idx) => {
                    const active = idx === slashIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setSlashIndex(idx)}
                        onClick={() => executeSlashItem(item)}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left transition-colors cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--md-surface)' : 'transparent',
                        }}
                      >
                        <span
                          className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor: 'var(--md-surface-alt)',
                            color: item.category === '插件扩展' ? 'var(--md-accent)' : 'var(--md-text)',
                          }}
                        >
                          {item.icon}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium truncate">{item.title}</div>
                          <div className="text-[11px] truncate" style={{ color: 'var(--md-muted)' }}>
                            {item.category} · {item.description}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {/* Insert Image Modal (Local Upload + Image URL) */}
        {imageModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="插入图片"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setImageModalOpen(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/35"
            onClick={() => setImageModalOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
              style={{
                backgroundColor: 'var(--md-bg)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-text)',
              }}
            >
              <div
                className="px-4 py-3 flex items-center justify-between"
                style={{ borderBottom: '1px solid var(--md-border)' }}
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <ImagePlus className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                  <span>插入图片</span>
                </div>
                <button
                  type="button"
                  onClick={() => setImageModalOpen(false)}
                  aria-label="关闭插入图片弹窗"
                  className="p-1 rounded-md cursor-pointer opacity-70 hover:opacity-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-4">
                <div>
                  <input
                    ref={imageFileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const picked = e.target.files ? Array.from(e.target.files) : [];
                      e.target.value = '';
                      if (picked.length > 0) {
                        setImageModalOpen(false);
                        void insertImageFiles(picked);
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={imageBusy}
                    onClick={() => imageFileInputRef.current?.click()}
                    className="w-full py-4 px-3 rounded-xl border border-dashed flex flex-col items-center justify-center gap-1.5 text-xs transition-colors cursor-pointer hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--md-surface)',
                      borderColor: 'var(--md-border)',
                    }}
                  >
                    <Upload className="w-5 h-5" style={{ color: 'var(--md-accent)' }} />
                    <span className="font-medium">
                      {imageBusy ? '正在处理图片...' : '点击选择本地图片文件（支持多选）'}
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                      支持 PNG / JPG / WebP / GIF，自动适度压缩以适配本地与云端存储
                    </span>
                  </button>
                </div>

                <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--md-muted)' }}>
                  <span className="flex-1 h-px" style={{ backgroundColor: 'var(--md-border)' }} />
                  <span>或输入网络图片链接</span>
                  <span className="flex-1 h-px" style={{ backgroundColor: 'var(--md-border)' }} />
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs font-medium mb-1">图片地址 (URL)</label>
                    <input
                      type="url"
                      value={imageUrlInput}
                      onChange={(e) => setImageUrlInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleInsertImageFromUrl();
                        } else if (e.key === 'Escape') {
                          setImageModalOpen(false);
                        }
                      }}
                      placeholder="https://example.com/photo.png"
                      className="w-full px-3 py-2 rounded-lg text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                        color: 'var(--md-text)',
                      }}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">图片说明 (可选)</label>
                    <input
                      type="text"
                      value={imageAltInput}
                      onChange={(e) => setImageAltInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleInsertImageFromUrl();
                        } else if (e.key === 'Escape') {
                          setImageModalOpen(false);
                        }
                      }}
                      placeholder="例如：架构示意图"
                      className="w-full px-3 py-2 rounded-lg text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                        color: 'var(--md-text)',
                      }}
                    />
                  </div>
                </div>

                <p className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                  提示：在正文中可直接按 <kbd className="px-1 py-0.5 rounded border" style={{ borderColor: 'var(--md-border)' }}>Ctrl+V</kbd> 粘贴剪贴板截图，或直接拖入本地图片文件。
                </p>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setImageModalOpen(false)}
                    className="px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                    style={{
                      backgroundColor: 'var(--md-surface)',
                      border: '1px solid var(--md-border)',
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={handleInsertImageFromUrl}
                    disabled={!imageUrlInput.trim()}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer disabled:opacity-45"
                    style={{ backgroundColor: 'var(--md-accent)' }}
                  >
                    插入链接图片
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Insert / Edit Link Modal */}
        {linkModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="编辑超链接"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setLinkModalOpen(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/35"
            onClick={() => setLinkModalOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
              style={{
                backgroundColor: 'var(--md-bg)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-text)',
              }}
            >
              <div
                className="px-4 py-3 flex items-center justify-between"
                style={{ borderBottom: '1px solid var(--md-border)' }}
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Link2 className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                  <span>{linkHasExisting ? '编辑超链接' : '插入超链接'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setLinkModalOpen(false)}
                  aria-label="关闭链接弹窗"
                  className="p-1 rounded-md cursor-pointer opacity-70 hover:opacity-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">链接地址 (URL)</label>
                  <input
                    type="url"
                    autoFocus
                    value={linkUrlInput}
                    onChange={(e) => setLinkUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApplyLinkModal();
                      } else if (e.key === 'Escape') {
                        setLinkModalOpen(false);
                      }
                    }}
                    placeholder="https://example.com"
                    className="w-full px-3 py-2 rounded-lg text-xs outline-none font-mono"
                    style={{
                      backgroundColor: 'var(--md-surface)',
                      border: '1px solid var(--md-border)',
                      color: 'var(--md-text)',
                    }}
                  />
                </div>

                {linkNeedsTextInput && (
                  <div>
                    <label className="block text-xs font-medium mb-1">显示文字 (可选)</label>
                    <input
                      type="text"
                      value={linkTextInput}
                      onChange={(e) => setLinkTextInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleApplyLinkModal();
                        } else if (e.key === 'Escape') {
                          setLinkModalOpen(false);
                        }
                      }}
                      placeholder="留空则直接显示网址"
                      className="w-full px-3 py-2 rounded-lg text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                        color: 'var(--md-text)',
                      }}
                    />
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  {linkHasExisting ? (
                    <button
                      type="button"
                      onClick={() => {
                        editor?.chain().focus().extendMarkRange('link').unsetLink().run();
                        setLinkModalOpen(false);
                        onNotify?.('已取消链接');
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs text-red-600 dark:text-red-400 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      <span>取消链接</span>
                    </button>
                  ) : (
                    <span />
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setLinkModalOpen(false)}
                      className="px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyLinkModal}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer"
                      style={{ backgroundColor: 'var(--md-accent)' }}
                    >
                      确定
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);
