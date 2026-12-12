import type { MarkdownDoc } from '../types/editor';

const now = Date.now();

export const SEED_DOCUMENTS: MarkdownDoc[] = [
  {
    id: 'welcome-guide',
    title: '墨简 Markdown 使用指南与完整语法示例',
    folder: '入门指南',
    pinned: true,
    tags: ['语法', '图表', '双端同步'],
    createdAt: now - 3600_000 * 4,
    updatedAt: now - 3600_000,
    content: `# 墨简 Markdown — 极简双端文档工坊

欢迎使用 **墨简 Markdown**。这是一款面向 **Windows 桌面端** 与 **Android 移动端** 设计的极简通用 Markdown 处理器，支持编辑区所见即所得实时渲染、直接图形化图表画布、插件化开放生态、完整 GFM 语法、数学公式、自定义主题、快捷键配置及跨端云同步。

## 1. 核心排版与任务清单

编辑区直接渲染所有 Markdown 样式（支持输入 \`#\` 标题、\`- [ ]\` 任务、\`\`\` 代码块、输入 \`/\` 唤起命令与插件菜单），点击复选框即可实时更新：

- [x] 编辑即所见：标题、表格、代码块、数学公式与图表实时渲染
- [x] 支持 **深色模式**、精选主题、插件扩展主题及自定义配色/字号/行距
- [x] 开放插件接口：支持在设置内导入本地 \`.json\` 插件、远程清单或创建自定义命令插件
- [ ] 登录 Google 账号，开启 Windows 与 Android 实时云同步

> 极简并非减少功能，而是让每一处工具都在需要时触手可及，在写作时悄然隐退。

## 2. 直接图形化图表编辑（拖拽画布）

点击工具栏 **图形图表**（快捷键 \`Ctrl+Shift+D\`）或直接双击下方图表，即可在图形化画布上自由拖拽节点、点击连线并一键更新：

\`\`\`mermaid
flowchart TD
  A[Windows 便携版编辑] --> B[实时预览与图表渲染]
  B --> C{开启云端同步}
  C -->|Firestore 实时同步| D[Android 手机端随时查阅]
  C -->|本地优先缓存| E[完全离线可用]
\`\`\`

## 3. 代码高亮与一键复制

\`\`\`typescript
interface SyncPayload {
  id: string;
  title: string;
  updatedAt: number;
}

export async function syncDocument(doc: SyncPayload): Promise<string> {
  const timestamp = new Date(doc.updatedAt).toISOString();
  return \`Synced "\${doc.title}" at \${timestamp}\`;
}
\`\`\`

## 4. 数学公式（KaTeX）

行内公式示例：质能方程 $E = mc^2$，欧拉恒等式 $e^{i\\pi} + 1 = 0$。

块级公式示例（正态分布概率密度函数）：

$$
f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}} \\exp\\left( -\\frac{(x - \\mu)^2}{2\\sigma^2} \\right)
$$

## 5. 结构化表格

| 平台形态 | 打包方式 | 核心特性 | 交付产物 |
| :--- | :--- | :--- | :--- |
| Windows 桌面端 | Electron Portable | 免安装即开即用、原生快捷键 | \`.exe\` 便携可执行文件 |
| Android 移动端 | Capacitor Android | 拇指区底部导航、触控工具栏 | \`.apk\` 安装包 |
| 跨端 Web / PWA | Vite PWA | 离线缓存、浏览器一键安装 | 全平台通用 |

[^1]: 墨简内置了完整的 Capacitor Android 与 Electron Portable 构建配置文件，点击右上角「双端打包」即可查看一键出包方案。
`,
  },
  {
    id: 'architecture-spec',
    title: '双端架构与同步协议设计笔记',
    folder: '技术文档',
    pinned: false,
    tags: ['架构', '时序图'],
    createdAt: now - 3600_000 * 24,
    updatedAt: now - 3600_000 * 5,
    content: `# 双端架构与同步协议设计笔记

## 同步时序流程

\`\`\`mermaid
sequenceDiagram
  participant Editor as 编辑器 (Win / Android)
  participant Local as LocalStorage 缓存
  participant Cloud as Firebase Firestore
  Editor->>Local: 每次输入即时落盘 (<5ms)
  Editor->>Cloud: 防抖 1.2s 自动上传变更
  Cloud-->>Editor: 跨设备 onSnapshot 增量同步
\`\`\`

## 设计原则

1. **本地优先**：无网络状态下所有编辑、预览与导出功能完全可用。
2. **安全隔离**：每位用户的文档独立存储在 \`/users/{uid}/documents\` 路径下，由严格的安全规则保护。
3. **单一代码库**：同一套 React + TypeScript 工程同时输出 Web PWA、Android APK 与 Windows 免安装便携 EXE。
`,
  },
  {
    id: 'weekly-plan',
    title: '产品迭代甘特图与周报模板',
    folder: '项目规划',
    pinned: false,
    tags: ['甘特图', '计划'],
    createdAt: now - 3600_000 * 48,
    updatedAt: now - 3600_000 * 12,
    content: `# 本周工作计划与里程碑

## 进度甘特图

\`\`\`mermaid
gantt
  title Q2 版本发布计划
  dateFormat  YYYY-MM-DD
  section 文档核心
  语法引擎与大纲跳转     :done, d1, 2026-04-01, 4d
  可视化图表构建器       :active, d2, after d1, 3d
  section 体验与打包
  自定义主题与快捷键     :d3, after d2, 2d
  APK 与便携 EXE 验证    :d4, after d3, 2d
\`\`\`

## 关键产出

- 完成 8 种常用 Mermaid 图表模板与可视化编辑模式
- 优化移动端 390px 屏幕下的底栏布局与触控响应
- 提供标准化的 GitHub Actions 自动构建脚本
`,
  },
];
