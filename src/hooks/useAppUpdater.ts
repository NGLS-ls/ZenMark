import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  UpdateCheckResult,
  UpdateProgressPayload,
  UpdaterSettingsView,
} from '../types/updater';
import {
  checkAppUpdate,
  downloadAndApplyUpdate,
  getUpdaterSettings,
  openExternalReleaseUrl,
  saveUpdaterSettings,
  subscribeUpdateProgress,
} from '../services/updaterService';
import { formatErrorChain } from '../utils/updaterLogic';

export interface AppUpdaterController {
  settings: UpdaterSettingsView | null;
  updateInfo: UpdateCheckResult | null;
  checking: boolean;
  updating: boolean;
  progress: UpdateProgressPayload | null;
  errorMessage: string | null;
  statusNotice: string | null;
  checkNow: (options?: { silent?: boolean }) => Promise<void>;
  applyUpdate: () => Promise<void>;
  saveSettings: (
    repo: string,
    githubToken: string | null,
    clearToken: boolean
  ) => Promise<boolean>;
  openReleaseUrl: (url: string) => Promise<void>;
}

export function useAppUpdater(onNotify?: (msg: string) => void): AppUpdaterController {
  const [settings, setSettings] = useState<UpdaterSettingsView | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressPayload | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const checkSeqRef = useRef(0);

  const checkNow = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    const seq = ++checkSeqRef.current;
    setChecking(true);
    if (!silent) {
      setErrorMessage(null);
      setStatusNotice(null);
    }
    try {
      const result = await checkAppUpdate();
      if (seq !== checkSeqRef.current) return;
      setUpdateInfo(result);
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              current_version: result.current_version,
              repo: result.repo,
              has_token: result.has_token,
              platform: result.platform,
              can_self_update: result.can_self_update,
            }
          : {
              current_version: result.current_version,
              repo: result.repo,
              has_token: result.has_token,
              platform: result.platform,
              can_self_update: result.can_self_update,
            }
      );
      if (!silent) {
        setErrorMessage(null);
      }
    } catch (err) {
      if (seq !== checkSeqRef.current) return;
      if (!silent) {
        // Clear stale auth_required flag when a network error occurs to avoid contradictory banners
        setUpdateInfo((prev) => (prev ? { ...prev, auth_required: false, status: 'error' } : null));
        setErrorMessage(`检查更新失败：${formatErrorChain(err)}`);
      }
    } finally {
      if (seq === checkSeqRef.current) {
        setChecking(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getUpdaterSettings()
      .then((loaded) => {
        if (active) setSettings(loaded);
      })
      .catch(() => undefined);

    const unsub = subscribeUpdateProgress((payload) => {
      if (!active) return;
      setProgress(payload);
    });

    // Non-intrusive silent check on startup
    const timer = window.setTimeout(() => {
      if (active) {
        void checkNow({ silent: true });
      }
    }, 1500);

    return () => {
      active = false;
      window.clearTimeout(timer);
      unsub();
    };
  }, [checkNow]);

  const applyUpdate = useCallback(async () => {
    if (updating) return;
    setUpdating(true);
    setErrorMessage(null);
    setStatusNotice(null);
    setProgress(null);
    try {
      const res = await downloadAndApplyUpdate(updateInfo?.download_url, {
        apiAssetUrl: updateInfo?.api_asset_url,
        assetName: updateInfo?.asset_name,
      });
      setStatusNotice(res.message);
      onNotify?.(res.message);
      if (!res.will_restart) {
        setUpdating(false);
      }
    } catch (err) {
      setUpdating(false);
      setProgress(null);
      setErrorMessage(`更新失败：${formatErrorChain(err)}`);
    }
  }, [updating, updateInfo?.download_url, updateInfo?.api_asset_url, updateInfo?.asset_name, onNotify]);

  const saveSettings = useCallback(
    async (repo: string, githubToken: string | null, clearToken: boolean): Promise<boolean> => {
      setErrorMessage(null);
      setStatusNotice(null);
      try {
        const saved = await saveUpdaterSettings({
          repo,
          github_token: githubToken,
          clear_token: clearToken,
        });
        setSettings(saved);
        return true;
      } catch (err) {
        setErrorMessage(`保存仓库设置失败：${formatErrorChain(err)}`);
        return false;
      }
    },
    []
  );

  const openReleaseUrl = useCallback(async (url: string) => {
    try {
      await openExternalReleaseUrl(url);
    } catch (err) {
      setErrorMessage(formatErrorChain(err));
    }
  }, []);

  return {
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
  };
}
