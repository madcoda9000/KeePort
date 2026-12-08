import { translateServerMessage } from '@shared/i18n/messages/server-errors';
import { createMfaApi, isMfaChallenge, type MfaChallenge } from '@shared/two-factor-api';
import { noteRateLimit, readRetryAfter } from '@shared/rate-limit';
export interface User {
  id: string;
  username: string;
  email: string | null;
  role: 'admin' | 'user';
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  /** The interface language stored on the account, or null to follow the browser. */
  language?: 'de' | 'en' | 'fr' | null;
  /** Whether the account's e-mail address has been confirmed with a code. */
  emailVerified: boolean;
  /** Whether the account gets an e-mail on sign-ins from a new browser. */
  notifySignIn: boolean;
  /** Whether the account gets an e-mail when an app password is created for it. */
  notifyAppPassword: boolean;
  /** Whether signing in needs a second factor. */
  twoFactor: boolean;
  /** Whether the administrator requires a second factor that is not set up yet; only the setup works until then. */
  mfaSetupRequired: boolean;
  /** Whether the admin console reacts to keyboard shortcuts (on by default). */
  keyboardShortcuts: boolean;
}

/** The administrator's sharing rules. */
export interface ShareSettings {
  mode: 'off' | 'all' | 'selected';
  maxDays: number;
  maxViews: number;
  requirePassword: boolean;
  allowEmail: boolean;
  allowEmailCode: boolean;
}

/** A share as the admin console lists it: metadata only. */
export interface AdminShare {
  id: string;
  label: string;
  ownerName: string;
  vaultName: string | null;
  createdAt: string;
  expiresAt: string;
  maxViews: number;
  viewCount: number;
  status: 'active' | 'used' | 'expired' | 'revoked' | 'locked';
  hasPassword: boolean;
  recipientEmail: string | null;
  requireEmailCode: boolean;
  sentByEmail: boolean;
  lastViewedAt: string | null;
}

/** Everything the admin console shows about sharing. */
export interface AdminSharing {
  settings: ShareSettings;
  emailConfigured: boolean;
  users: { id: string; username: string; mode: 'default' | 'allowed' | 'blocked'; mayShare: boolean }[];
  vaults: { id: string; name: string; allowed: boolean }[];
  shares: AdminShare[];
}

/** The administrator's two-factor rules. */
export interface MfaSettings {
  requireForAdmins: boolean;
  requireForUsers: boolean;
  emailForAdmins: boolean;
  emailForUsers: boolean;
}

/** How KeePort sends e-mail and which admin warnings it sends. */
export interface EmailSettings {
  host: string | null;
  port: number;
  security: 'starttls' | 'ssl' | 'none';
  username: string | null;
  /** Always null from the server; on save null keeps the stored password, '' removes it, a string replaces it. */
  password: string | null;
  hasPassword: boolean;
  fromAddress: string | null;
  fromName: string | null;
  publicUrl: string | null;
  warnFailedSignIns: boolean;
  warnCertificate: boolean;
  warnStorage: boolean;
  warnDiskSpace: boolean;
  /** E-mail administrators once per new KeePort version. */
  warnUpdate: boolean;
  /** Warn when there was no successful backup for two days; missing for settings saved before 0.33. */
  warnBackup?: boolean;
  /** How many days sent and given-up e-mails stay in the e-mail log (1–365); on save undefined keeps the stored value. */
  logRetentionDays?: number;
}

/** The send state of one e-mail: queued, waiting for another try, sent, or given up after the last try. */
export type EmailLogStatus = 'waiting' | 'retrying' | 'sent' | 'failed';

/** One e-mail in the e-mail log; its content is never kept after sending. */
export interface EmailLogEntry {
  id: number;
  createdAt: string;
  /** The template name, e.g. invite or mfaCode. */
  kind: string;
  recipient: string;
  subject: string;
  status: EmailLogStatus;
  attempts: number;
  sentAt: string | null;
  failedAt: string | null;
  nextAttemptAt: string | null;
  lastError: string | null;
}

/** The e-mail settings together with whether they are complete and the state of the outgoing queue. */
export interface EmailSettingsResponse {
  settings: EmailSettings;
  configured: boolean;
  queue: {
    waiting: number;
    sentLast7Days: number;
    failedLast7Days: number;
    lastSentAt: string | null;
    lastError: string | null;
  };
}

export interface AuthResponse {
  user: User;
  csrfToken: string;
}

export interface AdminFile {
  id: string;
  name: string;
  size: number;
  revision: number;
  etag: string;
  createdAt: string;
  updatedAt: string;
  permission: string;
  deletedAt: string | null;
}

