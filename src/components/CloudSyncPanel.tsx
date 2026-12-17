import React, { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  Server,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { SyncState } from '../types/editor';
import {
  DEFAULT_SELF_HOSTED_URL,
  decodePairingCode,
  encodePairingCode,
  formatStorageBytes,
  type SelfHostedLoginParams,
  type SelfHostedStorageStats,
  type SyncProviderChoice,
} from '../services/selfHostedSync';

export interface SelfHostedSyncController {
  connected: boolean;
  connecting: boolean;
  wsConnected: boolean;
  serverUrl: string;
  username: string;
  passphrase: string;
  stats: SelfHostedStorageStats | null;
  error: string;
  login: (params: SelfHostedLoginParams) => Promise<void>;
  logout: () => Promise<void>;
  refreshStats: () => Promise<void>;
}

export interface CloudSyncPanelProps {
  compact?: boolean;
  selectedProvider: SyncProviderChoice;
  onSelectProvider: (provider: SyncProviderChoice) => void;
  user: User | null;
  syncState: SyncState;
  syncMessage: string;
  selfHosted: SelfHostedSyncController;
  onSignInFirebase: () => Promise<void>;
  onSignOutFirebase: () => Promise<void>;
  onForceSync: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

function detectFirebaseRestrictedRuntime(): { restricted: boolean; reason: string } {
  if (typeof window === 'undefined') return { restricted: false, reason: '' };
  if (window.mojianDesktop?.isElectron || window.location.protocol === 'file:') {
    return {
      restricted: true,
      reason:
        '桌面端（Electron file:// 协议）受 Google OAuth 弹窗安全策略限制，Firebase Google 登录会触发 auth/internal-error。建议在桌面端与手机端使用「自建 VPS 同步（零明文 E2EE）」，Firebase 适合网页端使用。',
    };
  }
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) {
    return {
      restricted: true,
      reason:
        'Android 客户端内置 WebView 被 Google 禁止直接弹窗授权（disallowed_useragent）。建议切换到「自建 VPS 同步（零明文 E2EE）」实现 Windows 与 Android 稳定实时同步。',
    };
  }
  return { restricted: false, reason: '' };
}

export const CloudSyncPanel: React.FC<CloudSyncPanelProps> = ({
  compact = false,
  selectedProvider,
  onSelectProvider,
  user,
  syncState,
  syncMessage,
  selfHosted,
  onSignInFirebase,
  onSignOutFirebase,
  onForceSync,
  onNotify,
}) => {
  const [serverUrl, setServerUrl] = useState<string>(
    selfHosted.serverUrl || DEFAULT_SELF_HOSTED_URL
  );
  const [username, setUsername] = useState<string>(selfHosted.username || 'admin');
  const [password, setPassword] = useState<string>('');
  const [passphrase, setPassphrase] = useState<string>('');
  const [showPassphrase, setShowPassphrase] = useState<boolean>(false);
  const [pairingInput, setPairingInput] = useState<string>('');
  const [showPairingInput, setShowPairingInput] = useState<boolean>(false);
  const [copiedPairing, setCopiedPairing] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string>('');
  const [refreshingStats, setRefreshingStats] = useState<boolean>(false);

  const firebaseRuntime = useMemo(() => detectFirebaseRestrictedRuntime(), []);

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');
    try {
      await selfHosted.login({
        serverUrl: serverUrl.trim(),
        username: username.trim(),
        password,
        passphrase,
      });
      setPassword('');
      setPassphrase('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '连接自建服务器失败');
    }
  };

  const handleApplyPairingCode = () => {
    setLocalError('');
    try {
      const parsed = decodePairingCode(pairingInput);
      setServerUrl(parsed.serverUrl);
      setUsername(parsed.username);
      if (parsed.passphrase) {
        setPassphrase(parsed.passphrase);
      }
      setPairingInput('');
      setShowPairingInput(false);
      onNotify?.('已从配对码填入服务器与加密口令，请输入登录密码完成连接');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '配对码无效');
    }
  };

  const handleCopyPairingCode = async () => {
    if (!selfHosted.connected || !selfHosted.serverUrl || !selfHosted.username) return;
    try {
      const code = encodePairingCode({
        serverUrl: selfHosted.serverUrl,
        username: selfHosted.username,
        passphrase: selfHosted.passphrase,
      });
      await navigator.clipboard.writeText(code);
      setCopiedPairing(true);
      onNotify?.('已复制配对码（含加密口令，请勿分享给他人）');
      window.setTimeout(() => setCopiedPairing(false), 2200);
    } catch {
      onNotify?.('复制失败，请检查剪贴板权限');
    }
  };

  const handleRefreshStats = async () => {
    setRefreshingStats(true);
    try {
      await selfHosted.refreshStats();
    } finally {
      setRefreshingStats(false);
    }
  };

  const usedPercent = useMemo(() => {
    if (!selfHosted.stats || !selfHosted.stats.quota_bytes) return 0;
    return Math.min(100, (selfHosted.stats.used_bytes / selfHosted.stats.quota_bytes) * 100);
  }, [selfHosted.stats]);

  const quotaBarColor =
    usedPercent >= 90 ? '#dc2626' : usedPercent >= 75 ? '#d97706' : 'var(--md-accent)';

  const displayError = localError || selfHosted.error;

  return (
    <div className="space-y-4">
      {!compact && (
        <div>
          <h3 className="text-sm font-semibold">跨端云同步（Windows / Android / Web）</h3>
          <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--md-muted)' }}>
            支持自建轻量 VPS 零明文加密同步与 Firebase 云同步两种引擎，按需切换使用。
          </p>
        </div>
      )}

      {/* Provider Switcher */}
      <div
        className="grid grid-cols-2 gap-1.5 p-1 rounded-xl"
        style={{
          backgroundColor: 'var(--md-surface)',
          border: '1px solid var(--md-border)',
        }}
      >
        <button
          type="button"
          onClick={() => onSelectProvider('selfhosted')}
          className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors"
          style={{
            backgroundColor: selectedProvider === 'selfhosted' ? 'var(--md-bg)' : 'transparent',
            color: selectedProvider === 'selfhosted' ? 'var(--md-accent)' : 'var(--md-muted)',
            border:
              selectedProvider === 'selfhosted'
                ? '1px solid var(--md-border)'
                : '1px solid transparent',
          }}
        >
          <Server className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">自建 VPS (零明文)</span>
          {selfHosted.connected && (
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-label="已连接" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelectProvider('firebase')}
          className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors"
          style={{
            backgroundColor: selectedProvider === 'firebase' ? 'var(--md-bg)' : 'transparent',
            color: selectedProvider === 'firebase' ? 'var(--md-accent)' : 'var(--md-muted)',
            border:
              selectedProvider === 'firebase'
                ? '1px solid var(--md-border)'
                : '1px solid transparent',
          }}
        >
          <Cloud className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Firebase 云同步</span>
          {user && (
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-label="已连接" />
          )}
        </button>
      </div>

      {/* ==================== SELF-HOSTED E2EE VPS SYNC ==================== */}
      {selectedProvider === 'selfhosted' && (
        <div className="space-y-4">
          {selfHosted.connected ? (
            <>
              {/* Connected Session Card */}
              <div
                className="p-4 rounded-xl space-y-3"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span className="text-sm font-semibold truncate">{selfHosted.serverUrl}</span>
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium"
                        style={{
                          backgroundColor: 'var(--md-bg)',
                          border: '1px solid var(--md-border)',
                          color: selfHosted.wsConnected ? '#10b981' : 'var(--md-muted)',
                        }}
                      >
                        {selfHosted.wsConnected ? (
                          <>
                            <Wifi className="w-3 h-3" />
                            实时推送在线
                          </>
                        ) : (
                          <>
                            <WifiOff className="w-3 h-3" />
                            自动重连中
                          </>
                        )}
                      </span>
                    </div>
                    <div className="text-xs flex items-center gap-2 flex-wrap" style={{ color: 'var(--md-muted)' }}>
                      <span>账号：{selfHosted.username}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        AES-256-GCM 零明文加密
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {syncMessage || (syncState === 'synced' ? '已同步' : '同步中')}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Action buttons */}
                <div className="flex items-center gap-2 flex-wrap pt-1">
                  <button
                    type="button"
                    onClick={() => void onForceSync()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg cursor-pointer"
                    style={{
                      backgroundColor: 'var(--md-accent)',
                      color: '#FFFFFF',
                    }}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    立即双向同步
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyPairingCode()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg cursor-pointer"
                    style={{
                      backgroundColor: 'var(--md-bg)',
                      border: '1px solid var(--md-border)',
                    }}
                  >
                    {copiedPairing ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedPairing ? '已复制配对码' : '复制多端配对码'}
                  </button>

                  <button
                    type="button"
                    onClick={() => void selfHosted.logout()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg cursor-pointer text-red-600 dark:text-red-400"
                    style={{
                      backgroundColor: 'var(--md-bg)',
                      border: '1px solid var(--md-border)',
                    }}
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    退出登录
                  </button>
                </div>
              </div>

              {/* VPS Disk Quota & Deduplication Card */}
              <div
                className="p-4 rounded-xl space-y-2.5"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <HardDrive className="w-3.5 h-3.5" style={{ color: 'var(--md-accent)' }} />
                    VPS 存储配额与去重统计
                  </div>
                  <button
                    type="button"
                    disabled={refreshingStats}
                    onClick={() => void handleRefreshStats()}
                    className="inline-flex items-center gap-1 text-[11px] cursor-pointer hover:opacity-80 disabled:opacity-50"
                    style={{ color: 'var(--md-muted)' }}
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshingStats ? 'animate-spin' : ''}`} />
                    刷新
                  </button>
                </div>

                {selfHosted.stats ? (
                  <>
                    <div
                      className="w-full h-2 rounded-full overflow-hidden"
                      style={{ backgroundColor: 'var(--md-bg)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(usedPercent, 1.5)}%`,
                          backgroundColor: quotaBarColor,
                        }}
                      />
                    </div>
                    <div
                      className="flex items-center justify-between text-xs tabular-nums flex-wrap gap-1"
                      style={{ color: 'var(--md-muted)' }}
                    >
                      <span>
                        已用 {formatStorageBytes(selfHosted.stats.used_bytes)} /{' '}
                        {formatStorageBytes(selfHosted.stats.quota_bytes)}（{usedPercent.toFixed(1)}%）
                      </span>
                      <span>
                        {selfHosted.stats.doc_count} 篇密文文档 · {selfHosted.stats.blob_count} 张去重图片
                      </span>
                    </div>
                    <div className="text-[11px] tabular-nums" style={{ color: 'var(--md-muted)' }}>
                      SQLite 密文库：{formatStorageBytes(selfHosted.stats.db_bytes)} · 密文图片存储：
                      {formatStorageBytes(selfHosted.stats.blob_bytes)} · 版本号 rev #{selfHosted.stats.global_rev}
                    </div>
                  </>
                ) : (
                  <div className="text-xs" style={{ color: 'var(--md-muted)' }}>
                    正在读取服务器存储统计...
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Login / Configure Form */
            <form
              onSubmit={(e) => void handleConnectSubmit(e)}
              className="p-4 rounded-xl space-y-3.5"
              style={{
                backgroundColor: 'var(--md-surface)',
                border: '1px solid var(--md-border)',
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-sm font-semibold">
                    <Lock className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                    连接私人零明文同步服务器
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                    文档正文、标题、TOTP 密钥与内嵌图片均在本地经 AES-256-GCM 加密后上传，VPS 仅存密文并自动对大图片按 HMAC 去重。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPairingInput((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium shrink-0 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--md-bg)',
                    border: '1px solid var(--md-border)',
                    color: 'var(--md-accent)',
                  }}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  配对码导入
                </button>
              </div>

              {showPairingInput && (
                <div
                  className="p-3 rounded-lg space-y-2"
                  style={{
                    backgroundColor: 'var(--md-bg)',
                    border: '1px dashed var(--md-border)',
                  }}
                >
                  <div className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                    粘贴从另一台设备复制的 <code className="font-mono">zenmark-sync://...</code> 配对码：
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={pairingInput}
                      onChange={(e) => setPairingInput(e.target.value)}
                      placeholder="zenmark-sync://..."
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-xs font-mono outline-none"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                        color: 'var(--md-text)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleApplyPairingCode}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer shrink-0"
                      style={{ backgroundColor: 'var(--md-accent)' }}
                    >
                      填入
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium">服务器地址 (HTTPS)</span>
                  <input
                    type="url"
                    required
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder={DEFAULT_SELF_HOSTED_URL}
                    className="w-full px-3 py-2 rounded-lg text-xs font-mono outline-none"
                    style={{
                      backgroundColor: 'var(--md-bg)',
                      border: '1px solid var(--md-border)',
                      color: 'var(--md-text)',
                    }}
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium">同步账号</span>
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="admin"
                      className="w-full px-3 py-2 rounded-lg text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--md-bg)',
                        border: '1px solid var(--md-border)',
                        color: 'var(--md-text)',
                      }}
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium">登录密码</span>
                    <input
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="服务端配置的登录密码"
                      className="w-full px-3 py-2 rounded-lg text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--md-bg)',
                        border: '1px solid var(--md-border)',
                        color: 'var(--md-text)',
                      }}
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-medium flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5" style={{ color: 'var(--md-accent)' }} />
                    端到端加密口令（必填 · 仅存本地不上传）
                  </span>
                  <div className="relative">
                    <input
                      type={showPassphrase ? 'text' : 'password'}
                      required
                      minLength={4}
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      placeholder="多端同步请使用相同的独立加密口令"
                      className="w-full pl-3 pr-9 py-2 rounded-lg text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--md-bg)',
                        border: '1px solid var(--md-border)',
                        color: 'var(--md-text)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassphrase((v) => !v)}
                      aria-label={showPassphrase ? '隐藏口令' : '显示口令'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 cursor-pointer"
                      style={{ color: 'var(--md-muted)' }}
                    >
                      {showPassphrase ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                    首次连接会自动在 VPS 初始化密库盐值与校验器；请务必妥善备份此口令，遗忘后任何人都无法解密云端密文。
                  </p>
                </label>
              </div>

              {displayError && (
                <div className="p-2.5 rounded-lg text-xs bg-red-500/10 text-red-600 dark:text-red-400 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{displayError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={selfHosted.connecting}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg text-white cursor-pointer disabled:opacity-60"
                style={{ backgroundColor: 'var(--md-accent)' }}
              >
                {selfHosted.connecting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    正在验证并派生密钥...
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    连接并开启零明文同步
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      )}

      {/* ==================== FIREBASE CLOUD SYNC ==================== */}
      {selectedProvider === 'firebase' && (
        <div className="space-y-3">
          {firebaseRuntime.restricted && (
            <div
              className="p-3 rounded-xl text-xs leading-relaxed flex items-start gap-2.5"
              style={{
                backgroundColor: 'rgba(217, 119, 6, 0.1)',
                border: '1px solid rgba(217, 119, 6, 0.35)',
                color: 'var(--md-text)',
              }}
            >
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <div>{firebaseRuntime.reason}</div>
                <button
                  type="button"
                  onClick={() => onSelectProvider('selfhosted')}
                  className="text-xs font-medium underline cursor-pointer"
                  style={{ color: 'var(--md-accent)' }}
                >
                  立即切换到「自建 VPS (零明文)」→
                </button>
              </div>
            </div>
          )}

          <div
            className="p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            style={{
              backgroundColor: 'var(--md-surface)',
              border: '1px solid var(--md-border)',
            }}
          >
            <div className="space-y-1">
              <div className="text-sm font-medium">
                {user ? user.displayName || user.email || '已登录 Google 账号' : 'Firebase 离线未登录'}
              </div>
              <div className="text-xs leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                {user
                  ? `${user.email || ''} · 状态：${syncMessage || (syncState === 'synced' ? '已与 Firebase 实时同步' : '同步中')}`
                  : '使用 Google 账号通过 Firebase Firestore 在 Web 浏览器间实时同步文档与主题设置。'}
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
                  onClick={() => void onSignOutFirebase()}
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
                onClick={() => void onSignInFirebase()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg text-white cursor-pointer whitespace-nowrap shrink-0"
                style={{ backgroundColor: 'var(--md-accent)' }}
              >
                <LogIn className="w-4 h-4" />
                使用 Google 账号开启云同步
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
