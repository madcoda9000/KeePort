import { translateServerMessage } from '@shared/i18n/messages/server-errors';
import { createMfaApi, isMfaChallenge, type MfaChallenge } from '@shared/two-factor-api';
import type { AvailableUpdate } from '@shared/update-notice';
import { noteRateLimit, readRetryAfter } from '@shared/rate-limit';
/** One sign-in attempt on the user's own account. */
export interface SignIn {
  occurredAt: string;
  success: boolean;
  channel: string | null;
  remoteIp: string | null;
  userAgent: string | null;
}

export interface User {
  id: string;
  username: string;
  email: string | null;
  role: 'admin' | 'user';
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  autoLockMinutes: number | null;
  /** Whether the web vault loads website icons directly from the sites (opt-in). */
  showFavicons: boolean;
  /** Seconds until copied values are cleared from the clipboard; null for the default, 0 for off. */
  clipboardClearSeconds: number | null;
  /** Whether the web vault checks passwords against "Have I Been Pwned" (opt-in). */
  checkBreaches: boolean;
  /** Days before expiry that entries count as expiring soon; null for the default (30), 0 for off. */
  expiryWarningDays: number | null;
  /** Whether the web vault reacts to keyboard shortcuts (on by default). */
  keyboardShortcuts: boolean;
  /** The interface language stored on the account, or null to follow the browser. */
  language: 'de' | 'en' | 'fr' | null;
  /** Whether the account's e-mail address has been confirmed with a code or a link. */
  emailVerified: boolean;
  /** Whether the account gets an e-mail on sign-ins from a new browser or device. */
  notifySignIn: boolean;
  /** Whether the account gets an e-mail when an app password is created for it. */
  notifyAppPassword: boolean;
  /** Whether signing in needs a second factor. */
  twoFactor: boolean;
  /** Whether the administrator requires a second factor that is not set up yet; only the setup works until then. */
  mfaSetupRequired: boolean;
}

/** What an invitation or password reset link is for, and for which account. */
export interface PasswordLinkInfo {
  purpose: 'invite' | 'reset';
  username: string;
  /** Whether a reset also needs a code from the authenticator app or a recovery code. */
  mfaRequired: boolean;
}

export interface VaultFile {
  id: string;
  name: string;
  size: number;
  revision: number;
  etag: string;
  createdAt: string;
  updatedAt: string;
  permission: 'read' | 'read-write';
}

export interface AuthResponse {
  user: User;
  csrfToken: string;
}

export class ApiError extends Error {
  status: number;
  currentETag?: string;
  /** The server's machine-readable error code, e.g. "mfa_expired". */
  code?: string;
  /** For a rate-limited request, the seconds until a new attempt is allowed. */
  retryAfter?: number;

  /**
   * Creates an API error carrying the HTTP status and optional current ETag.
   * @param message - The message extracted from the failed response.
   * @param status - The failure HTTP status code.
   * @param currentETag - The current entity tag returned by the server, if available.
   * @param code - The server's error code, if available.
   */
  constructor(message: string, status: number, currentETag?: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.currentETag = currentETag;
    this.code = code;
  }
}

let csrfToken = '';

/**
 * Stores the vault session's CSRF token for later mutations.
 * @param token - The current session's CSRF token, or an empty string to clear it.
 */
export function setCsrfToken(token: string) {
  csrfToken = token;
}

/** Returns the CSRF token currently held in memory. */
export function getCsrfToken() {
  return csrfToken;
}

/**
 * Adds the vault CSRF token to mutating requests when one is available.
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
 * Extracts the response error and any current ETag supplied for a conflict.
 * @param response - The non-success HTTP response to decode.
 */