export interface FilePermission {
  userId: string;
  username: string;
  permission: 'read' | 'read-write';
  updatedAt: string;
}

export interface RateLimitSettings {
  authPerMinute: number;
  webDavPerMinute: number;
}

export interface DataStorage {
  kind: 'hostFolder' | 'dockerVolume' | 'notMounted' | 'unknown';
  dataDir: string;
  source: string | null;
  volumeName: string | null;
  needsAttention: boolean;
}

export interface LoginCounts {
  success: number;
  failure: number;
}

export interface DashboardData {
  generatedAt: string;
  server: {
    version: string;
    commit: string | null;
    runtime: string;
    operatingSystem: string;
    inDocker: boolean;
    startedAt: string;
    uptimeSeconds: number;
    addresses: string[];
    vaultPorts: number[];
    adminPorts: number[];
    adminHttps: boolean;
    adminCertificateFingerprint: string | null;
    adminCertificateNotAfter: string | null;
    trustedProxies: string;
  };
  storage: DataStorage;
  counts: {
    vaults: number;
    deletedVaults: number;
    conflictCopies: number;
    users: number;
    disabledUsers: number;
    admins: number;
    disabledAdmins: number;
    activeWebDavCredentials: number;
    webDavRequestsLast24Hours: number;
    webDavErrorsLast24Hours: number;
    webDavStaleWritesLast24Hours: number;
    lastWebDavRequestAt: string | null;
  } | null;
  logins: {
    since: string;
    adminLast24Hours: LoginCounts;
    adminLast7Days: LoginCounts;
    vaultLast24Hours: LoginCounts;
    vaultLast7Days: LoginCounts;
  } | null;
  errors: string[];
  /** The state of the backups; null when it could not be read. */
  backup?: BackupStatus | null;
}

/** One backup or check run. */
export interface BackupRun {
  id: number;
  kind: 'backup' | 'verify';
  trigger: 'schedule' | 'manual' | 'beforeRestore' | 'weekly' | string;
  startedAt: string;
  finishedAt: string | null;
  success: boolean | null;
  fileName: string | null;
  size: number | null;
  error: string | null;
  actorName: string | null;
}

/** One backup file. */
export interface BackupFileInfo {
  name: string;
  size: number;
  createdAt: string;
  keePortVersion: string;
  matchesPassphrase: boolean;
  uploaded: boolean;
  checkedAt: string | null;
  checkOk: boolean | null;
}

/** The state of the backup feature. */
export interface BackupStatus {
  passphrase: 'ok' | 'missing' | 'tooShort' | 'fileUnreadable';
  keyId: string | null;
  directory: string;
  storageKind: 'hostFolder' | 'dockerVolume' | 'notMounted' | 'unknown';
  storageSource: string | null;
  sameDiskAsData: boolean;
  writable: boolean;
  freeBytes: number | null;
  time: string;
  timeZone: string;
  retentionDays: number;
  nextRunAt: string | null;
  lastRun: BackupRun | null;
  lastSuccess: BackupRun | null;
  running: boolean;
  restarting: boolean;
}

/** Everything the backup page shows. */
export interface BackupOverview {
  status: BackupStatus;
  backups: BackupFileInfo[];
  runs: BackupRun[];
}

/** How an item of a backup relates to the current state. */
export type RestoreItemStatus = 'new' | 'changed' | 'unchanged' | 'removed' | 'kept';

/** One account in the restore preview. */
export interface RestoreUserItem {
  key: string;
  username: string;
  status: RestoreItemStatus;
  role: 'Admin' | 'User';
  email: string | null;
  mfa: boolean;
  passkeys: number;
  appPasswords: number;
  changes: string[];
}

/** One vault in the restore preview. */
export interface RestoreVaultItem {
  key: string;
  name: string;
  status: RestoreItemStatus;
  currentRevision: number | null;
  backupRevision: number | null;
  currentUpdatedAt: string | null;
  backupUpdatedAt: string | null;
  currentSize: number | null;
  backupSize: number | null;
  newerNow: boolean;
  deleted: boolean;
  versions: number;
  changes: string[];
}

/** One setting in the restore preview. */
export interface RestoreSettingItem {
  key: string;
  status: RestoreItemStatus;
  current: string | null;
  backup: string | null;
  secret: boolean;
}

/** One log in the restore preview. */
export interface RestoreLogItem {
  log: 'audit' | 'webdav' | 'email';
  currentCount: number;
  backupCount: number;
  backupFrom: string | null;
  backupTo: string | null;
  currentFrom: string | null;
  currentTo: string | null;
}

