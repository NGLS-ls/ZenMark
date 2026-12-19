export type UpdaterPlatform = 'windows' | 'darwin' | 'linux' | 'android' | 'web';

export type UpdaterProvider = 'relayhub' | 'github';

export interface UpdaterSettingsView {
  current_version: string;
  provider?: UpdaterProvider;
  relayhub_base_url?: string;
  relayhub_app_slug?: string;
  relayhub_channel?: string;
  repo: string;
  has_token: boolean;
  platform: UpdaterPlatform;
  can_self_update: boolean;
}

export interface SaveUpdaterSettingsPayload {
  provider?: UpdaterProvider;
  relayhub_base_url?: string;
  relayhub_app_slug?: string;
  relayhub_channel?: string;
  repo: string;
  github_token: string | null;
  clear_token: boolean;
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string | null;
  tag_name: string | null;
  has_update: boolean;
  auth_required: boolean;
  provider?: UpdaterProvider;
  status?: 'up_to_date' | 'update_available' | 'no_release' | 'auth_required' | 'rate_limited' | 'error';
  has_token: boolean;
  repo: string;
  platform: UpdaterPlatform;
  can_self_update: boolean;
  release_title: string | null;
  release_notes: string | null;
  release_url: string | null;
  published_at: string | null;
  asset_name: string | null;
  asset_size: number | null;
  download_url: string | null;
  api_asset_url?: string | null;
  checksum_url: string | null;
  checksum_api_url?: string | null;
  expected_sha256?: string | null;
  detail: string;
}

export interface UpdateProgressPayload {
  stage: 'checking' | 'downloading' | 'verifying' | 'applying' | 'done';
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
  message: string;
}

export interface ApplyUpdateResult {
  will_restart: boolean;
  staged_path?: string;
  message: string;
}

export interface MojianUpdaterBridge {
  getSettings: () => Promise<UpdaterSettingsView>;
  saveSettings: (payload: SaveUpdaterSettingsPayload) => Promise<UpdaterSettingsView>;
  checkUpdate: () => Promise<UpdateCheckResult>;
  downloadAndApply: () => Promise<ApplyUpdateResult>;
  openExternalUrl: (url: string) => Promise<boolean>;
  onProgress: (callback: (payload: UpdateProgressPayload) => void) => () => void;
}

export interface OpenedLocalMarkdownFile {
  filePath: string;
  name: string;
  content: string;
}

export interface MojianSyncCredentialsBridge {
  getCredentials: () => Promise<Record<string, unknown> | null>;
  saveCredentials: (creds: Record<string, unknown>) => Promise<{ ok: boolean; encrypted: boolean }>;
  clearCredentials: () => Promise<{ ok: boolean }>;
}

export interface MojianDesktopBridge {
  isElectron: boolean;
  openMarkdownFile: () => Promise<OpenedLocalMarkdownFile | null>;
  saveMarkdownFile: (
    defaultName: string,
    content: string,
    filePath?: string
  ) => Promise<{ saved: boolean; filePath: string | null } | boolean>;
  showItemInFolder?: (filePath: string) => Promise<boolean>;
  openDocumentLink?: (url: string) => Promise<boolean>;
  consumePendingFiles?: () => Promise<OpenedLocalMarkdownFile[]>;
  onFileOpened?: (callback: (payload: OpenedLocalMarkdownFile) => void) => () => void;
  updater?: MojianUpdaterBridge;
  sync?: MojianSyncCredentialsBridge;
}

declare global {
  interface Window {
    mojianDesktop?: MojianDesktopBridge;
  }
}
