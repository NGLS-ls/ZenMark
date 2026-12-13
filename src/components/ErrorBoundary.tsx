import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || '发生了意外错误' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ErrorBoundary caught error:', error, info);
  }

  private handleExportBackup = () => {
    try {
      const raw = localStorage.getItem('mojian_markdown_docs_v1') || '[]';
      const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mojian-emergency-backup-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // Ignore export error
    }
  };

  private handleResetCache = () => {
    try {
      localStorage.removeItem('mojian_workspace_prefs_v1');
      localStorage.removeItem('mojian_plugins_custom_v1');
      localStorage.removeItem('mojian_plugins_enabled_v1');
    } catch {
      // Ignore storage error
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="min-h-screen flex items-center justify-center p-6 bg-white dark:bg-[#0D1117] text-slate-900 dark:text-slate-100"
        >
          <div className="max-w-md w-full border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h1 className="text-lg font-semibold">应用遇到了意外中断</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 break-words">
              {this.state.message}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium cursor-pointer"
              >
                重新加载工作区
              </button>
              <button
                type="button"
                onClick={this.handleExportBackup}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm cursor-pointer"
              >
                导出本地文档备份
              </button>
              <button
                type="button"
                onClick={this.handleResetCache}
                className="px-3 py-2 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 text-sm cursor-pointer"
              >
                重置偏好与插件缓存
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