/** The "what if" of a restore. */
export interface RestorePreview {
  token: string;
  fileName: string;
  createdAt: string;
  keePortVersion: string;
  trigger: string;
  counts: { users: number; vaults: number; versions: number; appPasswords: number; auditEntries: number; webDavEntries: number; emailEntries: number };
  keptUser: string;
  users: RestoreUserItem[];
  vaults: RestoreVaultItem[];
  settings: RestoreSettingItem[];
  unchangedSettings: number;
  shares: { new: number; unchanged: number; removed: number };
  logs: RestoreLogItem[];
}

/** How a log is restored. */
export type RestoreLogMode = 'keep' | 'merge' | 'replace';

/** What a partial restore brings back. */
export interface RestoreSelection {
  users: string[];
  vaults: { key: string; mode: 'overwrite' | 'copy' }[];
  settings: boolean;
  shares: boolean;
  auditLog: RestoreLogMode;
  webDavLog: RestoreLogMode;
  emailLog: RestoreLogMode;
}

/** One revision of a vault: the current one or a kept earlier version. */
export interface VaultVersion {
  revision: number;
  size: number;
  savedAt: string;
  savedBy: string | null;
  source: string | null;
}

/** The current revision and the kept earlier versions of a vault, newest first. */
export interface VaultVersions {
  current: VaultVersion;
  versions: VaultVersion[];
}

/** How many earlier versions are kept per vault, for how many days, and the space they use. */
/** The check for new KeePort versions as the admin console shows it. */
export interface UpdateInfo {
  /** The running version. */
  current: string;
  /** The newest version when it is newer than the running one, otherwise null. */
  latest: string | null;
  /** How many releases are newer than the running one. */
  newerCount: number;
  /** Whether one of the newer releases fixes security problems. */
  security: boolean;
  /** When the newest release was published. */
  publishedAt: string | null;
  /** The release page of the newest version. */
  releaseUrl: string | null;
  /** When the release list was last read successfully. */
  checkedAt: string | null;
  /** When the last check was tried. */
  lastAttemptAt: string | null;
  /** Why the last check failed, or null when it worked. */
  lastError: string | null;
  /** Whether the check is turned on. */
  enabled: boolean;
  /** Whether KEEPORT_UPDATE_CHECK=false turned the check off on the server. */
  lockedByServer: boolean;
  /** Whether vault users see the notice too. */
  showInVault: boolean;
}

export interface VersionSettings {
  maxCount: number;
  maxDays: number;
  usedBytes: number;
}

/** The area an audit log entry belongs to. */
export type AuditCategory = 'auth' | 'account' | 'user' | 'vault' | 'webdav' | 'settings' | 'share' | 'backup';

/** One audit log entry: who did what, to which object, with which result. */
export interface AuditEntry {
  id: number;
  occurredAt: string;
  category: AuditCategory;
  action: string;
  success: boolean;
  actorId: string | null;
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  targetName: string | null;
  details: string | null;
  remoteIp: string | null;
  userAgent: string | null;
}

/** Filters for listing or exporting the audit log; empty values do not filter. */
export interface AuditFilter {
  actor?: string;
  action?: string;
  category?: string;
  from?: string;
  to?: string;
  failedOnly?: boolean;
  search?: string;
}

/** One page of the audit log with headline counts and the known action tags. */
export interface AuditPage {
  items: AuditEntry[];
  total: number;
  page: number;
  pageSize: number;
  stats: { total: number; last24Hours: number; last7Days: number; failedSignIns24Hours: number };
  actions: { action: string; category: AuditCategory }[];
}

export interface WebDavRequestLogEntry {
  id: number;
  occurredAt: string;
  method: string;
  path: string;
  status: number;
  credential: string | null;
  remoteIp: string | null;
  durationMs: number;
  contentLength: number | null;
  ifMatch: boolean;
  depth: string | null;
  destination: string | null;
  overwrite: string | null;
}