async function parseError(response: Response): Promise<ApiError> {
  const text = await response.text();
  let message = response.statusText || 'Request failed';
  let currentETag: string | undefined;
  let code: string | undefined;
  let data: { message?: string; error?: string; currentETag?: string; retryAfter?: unknown } | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as { message?: string; error?: string; currentETag?: string; retryAfter?: unknown };
      message = data.message || data.error || message;
      currentETag = data.currentETag;
      code = data.error;
    } catch {
      message = text.slice(0, 200) || message;
    }
  }
  const error = new ApiError(translateServerMessage(message), response.status, currentETag, code);
  error.retryAfter = readRetryAfter(data, response);
  return error;
}

/**
 * Sends a same-origin vault request and decodes its response or error.
 * @param path - The same-origin API path to request.
 * @param init - The fetch options, including headers, method, and body where applicable.
 */
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'include',
    headers: buildHeaders(init)
  });
  if (!response.ok) {
    const error = await parseError(response);
    noteRateLimit(path, error.status, error.code, error.retryAfter);
    throw error;
  }
  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** The two-factor calls of the web vault. */
export const mfaApi = createMfaApi('/api/auth', request);

export const api = {
  /**
   * Signs in to the Vault API and stores the issued CSRF token; with a second factor the answer is a challenge instead.
   * @param payload - The username and password to verify for this application.
   */
  async login(payload: { username: string; password: string }): Promise<AuthResponse | MfaChallenge> {
    const result = await request<AuthResponse | MfaChallenge>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    if (!isMfaChallenge(result)) setCsrfToken(result.csrfToken);
    return result;
  },
  /** Ends the vault session and clears the stored CSRF token. */
  async logout() {
    await request<void>('/api/auth/logout', { method: 'POST' });
    setCsrfToken('');
  },
  /** Fetches the currently signed-in vault user. */
  async me() {
    return request<User>('/api/auth/me');
  },
  /** Fetches and stores the CSRF token for an existing vault session. */
  async csrf() {
    const result = await request<{ csrfToken: string }>('/api/auth/csrf');
    setCsrfToken(result.csrfToken);
    return result.csrfToken;
  },
  /**
   * Submits a login password change using the current password.
   * @param payload - The current login password and the requested replacement.
   */
  /**
   * Lists the latest sign-in attempts on the signed-in account, newest first.
   * @param signal - Aborts the request when the list is no longer shown.
   */
  async listSignIns(signal?: AbortSignal) {
    return request<SignIn[]>('/api/auth/sign-ins', { signal });
  },
  async changePassword(payload: { currentPassword: string; newPassword: string }) {
    await request<void>('/api/auth/change-password', { method: 'POST', body: JSON.stringify(payload) });
  },
  /**
   * Saves the signed-in account's email and returns the updated user.
   * @param email - The new contact email for the signed-in account.
   */
  /**
   * Stores the interface language on the account; null follows the browser.
   * @param language - de, en or fr, or null.
   */
  async updateLanguage(language: 'de' | 'en' | 'fr' | null) {
    return request<User>('/api/auth/language', { method: 'PUT', body: JSON.stringify({ language }) });
  },
  /**
   * Turns the keyboard shortcuts of the account on or off.
   * @param enabled - Whether the shortcuts are on.
   */
  async updateShortcuts(enabled: boolean) {
    return request<User>('/api/auth/shortcuts', { method: 'PUT', body: JSON.stringify({ enabled }) });
  },
  /**
   * Changes the account's e-mail address.
   * @param email - The new address.
   * @param currentPassword - The account password; the server needs it for a new address.
   */
  async updateEmail(email: string, currentPassword: string) {
    return request<User>('/api/auth/email', { method: 'PUT', body: JSON.stringify({ email, currentPassword }) });
  },
  /**
   * Sends a 6-digit code to the signed-in account's e-mail address, to confirm it.
   */
  async requestEmailCode() {
    await request<void>('/api/auth/email/verification', { method: 'POST' });
  },
  /**
   * Confirms the signed-in account's e-mail address with the code from the e-mail and returns the updated user.
   * @param code - The 6-digit code.
   */
  async verifyEmail(code: string) {
    return request<User>('/api/auth/email/verify', { method: 'POST', body: JSON.stringify({ code }) });
  },
  /**
   * Chooses which security notifications the signed-in account gets by e-mail and returns the updated user.
   * @param payload - Whether to notify about sign-ins from new browsers and about new app passwords.
   */
  async updateNotifications(payload: { signIn: boolean; appPassword: boolean }) {
    return request<User>('/api/auth/notifications', { method: 'PUT', body: JSON.stringify(payload) });
  },
  /**
   * Asks for a password reset link; the server answers the same whether or not an account matches.
   * @param identifier - The username or e-mail address the user entered.
   */
  async requestPasswordReset(identifier: string) {
    await request<void>('/api/auth/password-reset', { method: 'POST', body: JSON.stringify({ identifier }) });
  },
  /**
   * Looks up what an invitation or reset link is for; fails with status 404 when it is invalid, expired or used.
   * @param token - The token from the link's URL fragment.
   * @param signal - Aborts the request when the page is no longer shown.
   */
  async checkPasswordLink(token: string, signal?: AbortSignal) {
    return request<PasswordLinkInfo>('/api/auth/token', { method: 'POST', body: JSON.stringify({ token }), signal });
  },
  /**
   * Sets the account password with an invitation or reset link.
   * @param token - The token from the link's URL fragment.
   * @param password - The new account password.
   * @param second - For a reset of an account with an authenticator app: the method and the code.
   */
  async setPasswordWithLink(token: string, password: string, second?: { method: 'totp' | 'recovery'; code: string }) {
    await request<void>('/api/auth/set-password', { method: 'POST', body: JSON.stringify({ token, password, ...second }) });
  },
  /**
   * Saves the vault preferences and returns the updated profile; fields left out stay unchanged.
   * @param payload - The auto-lock delay in minutes, the website icon opt-in and the clipboard clearing delay.
   */
  async updateSettings(payload: { autoLockMinutes?: number; showFavicons?: boolean; clipboardClearSeconds?: number; checkBreaches?: boolean; expiryWarningDays?: number }) {
    return request<User>('/api/auth/settings', { method: 'PUT', body: JSON.stringify(payload) });
  },
  /**
   * Asks whether a newer KeePort version is out; null when there is none or the administrator turned the notice off.
   * @param signal - Cancels the request.
   */
  async getUpdate(signal?: AbortSignal): Promise<AvailableUpdate | null> {
    return (await request<AvailableUpdate | undefined>('/api/vault/update', { signal })) ?? null;
  },
  /**
   * Asks the server to download a website's icon, for storing it in a vault entry. Only the host name is sent.
   * @param host - The host name of the entry's website.
   */
  async getFavicon(host: string): Promise<Blob> {
    const response = await fetch(`/api/vault/favicon?host=${encodeURIComponent(host)}`, { credentials: 'include' });
    if (!response.ok) {
      throw await parseError(response);
    }
    return response.blob();
  },
  /** Lists vault files the signed-in account can access. */
  async listVaultFiles() {
    return request<VaultFile[]>('/api/vault/files');
  },
  /**
   * Downloads encrypted vault bytes along with the ETag and modification time.
   * @param fileId - The ID of the vault file.
   */
  async getFileBytes(fileId: string): Promise<{ bytes: ArrayBuffer; etag: string; lastModified: string | null }> {
    const response = await fetch(`/api/vault/files/${encodeURIComponent(fileId)}/content`, { credentials: 'include' });
    if (!response.ok) {
      throw await parseError(response);
    }
    const bytes = await response.arrayBuffer();
    return {
      bytes,
      etag: response.headers.get('ETag') ?? '',
      lastModified: response.headers.get('Last-Modified')
    };
  },
  /**
   * Uploads encrypted bytes with an If-Match precondition and returns the saved metadata.
   * @param fileId - The ID of the vault file.
   * @param bytes - The encrypted KDBX bytes.
   * @param expectedETag - The ETag of the file revision this update is based on.
   */
  async putFileBytes(fileId: string, bytes: Uint8Array, expectedETag: string): Promise<VaultFile> {
    return request<VaultFile>(`/api/vault/files/${encodeURIComponent(fileId)}/content`, {
      method: 'PUT',
      headers: { 'X-Expected-ETag': expectedETag },
      body: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    });
  }
};

