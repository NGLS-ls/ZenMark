import React, { useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  KeyRound,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { AppUpdaterController } from '../hooks/useAppUpdater';
import { DEFAULT_GITHUB_REPO } from '../utils/updaterLogic';

interface UpdateCheckSectionProps {
  updater: AppUpdaterController;
  compact?: boolean;
}

function formatSizeMb(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '未知大小';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatPublishDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// GitHub updater backend is preserved in electron/updater.cjs and src/services/updaterService.ts;
// hide legacy GitHub configuration UI in the frontend while defaulting to RelayHub.
const SHOW_GITHUB_UPDATER_UI = false;

export const UpdateCheckSection: React.FC<UpdateCheckSectionProps> = ({
  updater,
  compact = false,
}) => {
  const {
    settings,
    updateInfo,
    checking,
    updating,
    progress,
    errorMessage,
    statusNotice,
    checkNow,
    applyUpdate,
    saveSettings,
    openReleaseUrl,
  } = updater;

  const [configExpanded, setConfigExpanded] = useState(false);
  const [repoInput, setRepoInput] = useState(settings?.repo || DEFAULT_GITHUB_REPO);
  const [tokenInput, setTokenInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (settings?.repo) {
      setRepoInput(settings.repo);
    }
  }, [settings?.repo]);

  useEffect(() => {
    if (updateInfo?.auth_required) {
      setConfigExpanded(true);
    }
  }, [updateInfo?.auth_required]);

  const currentVersion = updateInfo?.current_version || settings?.current_version || '1.0.0';
  const latestVersion = updateInfo?.latest_version || updateInfo?.tag_name || null;
  const repo = updateInfo?.repo || settings?.repo || DEFAULT_GITHUB_REPO;
  const hasUpdate = Boolean(updateInfo?.has_update);
  const hasToken = Boolean(updateInfo?.has_token ?? settings?.has_token);
  const canSelfUpdate = Boolean(updateInfo?.can_self_update ?? settings?.can_self_update);
  const canDownload = hasUpdate && Boolean(updateInfo?.download_url);
  const platform = updateInfo?.platform ?? settings?.platform ?? 'web';
  const isRelayHub = (updateInfo?.provider ?? settings?.provider ?? 'relayhub') !== 'github';

  const handleSaveConfig = async () => {
    setSavingSettings(true);
    const trimmedToken = tokenInput.trim();
    const ok = await saveSettings(repoInput.trim(), trimmedToken ? trimmedToken : null, false);
    setSavingSettings(false);
    if (ok) {
      setTokenInput('');
      void checkNow();
    }
  };

  const handleClearToken = async () => {
    setSavingSettings(true);
    const ok = await saveSettings(repoInput.trim(), null, true);
    setSavingSettings(false);
    if (ok) {
      setTokenInput('');
      void checkNow();
    }
  };

  const actionButtonLabel = canSelfUpdate
    ? updating
      ? '正在拉取并升级...'
      : '立即拉取并升级'
    : platform === 'android'
      ? '下载新版 APK'
      : '下载新版安装包';

  return (
    <div
      data-testid="update-check-section"
      className={compact ? 'p-4 rounded-2xl space-y-3.5' : 'p-4 rounded-xl space-y-4'}
      style={{
        backgroundColor: 'var(--md-surface)',
        border: '1px solid var(--md-border)',
      }}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <ArrowUpCircle className="w-4 h-4 shrink-0" style={{ color: 'var(--md-accent)' }} />
            <h4 className="text-sm font-semibold">
              检查更新
            </h4>
            <span
              className="px-2 py-0.5 rounded-md font-mono text-[11px] tabular-nums"
              style={{
                backgroundColor: 'var(--md-bg)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-muted)',
              }}
            >
              v{currentVersion}
            </span>
          </div>
          <p className="text-xs truncate" style={{ color: 'var(--md-muted)' }}>
            更新源：{isRelayHub ? 'RelayHub' : `GitHub Releases（${repo}）`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={checking || updating}
            onClick={() => void checkNow()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-text)',
            }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>{checking ? '检查中...' : '检查更新'}</span>
          </button>

          {canDownload && (
            <button
              type="button"
              disabled={updating || checking}
              onClick={() => void applyUpdate()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg text-white cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--md-accent)' }}
            >
              {canSelfUpdate ? (
                <ArrowUpCircle className="w-3.5 h-3.5" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{actionButtonLabel}</span>
            </button>
          )}
        </div>
      </div>

      {/* Status Summary Banner */}
      <div
        className="px-3.5 py-2.5 rounded-xl text-xs leading-relaxed"
        style={{
          backgroundColor: 'var(--md-bg)',
          border: hasUpdate
            ? '1px solid var(--md-accent)'
            : '1px solid var(--md-border)',
        }}
      >
        <div className="flex items-center justify-between gap-2 font-medium">
          <span style={{ color: hasUpdate ? 'var(--md-accent)' : 'var(--md-text)' }}>
            {checking
              ? '正在连接 RelayHub 检查最新版本...'
              : hasUpdate && latestVersion
                ? `发现新版本：v${currentVersion} → v${latestVersion}`
                : updateInfo?.detail || '点击「检查更新」获取最新版本信息。'}
          </span>
          {!checking &&
            !hasUpdate &&
            updateInfo &&
            !updateInfo.auth_required &&
            (updateInfo.status ? updateInfo.status === 'up_to_date' : Boolean(updateInfo.latest_version)) && (
            <CheckCircle2
              className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
          )}
        </div>
        {hasUpdate && updateInfo?.detail && (
          <p className="mt-1 text-[11px]" style={{ color: 'var(--md-muted)' }}>
            {updateInfo.detail}
          </p>
        )}
      </div>

      {/* Release Notes & Package Metadata */}
      {updateInfo && (updateInfo.release_title || updateInfo.release_notes || updateInfo.asset_name) && (
        <div
          className="p-3.5 rounded-xl space-y-2.5"
          style={{
            backgroundColor: 'var(--md-bg)',
            border: '1px solid var(--md-border)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold">
              {updateInfo.release_title || updateInfo.tag_name}
            </span>
            <div className="flex items-center gap-2">
              {updateInfo.published_at && (
                <span className="text-[11px] tabular-nums" style={{ color: 'var(--md-muted)' }}>
                  {formatPublishDate(updateInfo.published_at)}
                </span>
              )}
              {updateInfo.release_url && (isRelayHub || SHOW_GITHUB_UPDATER_UI) && (
                <button
                  type="button"
                  onClick={() => void openReleaseUrl(updateInfo.release_url!)}
                  className="inline-flex items-center gap-1 text-[11px] cursor-pointer hover:underline"
                  style={{ color: 'var(--md-accent)' }}
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>{isRelayHub ? '下载页' : 'Release 页'}</span>
                </button>
              )}
            </div>
          </div>

          {updateInfo.release_notes && (
            <div
              className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg px-3 py-2 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--md-surface)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-muted)',
              }}
            >
              {updateInfo.release_notes}
            </div>
          )}

          {updateInfo.asset_name && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]"
              style={{ color: 'var(--md-muted)' }}
            >
              <span className="font-mono break-all">
                安装包：{updateInfo.asset_name}（{formatSizeMb(updateInfo.asset_size)}）
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {canSelfUpdate
                    ? updateInfo.checksum_url
                      ? 'SHA256 + PE 完整性校验 · 自动安装升级'
                      : 'PE 文件头校验 · 自动安装升级'
                    : updateInfo.checksum_url
                      ? '官方 Release · 附带 SHA256 校验'
                      : '官方安全分发'}
                </span>
              </span>
            </div>
          )}
        </div>
      )}

      {/* Download / Verification Progress */}
      {progress && (
        <div
          className="p-3 rounded-xl space-y-2"
          style={{
            backgroundColor: 'var(--md-bg)',
            border: '1px solid var(--md-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2 text-xs font-medium">
            <span className="truncate">{progress.message}</span>
            <span className="font-mono tabular-nums shrink-0" style={{ color: 'var(--md-accent)' }}>
              {progress.percent}%
            </span>
          </div>
          <div
            className="h-2 w-full rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--md-surface-alt)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-200"
              style={{
                width: `${Math.min(100, Math.max(4, progress.percent))}%`,
                backgroundColor: 'var(--md-accent)',
              }}
            />
          </div>
        </div>
      )}

      {/* Status Notice */}
      {statusNotice && !errorMessage && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-xl text-xs text-emerald-700 dark:text-emerald-400"
          style={{
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
          }}
        >
          {statusNotice}
        </div>
      )}

      {/* Error Notice */}
      {errorMessage && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-xl text-xs text-red-600 dark:text-red-400 break-words"
          style={{
            backgroundColor: 'rgba(220, 38, 38, 0.08)',
            border: '1px solid rgba(220, 38, 38, 0.25)',
          }}
        >
          {errorMessage}
        </div>
      )}

      {/* Collapsible Repo & Private Token Config (GitHub backend preserved, hidden in frontend) */}
      {SHOW_GITHUB_UPDATER_UI && (
      <div
        className="rounded-xl overflow-hidden"
        style={{
          backgroundColor: 'var(--md-bg)',
          border: '1px solid var(--md-border)',
        }}
      >
        <button
          type="button"
          onClick={() => setConfigExpanded((prev) => !prev)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-medium cursor-pointer"
          style={{ color: 'var(--md-muted)' }}
        >
          <span className="inline-flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5" />
            <span>
              更新源仓库与私有 Token 设置{hasToken ? '（已配置 Token）' : ''}
            </span>
          </span>
          {configExpanded ? (
            <ChevronUp className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          )}
        </button>

        {configExpanded && (
          <div
            className="px-3.5 py-3 space-y-3 text-xs"
            style={{ borderTop: '1px solid var(--md-border)' }}
          >
            <div className="space-y-1">
              <label className="block text-[11px] font-medium" style={{ color: 'var(--md-muted)' }}>
                GitHub 仓库（owner/repo）
              </label>
              <input
                type="text"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                placeholder={DEFAULT_GITHUB_REPO}
                className="w-full px-3 py-1.5 rounded-lg font-mono text-xs outline-none"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium" style={{ color: 'var(--md-muted)' }}>
                GitHub Token（仅私有仓库或解除匿名限流时需要，桌面端仅保存于本地配置）
              </label>
              <input
                type="password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder={
                  hasToken ? '已保存 Token（留空保持不变，输入新值可覆盖）' : '可选，填入 github_pat_...'
                }
                className="w-full px-3 py-1.5 rounded-lg font-mono text-xs outline-none"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={savingSettings || updating}
                onClick={() => void handleSaveConfig()}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: 'var(--md-accent)' }}
              >
                {savingSettings ? '保存中...' : '保存并检查'}
              </button>
              {hasToken && (
                <button
                  type="button"
                  disabled={savingSettings || updating}
                  onClick={() => void handleClearToken()}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--md-surface)',
                    border: '1px solid var(--md-border)',
                    color: 'var(--md-muted)',
                  }}
                >
                  清除已存 Token
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      )}
    </div>
  );
};