export interface WebDavCredential {
  id: string;
  userId: string;
  username: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export class ApiError extends Error {
  status: number;
  /** The server's machine-readable error code, e.g. "mfa_expired". */
  code?: string;
  /** For a rate-limited request, the seconds until a new attempt is allowed. */
  retryAfter?: number;

  /**
   * Creates an API error carrying the server's HTTP status.
   * @param message - The message extracted from the failed response.
   * @param status - The failure HTTP status code.
   * @param code - The server's error code, if available.
   */
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

let csrfToken = '';

/**
 * Stores the admin session's CSRF token for later mutations.
 * @param token - The current session's CSRF token, or an empty string to clear it.
 */
export function setCsrfToken(token: string) {
  csrfToken = token;
}

/**
 * Adds the admin CSRF token to mutating requests when one is available.
 * @param init - The fetch options, including headers, method, and body where applicable.
 */
function buildHeaders(init: RequestInit): Headers {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const method = (init.method ?? 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrfToken) {
    headers.set('X-CSRF-Token', csrfToken);
  }
  return headers;
}

/**
 * Extracts the server's error message and HTTP status from a failed response.
 * @param response - The non-success HTTP response to decode.
 */
async function parseError(response: Response): Promise<ApiError> {
  const text = await response.text();
  let message = response.statusText || 'Request failed';
  let code: string | undefined;
  let data: { message?: string; error?: string; retryAfter?: unknown } | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as { message?: string; error?: string; retryAfter?: unknown };
      message = data.message || data.error || message;
      code = data.error;
    } catch {
      message = text.slice(0, 200) || message;
    }
  }
  const error = new ApiError(translateServerMessage(message), response.status, code);
  error.retryAfter = readRetryAfter(data, response);
  return error;
}