/** What the signed-in user may do when sharing. */
export interface SharePolicy {
  enabled: boolean;
  maxDays: number;
  maxViews: number;
  requirePassword: boolean;
  /** Whether KeePort can e-mail the link to the recipient. */
  allowEmail: boolean;
  /** Whether the recipient can be asked to confirm the address with a code. */
  allowEmailCode: boolean;
  /** The user's vaults that may not be shared from. */
  blockedVaultIds: string[];
}

/** A share in the user's list: metadata only. */
export interface ShareInfo {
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

/** A new share as sent to the server: encrypted data and settings, never the key. */
export interface NewShareRequest {
  vaultFileId: string;
  entryUuid: string;
  label: string;
  ciphertext: string;
  iv: string;
  kdfSalt: string;
  kdfParams: string | null;
  proof: string;
  /** The proof derived from the link key alone. */
  linkProof: string;
  maxViews: number;
  expiresInHours: number;
  recipientEmail: string | null;
  requireEmailCode: boolean;
}

/** Calls of the sharing feature: the sender's routes and the recipient page's public routes. */
export const shareApi = {
  /** Reads what the signed-in user may do when sharing. */
  policy() {
    return request<SharePolicy>('/api/shares/policy');
  },
  /** Lists the signed-in user's shares. */
  list() {
    return request<ShareInfo[]>('/api/shares');
  },
  /**
   * Stores a new share.
   * @param share - The encrypted secret and its settings.
   */
  create(share: NewShareRequest) {
    return request<ShareInfo>('/api/shares', { method: 'POST', body: JSON.stringify(share) });
  },
  /**
   * Lets KeePort e-mail the link to the recipient; KeePort builds it from its web vault address, the ID and the key.
   * @param id - The share's ID.
   * @param key - The link key.
   */
  send(id: string, key: string) {
    return request<ShareInfo>(`/api/shares/${encodeURIComponent(id)}/send`, { method: 'POST', body: JSON.stringify({ key }) });
  },
  /**
   * Revokes a share.
   * @param id - The share's ID.
   */
  revoke(id: string) {
    return request<void>(`/api/shares/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  /**
   * Reads what the recipient page shows before revealing.
   * @param id - The share's ID.
   * @param link - The link proof derived from the key in the link.
   */
  meta(id: string, link: string) {
    return request<ShareMeta>(`/api/share/${encodeURIComponent(id)}`, { headers: { 'X-KeePort-Share-Link': link } });
  },
  /**
   * Asks KeePort to e-mail a code to the recipient.
   * @param id - The share's ID.
   * @param link - The link proof derived from the key in the link.
   */
  requestCode(id: string, link: string) {
    return request<void>(`/api/share/${encodeURIComponent(id)}/code`, { method: 'POST', headers: { 'X-KeePort-Share-Link': link } });
  },
  /**
   * Gets the ciphertext with the access proof and the optional code; counts one view.
   * @param id - The share's ID.
   * @param proof - The proof derived from the key and the password.
   * @param code - The code from the e-mail, if needed.
   * @param link - The link proof derived from the key in the link.
   */
  reveal(id: string, proof: string, code: string | null, link: string) {
    return request<{ ciphertext: string; iv: string; viewsLeft: number }>(`/api/share/${encodeURIComponent(id)}/reveal`, {
      method: 'POST',
      headers: { 'X-KeePort-Share-Link': link },
      body: JSON.stringify({ proof, code })
    });
  }
};

/** What the recipient page shows before revealing a secret. */
export interface ShareMeta {
  senderName: string;
  expiresAt: string;
  viewsLeft: number;
  hasPassword: boolean;
  kdfSalt: string;
  kdfParams: string | null;
  requiresEmailCode: boolean;
  emailHint: string | null;
}
