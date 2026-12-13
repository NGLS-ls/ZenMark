import type { DiagramType } from '../types/editor';

export interface DiagramTemplate {
  type: DiagramType;
  label: string;
  description: string;
  code: string;
}

export const DIAGRAM_TEMPLATES: DiagramTemplate[] = [
  {
    type: 'flowchart',
    label: '流程图',
    description: '业务流程、决策分支与系统链路',
    code: `flowchart LR
  A[起草文档] --> B{是否启用云同步?}
  B -->|是| C[实时写入 Firestore]
  B -->|否| D[保存至本地缓存]
  C --> E[Android / Windows 双端自动更新]
  D --> F[离线继续编辑]`,
  },
  {
    type: 'sequence',
    label: '时序图',
    description: '客户端、服务与同步交互时序',
    code: `sequenceDiagram
  participant Win as Windows 桌面端
  participant Cloud as 云端同步服务
  participant Mobile as Android 移动端
  Win->>Cloud: 推送文档修订
  Cloud-->>Win: 确认版本时间戳
  Cloud-->>Mobile: 实时推送快照更新
  Mobile->>Mobile: 自动刷新实时预览`,
  },
  {
    type: 'mindmap',
    label: '思维导图',
    description: '知识体系、头脑风暴与结构大纲',
    code: `mindmap
  root((墨简 Markdown))
    编辑体验
      极简分屏
      自定义快捷键
      专注写作模式
    完整语法
      GFM 表格与待办
      代码高亮
      KaTeX 数学公式
      Mermaid 图表
    双端交付
      Windows 便携 EXE
      Android APK`,
  },
  {
    type: 'gantt',
    label: '甘特图',
    description: '项目排期、里程碑与进度规划',
    code: `gantt
  title 产品迭代排期
  dateFormat  YYYY-MM-DD
  section 核心研发
  Markdown 解析引擎      :done, a1, 2026-03-01, 5d
  实时图表与数学公式     :active, a2, after a1, 4d
  section 双端构建
  云端同步与安全规则     :a3, after a2, 3d
  APK 与便携 EXE 打包    :a4, after a3, 2d`,
  },
  {
    type: 'pie',
    label: '饼图',
    description: '占比统计与结构分布',
    code: `pie showData
  title 团队文档类型占比
  "技术架构" : 38
  "产品需求" : 27
  "会议纪要" : 20
  "个人笔记" : 15`,
  },
  {
    type: 'class',
    label: '类图',
    description: '面向对象模型与数据关系',
    code: `classDiagram
  class MarkdownDoc {
    +string id
    +string title
    +string content
    +boolean pinned
    +sync() void
  }
  class SyncEngine {
    +connect() void
    +push(doc) Promise
  }
  SyncEngine --> MarkdownDoc : manages`,
  },
  {
    type: 'er',
    label: 'ER 图',
    description: '数据库实体与关联关系',
    code: `erDiagram
  USER ||--o{ DOCUMENT : owns
  USER ||--|| PREFERENCES : configures
  DOCUMENT {
    string id PK
    string title
    string folder
    timestamp updatedAt
  }`,
  },
  {
    type: 'state',
    label: '状态图',
    description: '状态流转与生命周期',
    code: `stateDiagram-v2
  [*] --> 本地草稿
  本地草稿 --> 同步中 : 触发防抖保存
  同步中 --> 已同步 : 云端确认
  同步中 --> 离线队列 : 网络中断
  离线队列 --> 同步中 : 恢复连接`,
  },
];

export interface FlowNodeDraft {
  from: string;
  to: string;
  label: string;
}

export function generateFlowchartFromEdges(
  direction: 'LR' | 'TD',
  edges: FlowNodeDraft[]
): string {
  const valid = edges.filter((e) => e.from.trim() && e.to.trim());
  if (valid.length === 0) return DIAGRAM_TEMPLATES[0].code;
  const idMap = new Map<string, string>();
  const getId = (name: string) => {
    const clean = name.trim();
    if (!idMap.has(clean)) {
      idMap.set(clean, `N${idMap.size + 1}`);
    }
    return idMap.get(clean)!;
  };
  const lines = [`flowchart ${direction}`];
  for (const edge of valid) {
    const fromId = getId(edge.from);
    const toId = getId(edge.to);
    const safeFrom = edge.from.trim().replace(/"/g, "'");
    const safeTo = edge.to.trim().replace(/"/g, "'");
    if (edge.label.trim()) {
      const safeLabel = edge.label.trim().replace(/"/g, "'");
      lines.push(`  ${fromId}["${safeFrom}"] -->|${safeLabel}| ${toId}["${safeTo}"]`);
    } else {
      lines.push(`  ${fromId}["${safeFrom}"] --> ${toId}["${safeTo}"]`);
    }
  }
  return lines.join('\n');
}

export function generatePieFromSlices(title: string, slices: { label: string; value: number }[]): string {
  const valid = slices.filter((s) => s.label.trim() && s.value > 0);
  if (valid.length === 0) return DIAGRAM_TEMPLATES[4].code;
  const safeTitle = title.replace(/\r?\n/g, ' ').trim() || '数据分布';
  const lines = ['pie showData', `  title ${safeTitle}`];
  for (const s of valid) {
    lines.push(`  "${s.label.replace(/\r?\n/g, ' ').trim().replace(/"/g, "'")}" : ${s.value}`);
  }
  return lines.join('\n');
}