/**
 * Sends a same-origin admin request, handles errors, and reads JSON when present.
 * @param path - The same-origin API path to request.
 * @param init - The fetch options, including headers, method, and body where applicable.
 */
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, credentials: 'include', headers: buildHeaders(init) });
  if (!response.ok) {
    const error = await parseError(response);
    noteRateLimit(path, error.status, error.code, error.retryAfter);
    throw error;
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const AUTH_PATH = '/api/admin/auth';
const MFA_SETTINGS_PATH = '/api/admin/settings/mfa';
const RATE_LIMITS_PATH = '/api/admin/settings/rate-limits';
const EMAIL_SETTINGS_PATH = '/api/admin/settings/email';

/** The two-factor calls of the admin console. */
export const mfaApi = createMfaApi(AUTH_PATH, request);

export const api = {
  /** Checks whether an administrator needs to complete first-run setup. */
  async setupStatus() {
    return request<{ requiresSetup: boolean; hasUsers: boolean }>(`${AUTH_PATH}/setup-status`);
  },
  /**
   * Creates the first admin account and stores the issued CSRF token.
   * @param payload - The setup token and new administrator's username, contact email, and password.
   */
  async setup(payload: { setupToken: string; username: string; email: string; password: string }) {
    const result = await request<AuthResponse>(`${AUTH_PATH}/setup`, { method: 'POST', body: JSON.stringify(payload) });
    setCsrfToken(result.csrfToken);
    return result;
  },
  /**
   * Signs in to the Admin API and stores the issued CSRF token; with a second factor the answer is a challenge instead.
   * @param payload - The username and password to verify for this application.
   */
  async login(payload: { username: string; password: string }): Promise<AuthResponse | MfaChallenge> {
    const result = await request<AuthResponse | MfaChallenge>(`${AUTH_PATH}/login`, { method: 'POST', body: JSON.stringify(payload) });
    if (!isMfaChallenge(result)) setCsrfToken(result.csrfToken);
    return result;
  },
  /** Ends the administrator session and clears the stored CSRF token. */
  async logout() {
    await request<void>(`${AUTH_PATH}/logout`, { method: 'POST' });
    setCsrfToken('');
  },
  /** Fetches the currently signed-in administrator. */
  async me() {
    return request<User>(`${AUTH_PATH}/me`);
  },
  /** Fetches and stores the CSRF token for an existing admin session. */
  async csrf() {
    const result = await request<{ csrfToken: string }>(`${AUTH_PATH}/csrf`);
    setCsrfToken(result.csrfToken);
    return result.csrfToken;
  },

  /**
   * Changes the signed-in admin's login password.
   * @param payload - The current login password and the requested replacement.
   */
  async changePassword(payload: { currentPassword: string; newPassword: string }) {
    await request<void>(`${AUTH_PATH}/change-password`, { method: 'POST', body: JSON.stringify(payload) });
  },
  /**
   * Saves the signed-in admin's contact email.
   * @param email - The new contact email for the signed-in account.
   */
  async updateLanguage(language: 'de' | 'en' | 'fr' | null) {
    return request<User>(`${AUTH_PATH}/language`, { method: 'PUT', body: JSON.stringify({ language }) });
  },
  /**
   * Turns the keyboard shortcuts of the signed-in admin on or off.
   * @param enabled - Whether the shortcuts are on.
   */
  async updateShortcuts(enabled: boolean) {
    return request<User>(`${AUTH_PATH}/shortcuts`, { method: 'PUT', body: JSON.stringify({ enabled }) });
  },
  /**
   * Changes the account's e-mail address.
   * @param email - The new address.
   * @param currentPassword - The account password; the server needs it for a new address.
   */
  async updateEmail(email: string, currentPassword: string) {
    return request<User>(`${AUTH_PATH}/email`, { method: 'PUT', body: JSON.stringify({ email, currentPassword }) });
  },
  /** Asks the server to send a confirmation code to the signed-in admin's e-mail address. */
  async requestEmailVerification() {
    await request<void>(`${AUTH_PATH}/email/verification`, { method: 'POST' });
  },
  /**
   * Confirms the signed-in admin's e-mail address with the code from the e-mail.
   * @param code - The 6-digit code.
   */
  async verifyEmail(code: string) {
    return request<User>(`${AUTH_PATH}/email/verify`, { method: 'POST', body: JSON.stringify({ code }) });
  },
  /**
   * Saves which security notifications the signed-in admin gets by e-mail.
   * @param payload - Notify about sign-ins from new browsers and about new app passwords.
   */
  async updateNotifications(payload: { signIn: boolean; appPassword: boolean }) {
    return request<User>(`${AUTH_PATH}/notifications`, { method: 'PUT', body: JSON.stringify(payload) });
  },

  /**
   * Loads the e-mail settings, whether they are complete, and the queue status.
   * @param signal - An optional signal for aborting the request.
   */
  async getEmailSettings(signal?: AbortSignal) {
    return request<EmailSettingsResponse>(EMAIL_SETTINGS_PATH, { signal });
  },
  /**
   * Saves the e-mail settings and returns them with the new status.
   * @param settings - The settings; password null keeps the stored one, '' removes it.
   */
  async updateEmailSettings(settings: EmailSettings) {
    return request<EmailSettingsResponse>(EMAIL_SETTINGS_PATH, { method: 'PUT', body: JSON.stringify(settings) });
  },
  /** Sends a test e-mail to the signed-in admin's own address and returns the recipient. */
  async sendTestEmail() {
    return request<{ sentTo: string }>(`${EMAIL_SETTINGS_PATH}/test`, { method: 'POST' });
  },

  /**
   * Loads the sharing rules, the users and vaults with their switches, and all shares.
   * @param signal - Aborts the request.
   */
  async getSharing(signal?: AbortSignal) {
    return request<AdminSharing>('/api/admin/sharing', { signal });
  },
  /**
   * Stores new sharing rules.
   * @param settings - The rules.
   */
  async updateShareSettings(settings: ShareSettings) {
    return request<AdminSharing>('/api/admin/sharing/settings', { method: 'PUT', body: JSON.stringify(settings) });
  },
  /**
   * Sets one user's sharing mode.
   * @param userId - The account's ID.
   * @param mode - default, allowed or blocked.
   */
  async setShareUserMode(userId: string, mode: 'default' | 'allowed' | 'blocked') {
    return request<AdminSharing>(`/api/admin/sharing/users/${encodeURIComponent(userId)}`, { method: 'PUT', body: JSON.stringify({ mode }) });
  },
  /**
   * Allows or forbids sharing from one vault.
   * @param fileId - The vault's ID.
   * @param allowed - Whether its entries may be shared.
   */
  async setShareVaultAllowed(fileId: string, allowed: boolean) {
    return request<AdminSharing>(`/api/admin/sharing/vaults/${encodeURIComponent(fileId)}`, { method: 'PUT', body: JSON.stringify({ allowed }) });
  },
  /**
   * Revokes any share.
   * @param shareId - The share's ID.
   */
  async revokeShare(shareId: string) {
    return request<AdminSharing>(`/api/admin/sharing/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' });
  },
  /**
   * Loads the two-factor rules.
   * @param signal - An optional signal for aborting the request.
   */
  async getMfaSettings(signal?: AbortSignal) {
    return request<MfaSettings>(MFA_SETTINGS_PATH, { signal });
  },
  /**
   * Saves the two-factor rules.
   * @param settings - The new rules.
   */
  async updateMfaSettings(settings: MfaSettings) {
    return request<MfaSettings>(MFA_SETTINGS_PATH, { method: 'PUT', body: JSON.stringify(settings) });
  },

  /**
   * Loads the current login and WebDAV limits.
   * @param signal - An optional signal for aborting the settings request.
   */
  async getRateLimits(signal?: AbortSignal) {
    return request<RateLimitSettings>(RATE_LIMITS_PATH, { signal });
  },
  /**
   * Saves both per-minute limits using the current admin session.
   * @param settings - The authentication and WebDAV request limits in requests per minute.
   */
  async updateRateLimits(settings: RateLimitSettings) {
    return request<RateLimitSettings>(RATE_LIMITS_PATH, { method: 'PUT', body: JSON.stringify(settings) });
  },

  /** Lists accounts visible to the administrator. */
  async listUsers() {
    return request<User[]>('/api/admin/users');
  },
  /**
   * Creates an account with the supplied login details and role.
   * @param payload - The username, contact email, initial password or invite flag, and role of the new account.
   */
  async createUser(payload: { username: string; email: string; password?: string; role: 'admin' | 'user'; invite?: boolean }) {
    return request<User>('/api/admin/users', { method: 'POST', body: JSON.stringify(payload) });
  },
  /**
   * Sends a user a new invitation link by e-mail.
   * @param id - The ID of the account to invite.
   */
  async inviteUser(id: string) {
    await request<void>(`/api/admin/users/${encodeURIComponent(id)}/invite`, { method: 'POST' });
  },
  /**
   * Applies the supplied account edits, leaving omitted fields unchanged.
   * @param id - The ID of the account to update.
   * @param payload - The desired role, disabled flag, or password changes; omitted fields are unchanged.
   */
  async updateUser(id: string, payload: { role?: 'admin' | 'user'; disabled?: boolean; password?: string }) {
    return request<User>(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },
  /**
   * Turns off every second factor of an account and signs it out everywhere.
   * @param id - The ID of the account.
   */
  async resetUserMfa(id: string) {
    await request<void>(`/api/admin/users/${encodeURIComponent(id)}/reset-mfa`, { method: 'POST' });
  },
  /**
   * Deletes the account identified by its ID.
   * @param id - The ID of the account to delete.
   */
  async deleteUser(id: string) {
    await request<void>(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  /**
   * Lists vault metadata, optionally including deleted files.
   * @param includeDeleted - Whether to include soft-deleted vaults in the list.
   */
  async listFiles(includeDeleted = false) {
    return request<AdminFile[]>(`/api/admin/files?includeDeleted=${includeDeleted ? 'true' : 'false'}`);
  },
  /**
   * Uploads an encrypted vault with an optional display name as multipart data.
   * @param file - The encrypted KDBX file selected for upload.
   * @param name - A replacement filename, if the uploaded name should not be used.
   */
  async uploadFile(file: File, name?: string) {
    const form = new FormData();
    form.append('file', file);
    const query = name ? `?name=${encodeURIComponent(name)}` : '';
    return request<AdminFile>(`/api/admin/files${query}`, { method: 'POST', body: form });
  },
  /**
   * Downloads the encrypted vault file as a Blob.
   * @param id - The ID of the vault file to update or retrieve.
   */
  /**
   * Lists the current revision and the kept earlier versions of a vault.
   * @param id - The vault's ID.
   */
  async listVersions(id: string) {
    return request<VaultVersions>(`/api/admin/files/${encodeURIComponent(id)}/versions`);
  },
  /**
   * Downloads one kept earlier version.
   * @param id - The vault's ID.
   * @param revision - The revision number.
   */
  async downloadVersion(id: string, revision: number): Promise<Blob> {
    const response = await fetch(`/api/admin/files/${encodeURIComponent(id)}/versions/${revision}/content`, { credentials: 'include' });
    if (!response.ok) throw await parseError(response);
    return response.blob();
  },
  /**
   * Restores an earlier version as a new revision and returns the vault afterwards.
   * @param id - The vault's ID.
   * @param revision - The revision to restore.
   */
  async restoreVersion(id: string, revision: number) {
    return request<AdminFile>(`/api/admin/files/${encodeURIComponent(id)}/versions/${revision}/restore`, { method: 'POST' });
  },
  /**
   * Reads the state and settings of the check for new KeePort versions.
   * @param signal - Cancels the request.
   */
  async getUpdate(signal?: AbortSignal) {
    return request<UpdateInfo>('/api/admin/update', { signal });
  },
  /**
   * Turns the update check and the notice in the web vault on or off.
   * @param settings - The new switches.
   */
  async updateUpdateSettings(settings: { enabled: boolean; showInVault: boolean }) {
    return request<UpdateInfo>('/api/admin/update/settings', { method: 'PUT', body: JSON.stringify(settings) });
  },
  /** Looks for a new version right away; the server allows this once a minute. */
  async checkForUpdates() {
    return request<UpdateInfo>('/api/admin/update/check', { method: 'POST' });
  },
  /** Reads how many versions are kept and how much space they use. */
  async getVersionSettings(signal?: AbortSignal) {
    return request<VersionSettings>('/api/admin/settings/versions', { signal });
  },
  /**
   * Changes how many versions are kept.
   * @param settings - The new limits.
   */
  async updateVersionSettings(settings: { maxCount: number; maxDays: number }) {
    return request<VersionSettings>('/api/admin/settings/versions', { method: 'PUT', body: JSON.stringify(settings) });
  },
  async downloadFile(id: string): Promise<Blob> {
    const response = await fetch(`/api/admin/files/${encodeURIComponent(id)}/content`, { credentials: 'include' });
    if (!response.ok) throw await parseError(response);
    return response.blob();
  },
  /**
   * Changes a vault's display name and returns its updated metadata.
   * @param id - The ID of the vault file to update or retrieve.
   * @param name - The display filename for the vault, including its .kdbx extension when supplied.
   */
  async renameFile(id: string, name: string) {
    return request<AdminFile>(`/api/admin/files/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) });
  },
  /**
   * Soft-deletes the specified vault.
   * @param id - The ID of the vault file to update or retrieve.
   */
  async deleteFile(id: string) {
    await request<void>(`/api/admin/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  /**
   * Restores a deleted vault and returns its current metadata.
   * @param id - The ID of the vault file to update or retrieve.
   */
  async restoreFile(id: string) {
    return request<AdminFile>(`/api/admin/files/${encodeURIComponent(id)}/restore`, { method: 'POST' });
  },
  /**
   * Fetches the access list for the specified vault.
   * @param fileId - The ID of the vault file.
   */
  async getPermissions(fileId: string) {
    return request<FilePermission[]>(`/api/admin/files/${encodeURIComponent(fileId)}/permissions`);
  },
  /**
   * Replaces the vault's access grants, omitting entries set to no access.
   * @param fileId - The ID of the vault file.
   * @param permissions - The full replacement access list; entries set to no access are omitted.
   */
  async setPermissions(fileId: string, permissions: { userId: string; permission: 'read' | 'read-write' | 'none' }[]) {
    const filtered = permissions.filter(/**
     * Excludes draft entries without a grant from the replacement ACL.
     * @param permission - One proposed user grant from the access-list draft.
     */ (permission) => permission.permission !== 'none');
    return request<FilePermission[]>(`/api/admin/files/${encodeURIComponent(fileId)}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ permissions: filtered.map(/**
       * Converts each remaining grant to the permissions request shape.
       * @param permission - One proposed user grant from the access-list draft.
       */ (permission) => ({ userId: permission.userId, permission: permission.permission === 'read' ? 'read' : 'read-write' })) })
    });
  },

  /** Lists WebDAV credential metadata. */
  async listWebDavCredentials() {
    return request<WebDavCredential[]>('/api/admin/webdav-credentials');
  },
  /**
   * Creates a WebDAV credential for the requested owner.
   * @param payload - The owning user ID, human-readable label, and password for the credential.
   */
  async createWebDavCredential(payload: { userId: string; label: string; password: string }) {
    return request<WebDavCredential>('/api/admin/webdav-credentials', { method: 'POST', body: JSON.stringify(payload) });
  },
  /**
   * Revokes the specified WebDAV credential.
   * @param id - The ID of the credential to revoke.
   */
  async revokeWebDavCredential(id: string) {
    await request<void>(`/api/admin/webdav-credentials/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  /**
   * Loads the admin dashboard: server status, data storage, totals and sign-in counts.
   * @param signal - An optional signal that aborts the request when the caller no longer needs it.
   */
  async getDashboard(signal?: AbortSignal) {
    return request<DashboardData>('/api/admin/dashboard', { signal });
  },

  /**
   * Reports where KeePort keeps its data: host folder, Docker volume or not mounted.
   * @param signal - An optional signal that aborts the request when the caller no longer needs it.
   */
  async getDataStorage(signal?: AbortSignal) {
    return request<DataStorage>('/api/admin/settings/storage', { signal });
  },

  /**
   * Lists the retained WebDAV request log, newest first.
   * @param signal - An optional signal that aborts the request when the caller no longer needs it.
   */
  async listWebDavLogs(signal?: AbortSignal) {
    return request<WebDavRequestLogEntry[]>('/api/admin/logs/webdav', { signal });
  },

  /**
   * Lists the e-mail log, newest first.
   * @param signal - An optional signal that aborts the request when the caller no longer needs it.
   */
  async listEmailLogs(signal?: AbortSignal) {
    return request<EmailLogEntry[]>('/api/admin/logs/email', { signal });
  },

  async listAudit(filter: AuditFilter, page: number, pageSize: number, signal?: AbortSignal) {
    return request<AuditPage>(`/api/admin/logs/audit?${auditQuery(filter, { page: String(page), pageSize: String(pageSize) })}`, { signal });
  },
  async downloadAuditCsv(filter: AuditFilter): Promise<Blob> {
    const response = await fetch(`/api/admin/logs/audit.csv?${auditQuery(filter)}`, { credentials: 'include' });
    if (!response.ok) throw await parseError(response);
    return response.blob();
  },
  async getAuditSettings(signal?: AbortSignal) {
    return request<{ retentionDays: number }>('/api/admin/settings/audit', { signal });
  },
  /** Reads the backups, the latest runs and the state of the backup feature. */
  async getBackups(signal?: AbortSignal) {
    return request<BackupOverview>('/api/admin/backups', { signal });
  },
  /**
   * Changes the time of the daily backup and how long backups are kept.
   * @param settings - The time (HH:mm) and the days.
   */
  async updateBackupSettings(settings: { time: string; retentionDays: number }) {
    return request<BackupOverview>('/api/admin/backups/settings', { method: 'PUT', body: JSON.stringify(settings) });
  },
  /** Starts a backup in the background. */
  async runBackup() {
    return request<void>('/api/admin/backups/run', { method: 'POST' });
  },
  /**
   * Starts a complete check of a backup in the background.
   * @param name - The backup's name.
   */
  async verifyBackup(name: string) {
    return request<void>('/api/admin/backups/verify', { method: 'POST', body: JSON.stringify({ name }) });
  },
  /**
   * Deletes a backup file.
   * @param name - The backup's name.
   */
  async deleteBackup(name: string) {
    return request<void>(`/api/admin/backups?name=${encodeURIComponent(name)}`, { method: 'DELETE' });
  },
  /**
   * The address to download a backup file from; the browser downloads it directly, so large files are not held in memory.
   * @param name - The backup's name.
   */
  backupDownloadUrl(name: string) {
    return `/api/admin/backups/download?name=${encodeURIComponent(name)}`;
  },
  /**
   * Uploads a backup file and returns its name in the list.
   * @param file - The .kpbak file.
   */
  async uploadBackup(file: File) {
    return request<{ name: string }>(`/api/admin/backups/upload?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      body: file,
      headers: { 'Content-Type': 'application/octet-stream' }
    });
  },
  /**
   * Decrypts and unpacks a backup and returns what a restore would change.
   * @param name - The backup's name.
   * @param passphrase - Its passphrase, when it is not the configured one.
   */
  async prepareRestore(name: string, passphrase?: string) {
    return request<RestorePreview>('/api/admin/restore/prepare', { method: 'POST', body: JSON.stringify({ name, passphrase: passphrase || null }) });
  },
  /**
   * Discards a prepared restore.
   * @param token - The prepared restore.
   */
  async discardRestore(token: string) {
    return request<void>(`/api/admin/restore/${encodeURIComponent(token)}`, { method: 'DELETE' });
  },
  /**
   * Starts a prepared restore; KeePort restarts to apply it.
   * @param token - The prepared restore.
   * @param body - Complete or partial, the selection and the account password.
   */
  async startRestore(token: string, body: { mode: 'full' | 'selection'; selection: RestoreSelection | null; password: string }) {
    return request<{ restarting: boolean }>(`/api/admin/restore/${encodeURIComponent(token)}/start`, { method: 'POST', body: JSON.stringify(body) });
  },
  async updateAuditSettings(retentionDays: number) {
    return request<{ retentionDays: number }>('/api/admin/settings/audit', { method: 'PUT', body: JSON.stringify({ retentionDays }) });
  }
};

/**
 * Builds the query string of the audit log endpoints, leaving out empty filters.
 * @param filter - The filters to send.
 * @param extra - Further parameters such as the page.
 */
function auditQuery(filter: AuditFilter, extra: Record<string, string> = {}) {
  const query = new URLSearchParams(extra);
  for (const [key, value] of Object.entries(filter)) {
    if (value === undefined || value === '' || value === false) continue;
    query.set(key, String(value));
  }
  return query.toString();
}
