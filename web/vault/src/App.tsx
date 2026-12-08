import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Kdbx } from 'kdbxweb';
import { api, ApiError, mfaApi, setCsrfToken } from './lib/api';
import type { AuthResponse, User, VaultFile } from './lib/api';
import { isMfaChallenge, type MfaChallenge } from '@shared/two-factor-api';
import { MfaChallengeForm, MfaSetupRequired, PasskeySignIn, TwoFactorSettings } from '@shared/two-factor';
import { SettingsDialogContent } from '@shared/settings-dialog';
import settingsDialogText from '@shared/i18n/messages/settings-dialog';
import {
  clearVaultCredentials,
  entryMatches,
  listEntries,
  loadVault,
  reopenVault,
  saveEntryUpdate
} from './lib/kdbx';
import type { EntryEdits, EntryView } from './lib/kdbx';
import {
  VaultChangeError,
  applyVaultChange,
  createFolder,
  deleteFolder,
  findFolder,
  folderNameError,
  listFolders,
  moveEntries,
  renameFolder
} from './lib/groups';
import type { FolderNode } from './lib/groups';
import { listTemplates, templateStartFields, type TemplateInfo } from './lib/fields';
import type { AttachmentDraft } from './lib/attachments';
import { parseOtpSecret, totpCode, totpUri } from '@shared/kdbx/totp';
import { getTheme, toggleTheme } from './theme';
import { cn } from '@/lib/utils';
import { DEFAULT_EXPIRY_WARNING_DAYS, expiryInMonths, isExpiringSoon } from '@/lib/expiry';
import { ACCENTS, accentFor, type Accent } from '@shared/accent';
import {
  ArrowDownUpIcon,
  ChevronDownIcon,
  ClockIcon,
  HardDriveIcon,
  InfoIcon,
  KeyboardIcon,
  Share2Icon,
  SettingsIcon,
  CircleCheckIcon,
  Columns3Icon,
  ImageDownIcon,
  CircleXIcon,
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  DatabaseIcon,
  DownloadIcon,
  FileUpIcon,
  FolderInputIcon,
  KeyRoundIcon,
  BellIcon,
  HistoryIcon,
  LockKeyholeIcon,
  LockKeyholeOpenIcon,
  LogOutIcon,
  MoonIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SunIcon,
  TriangleAlertIcon,
  TagIcon,
  Trash2Icon,
  UserRoundIcon,
  XIcon
} from 'lucide-react';
import { AuthLayout } from '@/components/auth-layout';
import { EntryAttachments } from '@/components/entry-attachments';
import { CopyButton } from '@/components/copy-button';
import { EntryFields } from '@/components/entry-fields';
import { EntryHistory } from '@/components/entry-history';
import { EntryIcon } from '@/components/entry-icon';
import { TagInput } from '@/components/tag-input';
import { TagsDialog } from '@/components/tags-dialog';
import { ImportDialog } from '@/components/import-dialog';
import { ExportDialog } from '@/components/export-dialog';
import { importItems, type ImportOutcome, type ImportTarget } from './lib/import/apply';
import type { ImportItem } from './lib/import/formats';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { deleteVersion, requireEntry, restoreVersion } from './lib/history';
import { hasTag, listTags, setEntryTags } from './lib/tags';
import { buildReport, type SecurityIssue } from './lib/security-report';
import { checkPasswords } from './lib/breach';
import { OPTIONAL_COLUMNS, readHiddenColumns, writeHiddenColumns, type OptionalColumn } from './lib/column-prefs';
import { iconToPng } from './lib/icon-image';
import { faviconUrl, storeEntryIcon } from './lib/icons';
import type { BreachCheckState } from '@/components/security-report';
import { SecurityReportTiles } from '@/components/security-report';
import { PasswordGenerator } from '@/components/password-generator';
import { RecentSignIns } from '@/components/recent-sign-ins';
import { ForgotPassword } from '@/components/forgot-password';
import { PasswordLink } from '@/components/password-link';
import { clearLinkToken, readLinkToken } from './lib/password-link';
import { EmailConfirmation, EmailNotifications } from '@shared/email-account';
import emailAccountMessages from '@shared/i18n/messages/email-account';
import { applyAccountLanguage, LanguageSetting } from '@shared/i18n/language-select';
import { applyPreference, formatDateTime, formatNumber, formatRelative as describeRelative, translate, type LanguagePreference } from '@shared/i18n/core';
import languageMessages from '@shared/i18n/messages/language';
import { useT } from '@shared/i18n/react';
import entriesText from '@/i18n/app-entries';
import entryDialogText from '@/i18n/app-entry-dialog';
import messagesText from '@/i18n/app-messages';
import profileText from '@/i18n/app-profile';
import sidebarText from '@/i18n/app-sidebar';
import unlockText from '@/i18n/app-unlock';
import { openableUrl } from './lib/icons';
import { deleteEntries, emptyRecycleBin } from './lib/entry-actions';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  DeleteFolderDialog,
  FolderNameDialog,
  FolderTree,
  type FolderActions,
  type FolderNameRequest
} from '@/components/folder-tree';
import { MoveEntriesDialog } from '@/components/move-entries-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { Dialog, DialogTrigger } from '@/components/ui/dialog';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar
} from '@/components/ui/sidebar';
import { TableCell, TableRow } from '@/components/ui/table';
import { VersionBadge } from '@shared/app-version';
import { UpdateNotice, useUpdateNotice, type AvailableUpdate } from '@shared/update-notice';
import { isRateLimited } from '@shared/rate-limit';
import { InsecureContextAlert, hasBrowserCrypto } from '@shared/secure-context';
import { DataTable, type DataTableController, type DataTableView, type TableColumn } from '@shared/data-table';
import { ShortcutHelp, ShortcutHint, ShortcutSetting, useGeneralShortcuts, useShortcutText, type ShortcutGroup } from '@shared/shortcut-help';
import { overlayOpen, useShortcuts, type ShortcutHandler } from '@shared/use-shortcuts';
import shortcutMessages from '@shared/i18n/messages/shortcuts';
import shortcutsText from '@/i18n/shortcuts';
import { CommandPalette, type PaletteAction } from '@/components/command-palette';
import { ShareDialog } from '@/components/share-dialog';
import { MyShares } from '@/components/my-shares';
import shareText from '@/i18n/share-dialog';
import { shareApi, type SharePolicy } from './lib/api';
import { Textarea } from '@/components/ui/textarea';

type Message = { kind: 'notice' | 'error'; text: string; action?: { label: string; onClick: () => void } } | null;
type EntryDraft = EntryEdits & { attachments: AttachmentDraft };

const DEFAULT_AUTO_LOCK_MINUTES = 5;
/** Seconds after which copied values are cleared from the clipboard unless the user chose otherwise. */
const DEFAULT_CLIPBOARD_CLEAR_SECONDS = 30;

/** The standard inputs a template may hide, with their KDBX field name and draft key. */
const STANDARD_INPUTS = [
  { key: 'UserName', draft: 'username' },
  { key: 'Password', draft: 'password' },
  { key: 'URL', draft: 'url' },
  { key: 'Notes', draft: 'notes' },
  { key: 'otp', draft: 'otp' }
] as const;

const ENTRY_COLUMNS: readonly TableColumn<EntryView>[] = [
  /**
   * Sorts by entry title.
   * @param entry - The unlocked entry supplying this column's sort value.
   */
  { id: 'title', /** The column label in the current language. */ get label() { return translate(entriesText, 'colTitle'); }, sortValue: (entry) => entry.title },
  /**
   * Sorts by username, treating a blank username as missing.
   * @param entry - The unlocked entry supplying this column's sort value.
   */
  { id: 'username', /** The column label in the current language. */ get label() { return translate(entriesText, 'colUsername'); }, sortValue: (entry) => entry.username || null },
  /**
   * Sorts by whether a password is set, without comparing password contents.
   * @param entry - The unlocked entry supplying this column's sort value.
   */
  { id: 'password', /** The column label in the current language. */ get label() { return translate(entriesText, 'colPassword'); }, sortValue: (entry) => Number(Boolean(entry.password)), className: 'hidden sm:table-cell' },
  /**
   * Sorts by whether TOTP is configured.
   * @param entry - The unlocked entry supplying this column's sort value.
   */
  { id: 'totp', label: 'TOTP', sortValue: (entry) => Number(Boolean(entry.otp)), className: 'hidden sm:table-cell' },
  /**
   * Sorts by the time of the last change, not by the displayed text.
   * @param entry - The unlocked entry supplying this column's sort value.
   */
  { id: 'modified', /** The column label in the current language. */ get label() { return translate(entriesText, 'colModified'); }, sortValue: (entry) => entry.modified?.getTime() ?? null, className: 'hidden lg:table-cell' },
  /**
   * Sorts by website URL, treating a blank URL as missing.
   * @param entry - The unlocked entry supplying this column's sort value.
   */
  { id: 'website', /** The column label in the current language. */ get label() { return translate(entriesText, 'colWebsite'); }, sortValue: (entry) => entry.url || null, className: 'hidden md:table-cell' }
];

/**
 * Labels a headline number with an icon on a tinted tile.
 * @param props - The icon, its accent colour and the label text.
 */
function StatLabel({ icon, accent, children }: { icon: ReactNode; accent: Accent; children: ReactNode }) {
  return (
    <CardDescription className="flex items-center gap-2.5 font-medium">
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4', accent.tile)}>{icon}</span>
      {children}
    </CardDescription>
  );
}

/**
 * Formats the encrypted file size for display.
 * @param size - The file size in bytes.
 */
function formatBytes(size: number) {
  const oneDecimal = { minimumFractionDigits: 1, maximumFractionDigits: 1 };
  if (size < 1024) return translate(entriesText, 'sizeBytes', { size });
  if (size < 1024 * 1024) return translate(entriesText, 'sizeKb', { size: formatNumber(size / 1024, oneDecimal) });
  return translate(entriesText, 'sizeMb', { size: formatNumber(size / (1024 * 1024), oneDecimal) });
}

/**
 * Checks whether a click hit a control inside a table row, which handles the click itself.
 * @param target - The element that was clicked.
 */
function isInteractive(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest('button, a, input, textarea, select, [role="checkbox"], [role="menuitem"]'));
}

/**
 * Describes how long ago a time was, e.g. "3 days ago" or "last year".
 * @param date - The time to describe.
 * @param now - The reference time.
 */
function formatRelative(date: Date | undefined, now: number) {
  if (!date || Number.isNaN(date.getTime())) return '—';
  return describeRelative(date, new Date(now));
}

/**
 * Extracts API error details or uses the fallback message.
 * @param error - The caught error to inspect.
 * @param fallback - The message to use if the error has no useful text.
 */
function errorText(error: unknown, fallback: string) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

/**
 * Creates a local draft without changing the entry or its stored attachments.
 * @param entry - The unlocked entry to edit, or null for a new entry.
 * @param template - For a new entry: the template it is created from.
 */
function entryDraft(entry: EntryView | null, template: TemplateInfo | null = null): EntryDraft {
  return {
    title: entry?.title ?? '',
    username: entry?.username ?? '',
    password: entry?.password ?? '',
    url: entry?.url ?? '',
    notes: entry?.notes ?? '',
    otp: entry?.otp ?? '',
    customFields: entry ? entry.customFields : template ? templateStartFields(template) : [],
    expires: entry?.expires ?? '',
    templateId: entry ? undefined : template?.id,
    tags: entry ? [...entry.tags] : [],
    attachments: entry?.entry.binaries ?? new Map()
  };
}

/**
 * Returns the ID of an entry, for the list's keyboard navigation.
 * @param entry - One entry.
 */
function entryRowId(entry: EntryView) {
  return entry.id;
}

/** Manages the vault session, client-side unlocking, and entry editing. */
/**
 * Asks the server about a newer KeePort version for the notice after sign-in.
 * @param signal - Cancels the request.
 */
function loadVaultUpdate(signal: AbortSignal): Promise<AvailableUpdate | null> {
  return api.getUpdate(signal);
}

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const updateNotice = useUpdateNotice(loadVaultUpdate, user !== null && !user.mfaSetupRequired);
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [db, setDb] = useState<Kdbx | null>(null);
  const [entries, setEntries] = useState<EntryView[]>([]);
  const [etag, setEtag] = useState('');
  const [permission, setPermission] = useState<'read' | 'read-write'>('read');
  const [selectedEntry, setSelectedEntry] = useState<EntryView | null>(null);
  const [edits, setEdits] = useState<EntryDraft | null>(null);
  const vaultGeneration = useRef(0);
  /** The encrypted bytes of the last loaded or saved revision; a failed folder change reloads the vault from them. */
  const savedBytes = useRef<Uint8Array | null>(null);
  /** The pending timer that clears copied values from the clipboard. */
  const clipboardTimer = useRef<number | undefined>(undefined);
  const [folders, setFolders] = useState<FolderNode[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [folderRequest, setFolderRequest] = useState<FolderNameRequest | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<FolderNode | null>(null);
  const [moving, setMoving] = useState(false);
  const [transfer, setTransfer] = useState<'import' | 'export' | null>(null);
  const [showAllFields, setShowAllFields] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [dateView, setDateView] = useState<'expired' | 'expiring' | null>(null);
  const expiredView = dateView === 'expired';
  const expiringView = dateView === 'expiring';
  const [tagView, setTagView] = useState<string | null>(null);
  const [securityView, setSecurityView] = useState(false);
  const [securityIssue, setSecurityIssue] = useState<SecurityIssue | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [hiddenColumns, setHiddenColumns] = useState<ReadonlySet<OptionalColumn>>(/** Reads the column choice of this browser. */ () => readHiddenColumns());
  const [breachResults, setBreachResults] = useState<ReadonlyMap<string, number>>(new Map());
  const [breach, setBreach] = useState<Omit<BreachCheckState, 'enabled'>>({ status: 'idle', done: 0, total: 0, error: null });
  /** When the entry list was last built; the security report and relative dates refer to it. */
  const [listedAt, setListedAt] = useState(0);
  const [tagging, setTagging] = useState(false);
  const [sheetTab, setSheetTab] = useState<'details' | 'history'>('details');
  const [deleteRequest, setDeleteRequest] = useState<{ ids: string[]; permanent: boolean; fromSheet: boolean } | null>(null);
  const [confirmEmptyBin, setConfirmEmptyBin] = useState(false);
  const [totp, setTotp] = useState<{ code: string; secondsLeft: number } | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [palette, setPalette] = useState(false);
  const [sharePolicy, setSharePolicy] = useState<SharePolicy | null>(null);
  const [sharing, setSharing] = useState(false);
  /** The search box and marked row of the entry list, for keyboard shortcuts. */
  const tableController = useRef<DataTableController<EntryView>>(null);
  /** The entry form, which Ctrl+S / ⌘S submits. */
  const entryForm = useRef<HTMLFormElement>(null);
  /** The entry sheet; while only it is open, the entry shortcuts work. */
  const entrySheet = useRef<HTMLDivElement>(null);

  /** Starts periodic TOTP updates while the current draft has a usable secret. */
  useEffect(() => {
    const config = edits?.otp ? parseOtpSecret(edits.otp) : null;
    if (!config) {
      setTotp(null);
      return;
    }
    let cancelled = false;
    /** Calculates the current code and countdown without updating a stale view. */
    const update = async () => {
      try {
        const result = await totpCode(config);
        if (!cancelled) setTotp(result);
      } catch {
        if (!cancelled) setTotp(null);
      }
    };
    void update();
    const timer = window.setInterval(/** Refreshes the code and countdown on each timer tick. */ () => void update(), 1000);
    return /** Stops TOTP updates when the secret or entry changes. */ () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [edits?.otp]);
  const [password, setPassword] = useState('');
  const [keyFile, setKeyFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const tLanguage = useT(languageMessages);
  const t = useT(entriesText);
  const tEntry = useT(entryDialogText);
  const tMsg = useT(messagesText);
  const tProfile = useT(profileText);
  const tSettings = useT(settingsDialogText);
  const tUnlock = useT(unlockText);
  const [message, setMessage] = useState<Message>(null);
  const [theme, setTheme] = useState(getTheme);
  const [autoLockMinutes, setAutoLockMinutes] = useState(DEFAULT_AUTO_LOCK_MINUTES);
  const [showProfile, setShowProfile] = useState(false);
  const [profileMessage, setProfileMessage] = useState<Message>(null);
  const [linkToken, setLinkToken] = useState<string | null>(/** Reads the token of an e-mail link the page was opened with. */ () => readLinkToken(location.hash));
  const [signInView, setSignInView] = useState<'signIn' | 'forgot'>('signIn');
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);
  const [mfaSetup, setMfaSetup] = useState(false);
  const [signInName, setSignInName] = useState('');
  const tEmail = useT(emailAccountMessages);
  const tShortcuts = useT(shortcutsText);
  const tShare = useT(shareText);
  const tShortcutSetting = useT(shortcutMessages);
  const generalShortcuts = useGeneralShortcuts();
  const shortcutText = useShortcutText();

  const selectedFile = useMemo(/** Resolves the selected vault against the available file metadata. */ () => files.find(/**
   * Matches the selected vault by ID.
   * @param file - One accessible file whose ID is compared with the current selection.
   */ (file) => file.id === selectedId) ?? null, [files, selectedId]);
  const canWrite = permission === 'read-write';
  const showFavicons = user?.showFavicons ?? false;
  const unlocked = Boolean(db && selectedFile);
  const currentFolder = folderId ? findFolder(folders, folderId) : null;
  // Templates are entries, so the list follows every change of the entries.
  const templates = useMemo(/** Lists the templates of the open vault. */ () => (db && entries.length ? listTemplates(db) : []), [db, entries]);
  const draftTemplate = selectedEntry ? selectedEntry.template : templates.find(/**
   * Finds the template of a new entry draft.
   * @param template - One template of the vault.
   */ (template) => template.id === edits?.templateId) ?? null;
  const editingTemplate = selectedEntry?.isTemplate ?? false;
  const canEditEntry = canWrite && !editingTemplate;
  /**
   * Decides whether a standard field is shown: always without a template, otherwise only if the template lists it,
   * it has a value, or the user asked for all fields — like KeePass2Android.
   * @param name - The KDBX name of the standard field.
   * @param value - The field's current draft value.
   */
  const showStandard = (name: string, value: string) => !draftTemplate || showAllFields || Boolean(value)
    || draftTemplate.fields.some(/**
     * Checks whether the template lists the field.
     * @param field - One template field.
     */ (field) => field.kind === 'standard' && field.name === name);
  const expiryWarningDays = user?.expiryWarningDays ?? DEFAULT_EXPIRY_WARNING_DAYS;
  const report = useMemo(/** Checks the passwords of the open vault, only in this browser. */ () => buildReport(entries, new Date(listedAt), breach.status === 'done' ? breachResults : undefined, expiryWarningDays), [entries, listedAt, breach.status, breachResults, expiryWarningDays]);
  const visibleColumns = useMemo(/** Lists the columns that are not hidden; the title is always shown. */ () => ENTRY_COLUMNS.filter(/**
   * Keeps the title and the columns the user did not hide.
   * @param column - One column.
   */ (column) => column.id === 'title' || !hiddenColumns.has(column.id as OptionalColumn)), [hiddenColumns]);
  /**
   * Checks whether an optional column is shown.
   * @param column - The column ID.
   */
  const showColumn = (column: OptionalColumn) => !hiddenColumns.has(column);
  // Relative dates such as "3 days ago" refer to the time the list was built.
  const renderedAt = listedAt;
  /**
   * Returns the warning for an entry's password, or null: weak, or used in several entries.
   * @param entry - One entry of the vault.
   */
  const passwordWarning = (entry: EntryView) => {
    const parts = [
      report.issues.weak.has(entry.id) ? t('weakPassword') : '',
      report.reuseCounts.has(entry.id) ? t('reusedPassword', { count: report.reuseCounts.get(entry.id) ?? 0 }) : '',
      report.breachCounts.has(entry.id) ? t('breachedPassword', { count: report.breachCounts.get(entry.id) ?? 0 }) : ''
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : null;
  };
  /**
   * Shows only the entries of the current view; a search still covers all folders.
   * @param entry - One entry of the vault.
   */
  const browseFilter = useMemo(() => (securityView
    ? (entry: EntryView) => (securityIssue ? report.issues[securityIssue].has(entry.id) : report.affected.has(entry.id))
    : tagView
    ? (entry: EntryView) => hasTag(entry.tags, tagView)
    : expiredView
      ? (entry: EntryView) => entry.expired
      : expiringView
      ? (entry: EntryView) => isExpiringSoon(entry, expiryWarningDays)
      : currentFolder ? (entry: EntryView) => entry.groupId === currentFolder.id : undefined), [currentFolder, expiredView, expiringView, expiryWarningDays, tagView, securityView, securityIssue, report]);
  /**
   * The entries the table works on: templates and recycled entries only while their own folder is selected.
   */
  const tableEntries = useMemo(/** Selects the entries shown for the current folder. */ () => entries.filter(/**
   * Keeps regular entries and the hidden ones of the selected folder.
   * @param entry - One entry of the vault.
   */ (entry) => !entry.hidden || entry.groupId === currentFolder?.id), [entries, currentFolder]);
  const expiredCount = useMemo(/** Counts expired entries outside templates and the recycle bin. */ () => entries.filter(/**
   * Keeps expired regular entries.
   * @param entry - One entry of the vault.
   */ (entry) => entry.expired && !entry.hidden).length, [entries]);
  const expiringCount = useMemo(/** Counts entries expiring soon outside templates and the recycle bin. */ () => entries.filter(/**
   * Keeps regular entries expiring soon.
   * @param entry - One entry of the vault.
   */ (entry) => !entry.hidden && isExpiringSoon(entry, expiryWarningDays)).length, [entries, expiryWarningDays]);
  const regularEntries = useMemo(/** Keeps the entries that are neither templates nor in the recycle bin. */ () => entries.filter(/**
   * Keeps regular entries.
   * @param entry - One entry of the vault.
   */ (entry) => !entry.hidden), [entries]);
  const vaultTags = useMemo(/** Lists the tags of regular entries with their counts. */ () => listTags(regularEntries), [regularEntries]);
  const visibleCount = regularEntries.length;
  const selectedFolderIds = useMemo(/** Collects the folders that contain the selected entries. */ () => new Set(entries.filter(/**
   * Keeps the selected entries.
   * @param entry - One entry of the vault.
   */ (entry) => selection.has(entry.id)).map(/**
   * Selects the folder of an entry.
   * @param entry - One selected entry.
   */ (entry) => entry.groupId)), [entries, selection]);
  const otpUri = useMemo(/** Prepares a provisioning URI without displaying the secret. */ () =>
    totpUri(edits?.otp ?? '', edits?.title ?? ''), [edits?.otp, edits?.title]);

  /** Refreshes the encrypted vault inventory for the current user. */
  async function refreshFiles() {
    const list = await api.listVaultFiles();
    setFiles(list);
  }

  /**
   * Re-reads entries and folders after the vault changed and drops a folder selection that no longer exists.
   * @param vault - The unlocked database to read.
   */
  function refreshView(vault: Kdbx) {
    const nextFolders = listFolders(vault);
    setEntries(listEntries(vault));
    setListedAt(Date.now());
    setFolders(nextFolders);
    /**
     * Keeps the selected folder only while it still exists.
     * @param current - The currently selected folder ID.
     */
    setFolderId((current) => (current && findFolder(nextFolders, current) ? current : null));
  }

  /** Clears the folder view state when a vault is locked or closed. */
  const resetFolderState = useCallback(() => {
    savedBytes.current = null;
    setFolders([]);
    setFolderId(null);
    setSelection(new Set());
    setFolderRequest(null);
    setFolderToDelete(null);
    setMoving(false);
    setDateView(null);
    setTagView(null);
    setSecurityView(false);
    setSecurityIssue(null);
    setFocusedId(null);
    setBreachResults(new Map());
    setBreach({ status: 'idle', done: 0, total: 0, error: null });
    setTagging(false);
    setDeleteRequest(null);
    setConfirmEmptyBin(false);
  }, []);

  /**
   * Locks the open database and clears its credentials and entry state.
   * @param notify - Whether to display the vault locked notice.
   */
  function lockVault(notify = false) {
    vaultGeneration.current += 1;
    if (clipboardTimer.current !== undefined) {
      window.clearTimeout(clipboardTimer.current);
      clearClipboard();
    }
    clearVaultCredentials(db);
    resetFolderState();
    setTransfer(null);
    setSharing(false);
    setDb(null);
    setEntries([]);
    setSelectedEntry(null);
    setEdits(null);
    setTotp(null);
    setPassword('');
    setKeyFile(null);
    if (notify) setMessage({ kind: 'notice', text: tUnlock('lockedNotice') });
  }

  /**
   * Locks the current vault before switching to the selected file.
   * @param file - The encrypted vault selected in the navigation.
   */
  function selectFile(file: VaultFile) {
    lockVault(false);
    setSelectedId(file.id);
    setPermission(file.permission);
    setEtag(file.etag);
    setMessage(null);
  }

  /** Shows the entries of all folders that expire soon. */
  function showExpiring() {
    setFolderId(null);
    setDateView('expiring');
    setTagView(null);
    setSecurityView(false);
    setSelection(new Set());
    setMessage(null);
  }

  /**
   * Downloads the encrypted vault and unlocks it locally with the supplied credentials.
   * @param event - The submission event from the vault unlock form.
   */
  async function handleUnlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFile || busy) return;
    if (!password && !keyFile) {
      setMessage({ kind: 'error', text: tUnlock('missingCredentials') });
      return;
    }
    setBusy('unlock');
    setMessage(null);
    try {
      const content = await api.getFileBytes(selectedFile.id);
      const keyFileBytes = keyFile ? await keyFile.arrayBuffer() : null;
      const loaded = new Uint8Array(content.bytes.slice(0));
      const vault = await loadVault(content.bytes, password, keyFileBytes);
      savedBytes.current = loaded;
      setDb(vault);
      setFolderId(null);
      setSelection(new Set());
      refreshView(vault);
      setEtag(content.etag || selectedFile.etag);
      setPermission(selectedFile.permission);
      setSelectedEntry(null);
      setEdits(null);
      setPassword('');
      setKeyFile(null);
      const soon = listEntries(vault).filter(/**
       * Keeps regular entries expiring soon.
       * @param entry - One entry of the vault.
       */ (entry) => !entry.hidden && isExpiringSoon(entry, expiryWarningDays)).length;
      setMessage(soon > 0
        ? {
            kind: 'notice',
            text: `${tUnlock('unlocked', { name: selectedFile.name })} ${tUnlock('expiringNotice', { count: soon, days: expiryWarningDays })}`,
            action: { label: tUnlock('showExpiring'), onClick: showExpiring }
          }
        : { kind: 'notice', text: tUnlock('unlocked', { name: selectedFile.name }) });
    } catch (error) {
      setMessage({ kind: 'error', text: errorText(error, tUnlock('unlockFailed')) });
    } finally {
      setBusy(null);
    }
  }

  /**
   * Downloads the latest revision of the open vault and opens it with the credentials still held in this tab, keeping
   * the selected folder and the still existing part of the selection.
   */
  async function handleReload() {
    if (!db || !selectedFile || busy) return;
    const generation = vaultGeneration.current;
    setBusy('reload');
    setMessage(null);
    try {
      const content = await api.getFileBytes(selectedFile.id);
      if (generation !== vaultGeneration.current) return;
      if (content.etag && content.etag === etag) {
        setMessage({ kind: 'notice', text: tMsg('upToDate') });
        return;
      }
      const loaded = new Uint8Array(content.bytes.slice(0));
      const vault = await reopenVault(content.bytes, db.credentials);
      if (generation !== vaultGeneration.current) return;
      savedBytes.current = loaded;
      setDb(vault);
      setEtag(content.etag);
      refreshView(vault);
      const ids = new Set(listEntries(vault).map(/**
       * Selects the entry ID.
       * @param entry - One entry of the reloaded vault.
       */ (entry) => entry.id));
      /**
       * Keeps only selected entries that still exist.
       * @param current - The currently selected entry IDs.
       */
      setSelection((current) => new Set([...current].filter(/**
       * Checks whether a selected entry still exists.
       * @param id - One selected entry ID.
       */ (id) => ids.has(id))));
      setMessage({ kind: 'notice', text: tMsg('reloaded') });
      try {
        await refreshFiles();
      } catch {
        /* the reloaded vault is shown; the file metadata refreshes on the next save */
      }
    } catch (error) {
      if (generation !== vaultGeneration.current) return;
      setMessage({ kind: 'error', text: errorText(error, tMsg('reloadFailed')) });
    } finally {
      setBusy(null);
    }
  }

  /**
   * Opens an existing entry in the form and marks its row.
   * @param entry - The entry to open.
   */
  function openEntry(entry: EntryView) {
    setMessage(null);
    setShowAllFields(false);
    setShowPassword(false);
    setSheetTab('details');
    setFocusedId(entry.id);
    setSelectedEntry(entry);
    setEdits(entryDraft(entry));
  }

  /**
   * Opens a draft for creating an entry in the unlocked vault, optionally from a template.
   * @param template - The template to start from, or null for an empty entry.
   */
  function startNewEntry(template: TemplateInfo | null = null) {
    setSelectedEntry(null);
    setShowAllFields(false);
    setShowPassword(false);
    setSheetTab('details');
    setEdits(entryDraft(null, template));
    setMessage(null);
  }

  /**
   * Encrypts and saves entry changes using the current ETag as a precondition.
   * @param event - The submission event from the entry editor form.
   */
  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!db || !selectedFile || !edits || busy) return;
    if (!canWrite) {
      setMessage({ kind: 'error', text: tMsg('readOnly') });
      return;
    }
    const generation = vaultGeneration.current;
    setBusy('save');
    setMessage(null);
    try {
      const { entryId, updated } = await saveEntryUpdate(db, selectedEntry?.entry ?? null, edits, edits.attachments, /**
       * Writes the encrypted revision only while this vault is still unlocked.
       * @param bytes - The serialized, encrypted KDBX database.
       */ async (bytes) => {
        if (generation !== vaultGeneration.current) throw new Error(tMsg('lockedBeforeSave'));
        const result = await api.putFileBytes(selectedFile.id, bytes, etag);
        savedBytes.current = bytes;
        return result;
      }, currentFolder && !currentFolder.inRecycleBin ? currentFolder.id : undefined);
      if (generation !== vaultGeneration.current) return;
      const nextEntries = listEntries(db);
      const refreshed = nextEntries.find(/**
       * Finds the saved entry in the refreshed list.
       * @param entry - One refreshed entry whose ID is compared with the saved entry.
       */ (entry) => entry.id === entryId) ?? null;
      /**
       * Updates the file list with the metadata returned by the save.
       * @param current - The vault metadata list currently shown to the user.
       */
      setFiles((current) => current.map(/**
       * Merges the new metadata into only the saved vault's row, keeping the permission from the file list.
       * @param file - One listed vault whose metadata may need to be refreshed.
       */ (file) => (file.id === updated.id ? { ...file, ...updated, permission: file.permission } : file)));
      setEtag(updated.etag);
      refreshView(db);
      setSelectedEntry(refreshed);
      setEdits(refreshed ? entryDraft(refreshed) : null);
      setMessage({ kind: 'notice', text: tMsg('saved') });
    } catch (error) {
      if (generation !== vaultGeneration.current) return;
      if (error instanceof ApiError && error.status === 409) {
        setMessage({ kind: 'error', text: tMsg('saveConflict', { error: error.message }) });
        try {
          await refreshFiles();
        } catch {
          /* keep the original conflict message visible */
        }
      } else {
        setMessage({ kind: 'error', text: errorText(error, tMsg('saveFailed')) });
      }
    } finally {
      setBusy(null);
    }
  }

  /**
   * Applies a folder change or a move to the open vault and saves it at once. If saving fails, the vault is reloaded
   * from the last saved revision so the view matches the server again.
   * @param change - The in-memory change; its result is passed to the success message.
   * @param success - Builds the notice shown after saving.
   */
  async function runVaultChange<R>(change: (vault: Kdbx) => R, success: (result: R) => string): Promise<boolean> {
    const saved = savedBytes.current;
    if (!db || !selectedFile || !saved || busy) return false;
    if (!canWrite) {
      setMessage({ kind: 'error', text: tMsg('readOnly') });
      return false;
    }
    const generation = vaultGeneration.current;
    setBusy('save');
    setMessage(null);
    try {
      const { result, updated, bytes } = await applyVaultChange(db, saved, change, /**
       * Writes the encrypted revision only while this vault is still unlocked.
       * @param encrypted - The serialized, encrypted KDBX database.
       */ (encrypted) => {
        if (generation !== vaultGeneration.current) throw new Error(tMsg('lockedBeforeSave'));
        return api.putFileBytes(selectedFile.id, encrypted, etag);
      });
      if (generation !== vaultGeneration.current) return false;
      savedBytes.current = bytes;
      /**
       * Updates the file list with the metadata returned by the save.
       * @param current - The vault metadata list currently shown to the user.
       */
      setFiles((current) => current.map(/**
       * Merges the new metadata into only the saved vault's row, keeping the permission from the file list.
       * @param file - One listed vault whose metadata may need to be refreshed.
       */ (file) => (file.id === updated.id ? { ...file, ...updated, permission: file.permission } : file)));
      setEtag(updated.etag);
      refreshView(db);
      setMessage({ kind: 'notice', text: success(result) });
      return true;
    } catch (error) {
      if (generation !== vaultGeneration.current) return false;
      const cause = error instanceof VaultChangeError ? error.cause : error;
      if (error instanceof VaultChangeError) {
        if (error.restored) {
          setDb(error.restored);
          refreshView(error.restored);
        } else {
          lockVault(false);
        }
      }
      if (cause instanceof ApiError && cause.status === 409) {
        setMessage({ kind: 'error', text: tMsg('changeConflict', { error: cause.message }) });
        try {
          await refreshFiles();
        } catch {
          /* keep the original conflict message visible */
        }
      } else {
        setMessage({ kind: 'error', text: tMsg('changeFailed', { error: errorText(cause, tMsg('saveFailed')) }) });
      }
      return false;
    } finally {
      setBusy(null);
    }
  }

  /**
   * Validates a folder name against the open vault.
   * @param request - The folder being created or renamed.
   * @param name - The name typed by the user.
   */
  function validateFolderName(request: FolderNameRequest, name: string): string | null {
    if (!db) return tMsg('vaultLocked');
    return request.mode === 'create'
      ? folderNameError(db, request.parent.id, name)
      : folderNameError(db, request.folder.parentId ?? '', name, request.folder.id);
  }

  /**
   * Creates or renames a folder and saves the vault.
   * @param request - The folder being created or renamed.
   * @param name - The validated folder name.
   */
  async function submitFolderName(request: FolderNameRequest, name: string) {
    // The dialog closes in the same update as the saved result, so it never validates against the already changed vault.
    if (request.mode === 'create') {
      await runVaultChange(/**
         * Creates the folder and returns its ID so it can be selected.
         * @param vault - The vault to change.
         */ (vault) => createFolder(vault, request.parent.id, name).uuid.id, /**
         * Describes the created folder.
         * @param id - The ID of the new folder.
         */ (id) => {
          setFolderRequest(null);
          setFolderId(id);
          setSelection(new Set());
          return tMsg('folderCreated', { name });
        });
    } else {
      await runVaultChange(/**
         * Renames the folder.
         * @param vault - The vault to change.
         */ (vault) => renameFolder(vault, request.folder.id, name), /** Closes the dialog and describes the rename. */ () => {
          setFolderRequest(null);
          return tMsg('folderRenamed', { name });
        });
    }
  }

  /**
   * Deletes an empty folder and saves the vault.
   * @param folder - The folder to delete.
   */
  async function confirmDeleteFolder(folder: FolderNode) {
    const ok = await runVaultChange(/**
     * Deletes the folder permanently.
     * @param vault - The vault to change.
     */ (vault) => deleteFolder(vault, folder.id), /** Describes the deletion. */ () => tMsg('folderDeleted', { name: folder.name }));
    setFolderToDelete(null);
    if (ok && folderId === folder.id) setFolderId(folder.parentId);
  }

  /**
   * Asks to delete entries. Entries go to the recycle bin; entries already in it (or all entries when the vault has no
   * recycle bin) are deleted permanently, which the confirmation says.
   * @param ids - The entries to delete.
   * @param fromSheet - Whether the request comes from the open entry form, which closes after deleting.
   */
  function requestDelete(ids: string[], fromSheet: boolean) {
    const permanent = db?.meta.recycleBinEnabled === false || ids.every(/**
     * Checks whether an entry already lies in the recycle bin.
     * @param id - One entry ID.
     */ (id) => {
      const entry = entries.find(/**
       * Finds the entry view.
       * @param item - One entry of the vault.
       */ (item) => item.id === id);
      return Boolean(entry && findFolder(folders, entry.groupId)?.inRecycleBin);
    });
    setDeleteRequest({ ids, permanent, fromSheet });
  }

  /** Deletes the confirmed entries and saves the vault. */
  async function confirmDelete() {
    const request = deleteRequest;
    if (!request) return;
    const ok = await runVaultChange(/**
     * Deletes the entries.
     * @param vault - The vault to change.
     */ (vault) => deleteEntries(vault, request.ids), /**
     * Closes the dialogs and describes the result.
     * @param result - How many entries went to the recycle bin and how many were removed permanently.
     */ (result) => {
      setDeleteRequest(null);
      setSelection(new Set());
      if (request.fromSheet) {
        setSelectedEntry(null);
        setEdits(null);
      }
      if (result.recycled && result.removed) return tMsg('entriesRecycledAndRemoved', { recycled: result.recycled, removed: result.removed });
      return result.recycled ? tMsg('entriesRecycled', { count: result.recycled }) : tMsg('entriesRemoved', { count: result.removed });
    });
    if (!ok) setDeleteRequest(null);
  }

  /** Empties the recycle bin and saves the vault. */
  async function confirmEmptyRecycleBin() {
    const ok = await runVaultChange(emptyRecycleBin, /**
     * Closes the dialog and describes the result.
     * @param count - The number of entries removed.
     */ (count) => {
      setConfirmEmptyBin(false);
      setSelection(new Set());
      return tMsg('binEmptied', { count });
    });
    if (!ok) setConfirmEmptyBin(false);
  }

  /**
   * Shows or hides a column of the entry list and remembers the choice in this browser.
   * @param column - The column.
   * @param shown - Whether it is shown.
   */
  function toggleColumn(column: OptionalColumn, shown: boolean) {
    const next = new Set(hiddenColumns);
    if (shown) next.delete(column);
    else next.add(column);
    setHiddenColumns(next);
    writeHiddenColumns(next);
  }

  /**
   * Checks the passwords of the open vault against "Have I Been Pwned" if the user opted in. Only the first five
   * characters of each SHA-1 hash leave the browser. Passwords already checked in this session are skipped unless
   * a full check is requested.
   * @param full - Whether to check all passwords again.
   */
  async function runBreachCheck(full = false) {
    if (!user?.checkBreaches || breach.status === 'checking') return;
    const generation = vaultGeneration.current;
    const passwords = entries.filter(/**
     * Keeps regular entries with a password that still needs checking.
     * @param entry - One entry of the vault.
     */ (entry) => !entry.hidden && entry.password && (full || !breachResults.has(entry.password))).map(/**
     * Selects the password.
     * @param entry - One entry.
     */ (entry) => entry.password);
    setBreach({ status: 'checking', done: 0, total: new Set(passwords).size, error: null });
    try {
      const results = await checkPasswords(passwords, /**
       * Shows the progress.
       * @param done - Ranges checked.
       * @param total - All ranges.
       */ (done, total) => {
        if (generation === vaultGeneration.current) setBreach({ status: 'checking', done, total, error: null });
      });
      if (generation !== vaultGeneration.current) return;
      setBreachResults(new Map([...(full ? [] : breachResults), ...results]));
      setBreach({ status: 'done', done: 0, total: 0, error: null });
    } catch (error) {
      if (generation !== vaultGeneration.current) return;
      setBreach({ status: 'error', done: 0, total: 0, error: errorText(error, tMsg('breachUnreachable')) });
    }
  }

  /**
   * Downloads the website icon of the open entry through the KeePort server, converts it to a 32×32 PNG and stores
   * it in the vault, so KeePass apps show it too.
   */
  async function saveWebsiteIcon() {
    const id = selectedEntry?.id;
    const address = faviconUrl(edits?.url ?? '');
    if (!id || !address) return;
    const host = new URL(address).hostname;
    setBusy('icon');
    setMessage(null);
    let png: Uint8Array;
    try {
      png = await iconToPng(await api.getFavicon(host));
    } catch (error) {
      setMessage({ kind: 'error', text: errorText(error, tMsg('iconFailed')) });
      setBusy(null);
      return;
    }
    setBusy(null);
    const ok = await runVaultChange(/**
     * Stores the icon on the entry.
     * @param vault - The vault to change.
     */ (vault) => storeEntryIcon(vault, requireEntry(vault, id), png, host), /** Shows the entry with its new icon. */ () => {
      const refreshed = db ? listEntries(db).find(/**
       * Finds the changed entry.
       * @param entry - One entry of the vault.
       */ (entry) => entry.id === id) ?? null : null;
      setSelectedEntry(refreshed);
      if (refreshed && edits) setEdits({ ...edits });
      return tMsg('iconSaved', { host });
    });
    if (!ok) {
      setSelectedEntry(null);
      setEdits(null);
    }
  }

  /**
   * Shows the entries with a tag across all folders.
   * @param tag - The tag to filter by.
   */
  function showTag(tag: string) {
    setTagView(tag);
    setFolderId(null);
    setDateView(null);
    setSecurityView(false);
    setSelection(new Set());
  }

  /**
   * Restores or deletes a saved version of the open entry and saves the vault. The form shows the result afterwards;
   * if saving fails, the form closes because the vault was reloaded from the last saved state.
   * @param kind - Whether to restore or delete the version.
   * @param index - The index of the version in the entry's history.
   */
  async function changeVersion(kind: 'restore' | 'delete', index: number): Promise<boolean> {
    const id = selectedEntry?.id;
    if (!id) return false;
    const ok = await runVaultChange(/**
     * Restores or deletes the version.
     * @param vault - The vault to change.
     */ (vault) => {
      const entry = requireEntry(vault, id);
      if (kind === 'restore') restoreVersion(vault, entry, index);
      else deleteVersion(entry, index);
    }, /** Shows the changed entry in the form and describes the result. */ () => {
      const refreshed = db ? listEntries(db).find(/**
       * Finds the changed entry.
       * @param entry - One entry of the vault.
       */ (entry) => entry.id === id) ?? null : null;
      setSelectedEntry(refreshed);
      setEdits(refreshed ? entryDraft(refreshed) : null);
      if (kind === 'restore') setSheetTab('details');
      return kind === 'restore' ? tMsg('versionRestored') : tMsg('versionDeleted');
    });
    if (!ok) {
      setSelectedEntry(null);
      setEdits(null);
    }
    return ok;
  }

  /**
   * Adds and removes tags on the selected entries and saves the vault.
   * @param add - Tags to add.
   * @param remove - Tags to remove.
   */
  async function applySelectionTags(add: string[], remove: string[]) {
    const ids = [...selection];
    const ok = await runVaultChange(/**
     * Changes the tags.
     * @param vault - The vault to change.
     */ (vault) => setEntryTags(vault, ids, add, remove), /**
     * Closes the dialog and describes the result.
     * @param changed - The number of entries that changed.
     */ (changed) => {
      setTagging(false);
      return tMsg('tagsUpdated', { count: changed });
    });
    if (!ok) setTagging(false);
  }

  /**
   * Moves the selected entries into a folder and saves the vault.
   * @param targetId - The destination folder.
   */
  async function moveSelection(targetId: string) {
    const target = findFolder(folders, targetId);
    const ids = [...selection];
    const ok = await runVaultChange(/**
     * Moves the selected entries.
     * @param vault - The vault to change.
     */ (vault) => moveEntries(vault, ids, targetId), /**
     * Closes the dialog, clears the selection and describes the move.
     * @param moved - The number of entries that changed folders.
     */ (moved) => {
      setMoving(false);
      setSelection(new Set());
      return tMsg('moved', { count: moved, folder: target?.name ?? tMsg('folderFallback') });
    });
    if (!ok) setMoving(false);
  }

  /**
   * Adds imported entries to the vault, saves it and shows the folder they went into. On failure the dialog closes,
   * so the error message of the save is visible.
   * @param items - The entries to add.
   * @param target - A new folder or an existing folder.
   * @param keepFolders - Whether the source's folders are recreated.
   */
  async function importEntries(items: ImportItem[], target: ImportTarget, keepFolders: boolean): Promise<ImportOutcome | null> {
    let outcome: ImportOutcome | null = null;
    const ok = await runVaultChange(/**
     * Adds the entries.
     * @param vault - The vault to change.
     */ (vault) => importItems(vault, items, target, keepFolders), /**
     * Selects the folder of the imported entries and describes the import.
     * @param result - What the import changed.
     */ (result) => {
      outcome = result;
      setFolderId(result.folderId);
      setDateView(null);
      setTagView(null);
      setSecurityView(false);
      setSelection(new Set());
      return tMsg('imported', { count: result.imported });
    });
    if (!ok) setTransfer(null);
    return outcome;
  }

  /**
   * Adds or removes entries from the selection.
   * @param ids - The entries to change.
   * @param selected - Whether they should be selected.
   */
  function setSelected(ids: Iterable<string>, selected: boolean) {
    /**
     * Builds the new selection.
     * @param current - The currently selected entry IDs.
     */
    setSelection((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (selected) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  const folderActions: FolderActions = {
    /**
     * Shows a folder and clears the selection, which only applies to the previous view.
     * @param id - The folder to show, or null for all entries.
     */
    onSelect: (id) => {
      setFolderId(id);
      setDateView(null);
      setTagView(null);
      setSecurityView(false);
      setSelection(new Set());
    },
    /**
     * Opens the dialog to create a folder.
     * @param parent - The folder that receives the new folder.
     */
    onCreate: (parent) => setFolderRequest({ mode: 'create', parent }),
    /**
     * Opens the dialog to rename a folder.
     * @param folder - The folder to rename.
     */
    onRename: (folder) => setFolderRequest({ mode: 'rename', folder }),
    /**
     * Asks to confirm the deletion of an empty folder.
     * @param folder - The folder to delete.
     */
    onDelete: (folder) => setFolderToDelete(folder)
  };

  /**
   * Renders the select-all checkbox for the current page.
   * @param view - The rows on the current page and all matching rows.
   */
  function renderSelectAll({ pageRows }: DataTableView<EntryView>) {
    const ids = pageRows.map(/**
     * Selects the entry ID.
     * @param entry - One entry on the page.
     */ (entry) => entry.id);
    const chosen = ids.filter(/**
     * Keeps the selected IDs.
     * @param id - One entry ID on the page.
     */ (id) => selection.has(id)).length;
    return (
      <Checkbox
        aria-label={t('selectAllOnPage')}
        checked={ids.length > 0 && chosen === ids.length ? true : chosen > 0 ? 'indeterminate' : false}
        disabled={!ids.length || busy !== null}
        onCheckedChange={/**
         * Selects or clears all entries on the page.
         * @param checked - The new checkbox state.
         */ (checked) => setSelected(ids, checked === true)}
      />
    );
  }

  /**
   * Renders the action bar for the selected entries.
   * @param view - The rows on the current page and all matching rows.
   */
  function renderSelectionBar({ pageRows, results }: DataTableView<EntryView>) {
    if (!selection.size) return null;
    const pageSelected = pageRows.length > 0 && pageRows.every(/**
     * Checks whether an entry on the page is selected.
     * @param entry - One entry on the page.
     */ (entry) => selection.has(entry.id));
    const allSelected = results.every(/**
     * Checks whether a matching entry is selected.
     * @param entry - One matching entry.
     */ (entry) => selection.has(entry.id));
    return (
      <div role="region" aria-label={t('selectedRegion')} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-y bg-muted/40 px-4 py-2 text-sm sm:px-6">
        <span className="font-medium tabular-nums" aria-live="polite">{t('selectedCount', { count: selection.size })}</span>
        <Button size="sm" disabled={busy !== null} onClick={/** Opens the destination folder picker. */ () => setMoving(true)}>
          <FolderInputIcon /> {t('moveTo')}
        </Button>
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={/** Opens the tags dialog for the selection. */ () => setTagging(true)}>
          <TagIcon /> {t('tags')}
        </Button>
        <Button size="sm" variant="destructive" disabled={busy !== null} onClick={/** Asks to delete the selected entries. */ () => requestDelete([...selection], false)}>
          <Trash2Icon /> {t('delete')}
        </Button>
        {pageSelected && !allSelected && (
          <Button
            size="sm"
            variant="link"
            className="px-0"
            onClick={/** Selects every entry that matches the current folder or search. */ () => setSelected(results.map(/**
             * Selects the entry ID.
             * @param entry - One matching entry.
             */ (entry) => entry.id), true)}
          >
            {t('selectAllResults', { count: results.length })}
          </Button>
        )}
        <Button size="sm" variant="ghost" className="ms-auto" onClick={/** Clears the selection. */ () => setSelection(new Set())}>
          <XIcon /> {t('clearSelection')}
        </Button>
      </div>
    );
  }

  /**
   * Signs in to the Vault API and refreshes the user's file inventory.
   * @param event - The submission event from the sign-in form.
   */
  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const username = String(data.get('username') ?? '');
    const passwordValue = String(data.get('password') ?? '');
    setBusy('login');
    setMessage(null);
    try {
      const result = await api.login({ username, password: passwordValue });
      form.reset();
      if (isMfaChallenge(result)) {
        setChallenge(result);
        return;
      }
      await enterVault(result);
    } catch (error) {
      // The sign-in pause card explains a rate limit itself.
      if (!isRateLimited(error)) setMessage({ kind: 'error', text: errorText(error, tUnlock('loginFailed')) });
    } finally {
      setBusy(null);
    }
  }

  /**
   * Opens the vault after a finished sign-in; an account that must set up a second factor sees only that setup.
   * @param result - The session's account and CSRF token.
   */
  async function enterVault(result: AuthResponse) {
    setCsrfToken(result.csrfToken);
    setChallenge(null);
    setUser(result.user);
    applyAccountLanguage(result.user.language);
    setAutoLockMinutes(result.user.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES);
    if (result.user.mfaSetupRequired) {
      setMfaSetup(true);
      return;
    }
    await refreshFiles();
  }

  /** Locks the vault, clears local session state, and ends the server session. */
  async function handleLogout() {
    setMfaSetup(false);
    setChallenge(null);
    lockVault(false);
    setMessage(null);
    setSelectedId(null);
    setFiles([]);
    setSharePolicy(null);
    setUser(null);
    try {
      await api.logout();
    } catch {
      /* session may already be gone */
    }
  }

  /**
   * Validates the confirmation and submits the login password change.
   * @param event - The submission event from the login password change form.
   */
  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const currentPassword = String(data.get('currentPassword') ?? '');
    const newPassword = String(data.get('newPassword') ?? '');
    const confirmPassword = String(data.get('confirmPassword') ?? '');
    if (newPassword !== confirmPassword) {
      setProfileMessage({ kind: 'error', text: tProfile('passwordsDiffer') });
      return;
    }
    setBusy('password');
    setProfileMessage(null);
    try {
      await api.changePassword({ currentPassword, newPassword });
      form.reset();
      setProfileMessage({ kind: 'notice', text: tProfile('passwordChanged') });
    } catch (error) {
      setProfileMessage({ kind: 'error', text: errorText(error, tProfile('passwordFailed')) });
    } finally {
      setBusy(null);
    }
  }

  /**
   * Stores the chosen interface language on the account and shows it right away.
   * @param language - de, en or fr, or null to follow the browser.
   */
  async function handleSaveLanguage(language: LanguagePreference) {
    setBusy('language');
    setProfileMessage(null);
    try {
      setUser(await api.updateLanguage(language));
      applyPreference(language);
      setProfileMessage({ kind: 'notice', text: tLanguage('saved') });
    } catch (error) {
      setProfileMessage({ kind: 'error', text: errorText(error, tProfile('languageFailed')) });
    } finally {
      setBusy(null);
    }
  }

  /**
   * Turns the keyboard shortcuts on or off for the account.
   * @param enabled - Whether the shortcuts are on.
   */
  async function handleSaveShortcuts(enabled: boolean) {
    setBusy('shortcuts');
    setProfileMessage(null);
    try {
      setUser(await api.updateShortcuts(enabled));
      setProfileMessage({ kind: 'notice', text: tShortcutSetting('saved', { state: tShortcutSetting(enabled ? 'on' : 'off') }) });
    } catch (error) {
      setProfileMessage({ kind: 'error', text: errorText(error, tShortcutSetting('failed')) });
    } finally {
      setBusy(null);
    }
  }

  /**
   * Saves the contact address entered in the profile.
   * @param event - The submission event from the contact email form.
   */
  async function handleSaveEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const currentPassword = String(form.get('currentPassword') ?? '');
    setBusy('email');
    setProfileMessage(null);
    try {
      setUser(await api.updateEmail(email, currentPassword));
      setProfileMessage({ kind: 'notice', text: tProfile('emailSaved') });
    } catch (error) {
      setProfileMessage({ kind: 'error', text: errorText(error, tProfile('emailFailed')) });
    } finally {
      setBusy(null);
    }
  }

  /**
   * Confirms the account's e-mail address with the code from the e-mail.
   * @param code - The 6-digit code the user entered.
   */
  async function handleVerifyEmail(code: string) {
    const updated = await api.verifyEmail(code);
    setUser(updated);
    setProfileMessage({ kind: 'notice', text: tEmail('confirmedNotice') });
  }

  /**
   * Saves which security notifications the account gets by e-mail.
   * @param signIn - Notify about sign-ins from a new browser or device.
   * @param appPassword - Notify about new app passwords.
   */
  async function handleSaveNotifications(signIn: boolean, appPassword: boolean) {
    setUser(await api.updateNotifications({ signIn, appPassword }));
  }

  /**
   * Leaves the password link page: clears the token from the address and shows the sign-in form.
   * @param view - The form to show next: sign-in, or the "forgot password" form.
   */
  function leavePasswordLink(view: 'signIn' | 'forgot') {
    clearLinkToken();
    setLinkToken(null);
    setSignInView(view);
    setMessage(null);
  }

  /**
   * Finishes the password link page after the password was set: the server ended all sessions of that account, so a
   * session in this tab is closed too, and the sign-in form opens with the username filled in.
   * @param username - The account whose password was set.
   */
  function finishPasswordLink(username: string) {
    leavePasswordLink('signIn');
    if (user) void handleLogout();
    setSignInName(username);
    setMessage({ kind: 'notice', text: tUnlock('passwordSet') });
  }

  /**
   * Opens the "forgot password" form, starting with the username typed into the sign-in form.
   * @param username - The username currently in the sign-in form.
   */
  function openForgotPassword(username: string) {
    setSignInName(username);
    setSignInView('forgot');
    setMessage(null);
  }

  /**
   * Validates and saves the user's auto-lock delay.
   * @param event - The submission event from the auto-lock preference form.
   */
  async function handleSaveAutoLock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const minutes = Number(data.get('autoLockMinutes'));
    const clipboardSeconds = Number(data.get('clipboardClearSeconds'));
    const expiryDays = Number(data.get('expiryWarningDays'));
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) {
      setProfileMessage({ kind: 'error', text: tProfile('autoLockRange') });
      return;
    }
    if (!Number.isFinite(clipboardSeconds) || clipboardSeconds < 0 || clipboardSeconds > 600) {
      setProfileMessage({ kind: 'error', text: tProfile('clipboardRange') });
      return;
    }
    if (!Number.isFinite(expiryDays) || expiryDays < 0 || expiryDays > 365) {
      setProfileMessage({ kind: 'error', text: tProfile('expiryWarningRange') });
      return;
    }
    setBusy('settings');
    setProfileMessage(null);
    try {
      const updated = await api.updateSettings({
        autoLockMinutes: Math.round(minutes),
        clipboardClearSeconds: Math.round(clipboardSeconds),
        expiryWarningDays: Math.round(expiryDays),
        showFavicons: data.get('showFavicons') === 'on',
        checkBreaches: data.get('checkBreaches') === 'on'
      });
      setUser(updated);
      setAutoLockMinutes(updated.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES);
      setProfileMessage({ kind: 'notice', text: tProfile('settingsSaved') });
    } catch (error) {
      setProfileMessage({ kind: 'error', text: errorText(error, tProfile('settingsFailed')) });
    } finally {
      setBusy(null);
    }
  }

  /** Checks for an existing vault session on mount. */
  useEffect(() => {
    let cancelled = false;
    (/** Restores the signed-in account, CSRF token, and file inventory. */ async () => {
      try {
        const me = await api.me();
        await api.csrf();
        if (cancelled) return;
        setUser(me);
        applyAccountLanguage(me.language);
        setAutoLockMinutes(me.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES);
        if (me.mfaSetupRequired) {
          setMfaSetup(true);
          return;
        }
        await refreshFiles();
      } catch (error) {
        if (!cancelled && !(error instanceof ApiError && error.status === 401)) {
          setMessage({ kind: 'error', text: errorText(error, translate(unlockText, 'restoreFailed')) });
        }
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    })();
    return /** Marks session initialization as obsolete when the component unmounts. */ () => {
      cancelled = true;
    };
  }, []);

  /** Loads the sharing rules of the signed-in account; without an account there are none. */
  useEffect(() => {
    if (!user || user.mfaSetupRequired) return;
    let cancelled = false;
    shareApi.policy().then(/**
     * Stores the rules.
     * @param policy - What the account may do when sharing.
     */ (policy) => {
      if (!cancelled) setSharePolicy(policy);
    }, /** Leaves sharing hidden when the rules cannot be read. */ () => undefined);
    return /** Ignores a late answer after signing out. */ () => {
      cancelled = true;
    };
  }, [user]);

  /** Shows the password link page when an e-mail link is opened in a tab that already shows the vault. */
  useEffect(() => {
    /** Picks up a token that was added to the address. */
    const onHashChange = () => {
      const token = readLinkToken(location.hash);
      if (token) setLinkToken(token);
    };
    window.addEventListener('hashchange', onHashChange);
    return /** Stops watching the address. */ () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  /**
   * Locks the open vault after the auto-lock time without any use: no key, click, touch or scroll, whether the tab is
   * in the background or in front. The time is checked against the clock, so a computer waking from sleep locks at once.
   */
  useEffect(() => {
    if (!db) return;
    let lastActivity = Date.now();
    const limit = autoLockMinutes * 60 * 1000;
    /** Clears credentials and unlocked data when the auto-lock timer expires. */
    const lock = () => {
      vaultGeneration.current += 1;
      clearVaultCredentials(db);
      resetFolderState();
      setDb(null);
      setEntries([]);
      setSelectedEntry(null);
      setEdits(null);
      setTotp(null);
      setPassword('');
      setKeyFile(null);
    };
    /** Locks when the vault was not used for the auto-lock time. */
    const check = () => {
      if (Date.now() - lastActivity >= limit) lock();
    };
    /** Notes a use of the page, unless the time is already up (e.g. the first key after waking the computer). */
    const onActivity = () => {
      if (Date.now() - lastActivity >= limit) {
        lock();
        return;
      }
      lastActivity = Date.now();
    };
    const activityEvents = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
    for (const name of activityEvents) window.addEventListener(name, onActivity, { capture: true, passive: true });
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, 15_000);
    return /** Removes the listeners and the timer. */ () => {
      for (const name of activityEvents) window.removeEventListener(name, onActivity, { capture: true });
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.clearInterval(timer);
    };
  }, [db, autoLockMinutes, resetFolderState]);

  /**
   * Overwrites a copied value in the clipboard. Browsers only allow this while the tab has focus; otherwise the value
   * stays, which the settings explain.
   */
  function clearClipboard() {
    clipboardTimer.current = undefined;
    void navigator.clipboard.writeText('').catch(/** Ignores a refused write while the tab is in the background. */ () => undefined);
  }

  /**
   * Copies a single entry value without showing it in feedback.
   * @param value - The current draft field text or generated TOTP code to copy.
   * @param label - The field name to use in the clipboard status message.
   */
  async function copyValue(value: string, label: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      setMessage({ kind: 'error', text: tMsg('clipboardUnavailable') });
      return false;
    }
    const seconds = user?.clipboardClearSeconds ?? DEFAULT_CLIPBOARD_CLEAR_SECONDS;
    window.clearTimeout(clipboardTimer.current);
    clipboardTimer.current = seconds > 0 ? window.setTimeout(clearClipboard, seconds * 1000) : undefined;
    setMessage({ kind: 'notice', text: seconds > 0 ? tMsg('copiedClearing', { label, count: seconds }) : tMsg('copied', { label }) });
    return true;
  }

  const shortcutsOn = Boolean(user && user.keyboardShortcuts !== false && !mfaSetup && !linkToken);
  /** The entry the list has marked, if it is still shown. */
  const focusedEntry = focusedId ? tableEntries.find(/**
   * Finds the marked entry.
   * @param entry - One entry of the list.
   */ (entry) => entry.id === focusedId) ?? null : null;

  /** Whether the entry list is in front: a vault is open and no dialog, sheet or menu covers it. */
  function listInFront() {
    return unlocked && edits === null && !overlayOpen();
  }

  /** Whether the entry sheet is open and nothing covers it. */
  function sheetInFront() {
    return edits !== null && !overlayOpen(entrySheet.current);
  }

  /**
   * Copies a value of the open entry, or of the marked entry in the list, like its copy button.
   * @param kind - Which value to copy.
   */
  function copyByShortcut(kind: 'username' | 'password' | 'totp'): boolean {
    const source = sheetInFront() ? edits : listInFront() ? focusedEntry : null;
    if (!source) return false;
    const label = tMsg(kind === 'username' ? 'labelUsername' : kind === 'password' ? 'labelPassword' : 'labelTotpCode');
    if (kind === 'totp') {
      const config = source.otp ? parseOtpSecret(source.otp) : null;
      if (!config) {
        setMessage({ kind: 'error', text: tShortcuts('nothingToCopy', { label }) });
        return true;
      }
      void totpCode(config).then(/**
       * Copies the current code.
       * @param result - The code and its remaining seconds.
       */ (result) => copyValue(result.code, label));
      return true;
    }
    const value = kind === 'username' ? source.username : source.password;
    if (!value) setMessage({ kind: 'error', text: tShortcuts('nothingToCopy', { label }) });
    else void copyValue(value, label);
    return true;
  }

  /**
   * Moves the marked row of the list.
   * @param delta - 1 for the next row, -1 for the previous one.
   */
  function moveMark(delta: number): boolean {
    if (!listInFront()) return false;
    const row = tableController.current?.move(delta);
    if (row) setFocusedId(row.id);
    return true;
  }

  /**
   * Shows a folder from the command palette.
   * @param id - The folder.
   */
  function openFolderView(id: string | null) {
    folderActions.onSelect(id);
  }

  /** Shows the security report, as its entry in the sidebar does. */
  function openSecurityReport() {
    setFolderId(null);
    setDateView(null);
    setTagView(null);
    setSecurityView(true);
    setSecurityIssue(null);
    setSelection(new Set());
    void runBreachCheck();
  }

  const shortcutHandlers: Record<string, ShortcutHandler> = {
    '?': /** Opens the shortcut overview. */ () => {
      if (overlayOpen()) return false;
      setShowShortcuts(true);
    },
    '/': /** Puts the cursor into the search box of the list. */ () => {
      if (!listInFront()) return false;
      tableController.current?.focusSearch();
    },
    'mod+k': /** Opens or closes the command palette. */ () => {
      if (!unlocked || (!palette && overlayOpen())) return false;
      setPalette(!palette);
    },
    escape: /** Empties the search, then the selection, then the mark. */ () => {
      if (!listInFront()) return false;
      if (tableController.current?.clearSearch()) return;
      if (selection.size) setSelection(new Set());
      else if (focusedId) setFocusedId(null);
      else return false;
    },
    arrowdown: /** Marks the next entry. */ () => moveMark(1),
    j: /** Marks the next entry. */ () => moveMark(1),
    arrowup: /** Marks the previous entry. */ () => moveMark(-1),
    k: /** Marks the previous entry. */ () => moveMark(-1),
    enter: /** Opens the marked entry. */ () => {
      if (!listInFront() || !focusedEntry) return false;
      openEntry(focusedEntry);
    },
    space: /** Selects or deselects the marked entry. */ () => {
      if (!listInFront() || !focusedEntry || !canWrite || busy !== null) return false;
      setSelected([focusedEntry.id], !selection.has(focusedEntry.id));
    },
    u: /** Copies the username. */ () => copyByShortcut('username'),
    p: /** Copies the password. */ () => copyByShortcut('password'),
    t: /** Copies the current TOTP code. */ () => copyByShortcut('totp'),
    o: /** Opens the website of the entry in a new tab. */ () => {
      const source = sheetInFront() ? edits : listInFront() ? focusedEntry : null;
      if (!source) return false;
      const url = openableUrl(source.url);
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      else setMessage({ kind: 'error', text: tShortcuts('noWebsite') });
    },
    n: /** Starts a new entry. */ () => {
      if (!listInFront() || !canWrite || busy !== null) return false;
      startNewEntry();
    },
    delete: /** Asks to delete the selected entries, or the marked one. */ () => {
      if (!listInFront() || !canWrite || busy !== null) return false;
      const ids = selection.size ? [...selection] : focusedEntry ? [focusedEntry.id] : [];
      if (!ids.length) return false;
      requestDelete(ids, false);
    },
    'mod+s': /** Saves the open entry. */ () => {
      if (!sheetInFront()) return false;
      if (canEditEntry && busy === null) entryForm.current?.requestSubmit();
    },
    'shift+l': /** Locks the vault. */ () => {
      if (!unlocked || overlayOpen() || busy === 'save' || busy === 'reload') return false;
      lockVault(true);
    }
  };
  useShortcuts(shortcutHandlers, shortcutsOn);

  const shortcutGroups: ShortcutGroup[] = [
    { ...generalShortcuts, items: [...generalShortcuts.items, { keys: ['mod+k'], label: tShortcuts('palette') }] },
    {
      title: tShortcuts('list'),
      items: [
        { keys: ['arrowdown', 'j'], label: tShortcuts('next') },
        { keys: ['arrowup', 'k'], label: tShortcuts('previous') },
        { keys: ['enter'], label: tShortcuts('open') },
        { keys: ['space'], label: tShortcuts('select') },
        { keys: ['n'], label: tShortcuts('newEntry') },
        { keys: ['delete'], label: tShortcuts('delete') }
      ]
    },
    {
      title: tShortcuts('entry'),
      items: [
        { keys: ['u'], label: tShortcuts('copyUsername') },
        { keys: ['p'], label: tShortcuts('copyPassword') },
        { keys: ['t'], label: tShortcuts('copyTotp') },
        { keys: ['o'], label: tShortcuts('openWebsite') },
        { keys: ['mod+s'], label: tShortcuts('save') }
      ]
    },
    { title: tShortcuts('vault'), items: [{ keys: ['shift+l'], label: tShortcuts('lock') }] }
  ];

  const paletteActions: PaletteAction[] = [
    ...(canWrite ? [{ id: 'new', label: tShortcuts('newEntry'), icon: PlusIcon, shortcut: 'n', run: /** Starts a new entry. */ () => startNewEntry() }] : []),
    { id: 'all', label: tShortcuts('allEntries'), icon: DatabaseIcon, run: /** Shows all entries. */ () => openFolderView(null) },
    { id: 'security', label: tShortcuts('securityReport'), icon: ShieldCheckIcon, run: openSecurityReport },
    { id: 'reload', label: tShortcuts('reload'), icon: RefreshCwIcon, run: /** Reloads the vault. */ () => void handleReload() },
    ...(canWrite ? [{ id: 'import', label: tShortcuts('importEntries'), icon: FileUpIcon, run: /** Opens the import. */ () => setTransfer('import') }] : []),
    { id: 'export', label: tShortcuts('exportEntries'), icon: DownloadIcon, run: /** Opens the export. */ () => setTransfer('export') },
    { id: 'lock', label: tShortcuts('lock'), icon: LockKeyholeIcon, shortcut: 'shift+l', run: /** Locks the vault. */ () => lockVault(true) },
    { id: 'settings', label: tShortcuts('settings'), icon: SettingsIcon, run: /** Opens the account settings. */ () => setShowProfile(true) },
    { id: 'shortcuts', label: tShortcuts('shortcuts'), icon: KeyboardIcon, shortcut: '?', run: /** Opens the shortcut overview. */ () => setShowShortcuts(true) },
    { id: 'theme', label: tShortcuts('toggleTheme'), icon: theme === 'dark' ? SunIcon : MoonIcon, run: /** Switches the color theme. */ () => setTheme(toggleTheme()) }
  ];

  const themeAction = (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label={theme === 'dark' ? tUnlock('switchToLight') : tUnlock('switchToDark')}
      title={theme === 'dark' ? tUnlock('lightMode') : tUnlock('darkMode')}
      onClick={/** Switches and stores the preferred color theme. */ () => setTheme(toggleTheme())}
    >
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </Button>
  );

  if (linkToken) {
    return (
      <AuthLayout area="Vault" themeAction={themeAction}>
        <PasswordLink
          key={linkToken}
          token={linkToken}
          onDone={finishPasswordLink}
          onCancel={/** Returns to the sign-in form or the open session. */ () => leavePasswordLink('signIn')}
          onForgot={/** Opens the form for a new reset link. */ () => leavePasswordLink('forgot')}
        />
      </AuthLayout>
    );
  }

  if (challenge && !user) {
    return (
      <AuthLayout area="Vault" themeAction={themeAction}>
        <MfaChallengeForm<AuthResponse>
          challenge={challenge}
          api={mfaApi}
          onSignedIn={enterVault}
          onCancel={/** Returns to the sign-in form. */ () => setChallenge(null)}
        />
      </AuthLayout>
    );
  }

  if (user && mfaSetup) {
    return (
      <AuthLayout area="Vault" themeAction={themeAction}>
        <MfaSetupRequired
          username={user.username}
          api={mfaApi}
          onDone={/** Opens the vault now that a second factor is set up. */ () => {
            setMfaSetup(false);
            setUser({ ...user, twoFactor: true, mfaSetupRequired: false });
            void refreshFiles();
          }}
          onSignOut={/** Signs out instead. */ () => void handleLogout()}
          emailVerified={user.emailVerified}
          emailConfirmation={
            <EmailConfirmation
              email={user.email}
              verified={user.emailVerified}
              onRequestCode={/** Sends a confirmation code to the account's address. */ () => api.requestEmailCode()}
              onVerify={/**
               * Confirms the address and shows the updated account.
               * @param code - The 6-digit code.
               */ async (code) => setUser(await api.verifyEmail(code))}
            />
          }
        />
      </AuthLayout>
    );
  }

  if (!authChecked || !user) {
    return (
      <AuthLayout area="Vault" themeAction={themeAction}>
        {!authChecked ? (
          <p role="status" className="text-sm text-muted-foreground">
            {tUnlock('restoring')}
          </p>
        ) : signInView === 'forgot' ? (
          <ForgotPassword
            initialIdentifier={signInName}
            onBack={/** Returns to the sign-in form. */ () => setSignInView('signIn')}
          />
        ) : (
          <form className="grid gap-5" onSubmit={handleLogin}>
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-tight">{tUnlock('welcome')}</h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {tUnlock('signInIntro')}
              </p>
            </div>
            {!hasBrowserCrypto() && <InsecureContextAlert action={tUnlock('insecureSignIn')} />}
            {message && (
              <Alert
                variant={message.kind === 'error' ? 'destructive' : 'default'}
                role={message.kind === 'error' ? undefined : 'status'}
                className={message.kind === 'error' ? undefined : 'border-primary/25 bg-accent text-accent-foreground'}
              >
                {message.kind === 'notice' && <InfoIcon />}
                <AlertDescription>{message.text}</AlertDescription>
              </Alert>
            )}
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="username">{tUnlock('username')}</FieldLabel>
                <Input key={signInName} id="username" name="username" autoComplete="username" defaultValue={signInName} required />
              </Field>
              <Field>
                <FieldLabel htmlFor="password">{tUnlock('password')}</FieldLabel>
                <Input id="password" name="password" type="password" autoComplete="current-password" required />
              </Field>
            </FieldGroup>
            <Button type="submit" disabled={busy === 'login'}>
              {busy === 'login' ? tUnlock('signingIn') : tUnlock('signIn')}
            </Button>
            <PasskeySignIn<AuthResponse>
              api={mfaApi}
              onSignedIn={enterVault}
              onError={/**
               * Shows why the passkey sign-in failed.
               * @param text - The message.
               */ (text) => setMessage({ kind: 'error', text })}
            />
            <Button
              type="button"
              variant="link"
              className="justify-self-start px-0"
              onClick={/**
               * Opens the "forgot password" form with the typed username.
               * @param event - The click event, used to read the sign-in form.
               */ (event) => openForgotPassword(String(new FormData(event.currentTarget.form ?? undefined).get('username') ?? ''))}
            >
              {tUnlock('forgotPassword')}
            </Button>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {tUnlock('firstRun')}
            </p>
          </form>
        )}
      </AuthLayout>
    );
  }

  return (
    <SidebarProvider>
      <ShortcutHelp open={showShortcuts} onOpenChange={setShowShortcuts} groups={shortcutGroups} />
      <VaultNavigation
        shortcutHint={shortcutsOn ? <ShortcutHint onOpen={/** Opens the shortcut overview. */ () => setShowShortcuts(true)} /> : null}
        files={files}
        selectedId={selectedId}
        openId={unlocked ? selectedId : null}
        disabled={busy === 'unlock' || busy === 'save' || busy === 'reload'}
        onSelect={selectFile}
        update={updateNotice.update?.latest ?? null}
        folderTree={unlocked && selectedFile ? (
          <FolderTree
            vaultName={selectedFile.name}
            folders={folders}
            totalEntries={visibleCount}
            selectedId={dateView || tagView || securityView ? null : folderId}
            allSelected={!dateView && !tagView && !securityView && folderId === null}
            expiredCount={expiredCount}
            expiredSelected={expiredView}
            expiringCount={expiringCount}
            expiringSelected={expiringView}
            onSelectExpiring={showExpiring}
            onSelectExpired={/** Shows the expired entries of all folders. */ () => {
              setFolderId(null);
              setDateView('expired');
              setTagView(null);
              setSecurityView(false);
              setSelection(new Set());
            }}
            securityCount={report.affected.size}
            securitySelected={securityView}
            onSelectSecurity={/** Shows the security report. */ () => {
              setFolderId(null);
              setDateView(null);
              setTagView(null);
              setSecurityView(true);
              setSecurityIssue(null);
              setSelection(new Set());
              void runBreachCheck();
            }}
            tags={vaultTags}
            selectedTag={tagView}
            onSelectTag={showTag}
            canWrite={canWrite}
            disabled={busy !== null}
            {...folderActions}
          />
        ) : null}
        user={user}
        profile={
          <Dialog
            open={showProfile}
            onOpenChange={/**
             * Tracks profile visibility and clears old messages on reopening.
             * @param open - The requested profile dialog state.
             */ (open) => {
              setShowProfile(open);
              if (open) setProfileMessage(null);
            }}
          >
            <DialogTrigger asChild>
              <SidebarMenuButton type="button" variant="outline">
                <UserRoundIcon />
                <span>{tProfile('profile')}</span>
              </SidebarMenuButton>
            </DialogTrigger>
            <SettingsDialogContent
              title={tProfile('title')}
              description={tProfile('description', { username: user.username })}
              message={profileMessage && (
                <Alert variant={profileMessage.kind === 'error' ? 'destructive' : 'default'}>
                  <AlertDescription>{profileMessage.text}</AlertDescription>
                </Alert>
              )}
              sections={[
                { id: 'account', label: tSettings('account'), icon: UserRoundIcon, content: (
                  <>
                  <form className="grid gap-4" onSubmit={handleSaveEmail}>
                    <h3 className="text-sm font-semibold">{tProfile('contact')}</h3>
                    <Field>
                      <FieldLabel htmlFor="profile-email">{tProfile('email')}</FieldLabel>
                      <Input
                        key={user.email}
                        id="profile-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        maxLength={254}
                        defaultValue={user.email ?? ''}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="profile-email-password">{tProfile('currentPassword')}</FieldLabel>
                      <Input
                        key={user.email}
                        id="profile-email-password"
                        name="currentPassword"
                        type="password"
                        autoComplete="current-password"
                        aria-describedby="profile-email-password-help"
                      />
                      <FieldDescription id="profile-email-password-help">{tProfile('emailPasswordHelp')}</FieldDescription>
                    </Field>
                    <Button type="submit" size="sm" className="justify-self-start" disabled={busy !== null}>
                      {busy === 'email' ? tProfile('saving') : tProfile('saveEmail')}
                    </Button>
                  </form>
                  <EmailConfirmation
                    key={user.email ?? ''}
                    email={user.email}
                    verified={user.emailVerified}
                    onRequestCode={/** Sends a confirmation code to the account's address. */ () => api.requestEmailCode()}
                    onVerify={handleVerifyEmail}
                  />
                  <Separator />
                  <Field>
                    <FieldLabel htmlFor="account-language">{tLanguage('label')}</FieldLabel>
                    <LanguageSetting value={user.language} disabled={busy !== null} onSave={/**
                     * Saves the chosen language.
                     * @param language - The new preference.
                     */ (language) => void handleSaveLanguage(language)} />
                    <FieldDescription id="account-language-help">{tLanguage('help')}</FieldDescription>
                  </Field>
                  <ShortcutSetting enabled={user.keyboardShortcuts !== false} disabled={busy !== null} onSave={/**
                   * Saves the shortcut choice.
                   * @param enabled - Whether the shortcuts are on.
                   */ (enabled) => void handleSaveShortcuts(enabled)} />
                  </>
                ) },
                { id: 'password', label: tSettings('password'), icon: KeyRoundIcon, content: (
                  <>
                  <form className="grid gap-4" onSubmit={handleChangePassword}>
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold">{tProfile('changePasswordTitle')}</h3>
                      <p className="text-sm text-muted-foreground">{tProfile('changePasswordHint')}</p>
                    </div>
                    <FieldGroup className="gap-3">
                      <Field>
                        <FieldLabel htmlFor="current-password">{tProfile('currentPassword')}</FieldLabel>
                        <Input
                          id="current-password"
                          name="currentPassword"
                          type="password"
                          autoComplete="current-password"
                          required
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="new-password">{tProfile('newPassword')}</FieldLabel>
                        <Input id="new-password" name="newPassword" type="password" autoComplete="new-password" required />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="confirm-password">{tProfile('confirmPassword')}</FieldLabel>
                        <Input
                          id="confirm-password"
                          name="confirmPassword"
                          type="password"
                          autoComplete="new-password"
                          required
                        />
                      </Field>
                    </FieldGroup>
                    <Button
                      type="submit"
                      variant="outline"
                      size="sm"
                      className="justify-self-start"
                      disabled={busy !== null}
                    >
                      {busy === 'password' ? tProfile('changing') : tProfile('changePassword')}
                    </Button>
                  </form>
                  </>
                ) },
                { id: 'twoFactor', label: tSettings('twoFactor'), icon: ShieldCheckIcon, content: (
                  <>
                  <TwoFactorSettings username={user.username} api={mfaApi} showTitle={false} onChange={/**
                   * Shows the new two-factor state in the account.
                   * @param status - The new state.
                   */ (status) => setUser({ ...user, twoFactor: status.active })} />
                  </>
                ) },
                { id: 'signIns', label: tSettings('signIns'), icon: HistoryIcon, content: <RecentSignIns /> },
                ...(sharePolicy?.enabled ? [{ id: 'shares', label: tShare('myShares'), icon: Share2Icon, content: <MyShares onMessage={setProfileMessage} /> }] : []),
                { id: 'notifications', label: tSettings('notifications'), icon: BellIcon, content: (
                  <EmailNotifications
                    signIn={user.notifySignIn}
                    appPassword={user.notifyAppPassword}
                    showAppPassword
                    verified={user.emailVerified}
                    onSave={handleSaveNotifications}
                  />
                ) },
                { id: 'vault', label: tSettings('vault'), icon: LockKeyholeIcon, content: (
                  <form className="grid gap-4" onSubmit={handleSaveAutoLock}>
                    <h3 className="text-sm font-semibold">{tProfile('preferences')}</h3>
                    <Field>
                      <FieldLabel htmlFor="auto-lock">{tProfile('autoLock')}</FieldLabel>
                      <Input
                        id="auto-lock"
                        name="autoLockMinutes"
                        className="max-w-32"
                        type="number"
                        min={1}
                        max={1440}
                        defaultValue={autoLockMinutes}
                        required
                        aria-describedby="auto-lock-help"
                      />
                      <FieldDescription id="auto-lock-help">
                        {tProfile('autoLockHelp')}
                      </FieldDescription>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="clipboard-clear">{tProfile('clipboardClear')}</FieldLabel>
                      <Input
                        id="clipboard-clear"
                        name="clipboardClearSeconds"
                        className="max-w-32"
                        type="number"
                        min={0}
                        max={600}
                        defaultValue={user.clipboardClearSeconds ?? DEFAULT_CLIPBOARD_CLEAR_SECONDS}
                        required
                        aria-describedby="clipboard-clear-help"
                      />
                      <FieldDescription id="clipboard-clear-help">
                        {tProfile('clipboardHelp')}
                      </FieldDescription>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="expiry-warning">{tProfile('expiryWarning')}</FieldLabel>
                      <Input
                        id="expiry-warning"
                        name="expiryWarningDays"
                        className="max-w-32"
                        type="number"
                        min={0}
                        max={365}
                        defaultValue={user.expiryWarningDays ?? DEFAULT_EXPIRY_WARNING_DAYS}
                        required
                        aria-describedby="expiry-warning-help"
                      />
                      <FieldDescription id="expiry-warning-help">
                        {tProfile('expiryWarningHelp')}
                      </FieldDescription>
                    </Field>
                    <Field orientation="horizontal">
                      <Checkbox id="show-favicons" name="showFavicons" defaultChecked={user.showFavicons} aria-describedby="show-favicons-help" />
                      <div className="grid gap-1">
                        <FieldLabel htmlFor="show-favicons" className="font-normal">{tProfile('favicons')}</FieldLabel>
                        <FieldDescription id="show-favicons-help">
                          {tProfile('faviconsHelp')}
                        </FieldDescription>
                      </div>
                    </Field>
                    <Field orientation="horizontal">
                      <Checkbox id="check-breaches" name="checkBreaches" defaultChecked={user.checkBreaches} aria-describedby="check-breaches-help" />
                      <div className="grid gap-1">
                        <FieldLabel htmlFor="check-breaches" className="font-normal">{tProfile('breaches')}</FieldLabel>
                        <FieldDescription id="check-breaches-help">
                          {tProfile('breachesHelp')}
                        </FieldDescription>
                      </div>
                    </Field>
                    <Button type="submit" size="sm" className="justify-self-start" disabled={busy !== null}>
                      {busy === 'settings' ? tProfile('saving') : tProfile('savePreferences')}
                    </Button>
                  </form>
                ) }
              ]}
            />
          </Dialog>
        }
      />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur sm:px-6">
          <SidebarTrigger />
          <Separator orientation="vertical" className="data-vertical:h-4 data-vertical:self-center" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{tUnlock('workspaceHeader')}</span>
          {themeAction}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={tUnlock('signOut')}
            title={tUnlock('signOut')}
            disabled={busy !== null}
            onClick={handleLogout}
          >
            <LogOutIcon />
          </Button>
        </header>

        <div className="mx-auto grid w-full max-w-7xl gap-6 p-4 sm:p-6 lg:p-8">
          <UpdateNotice variant="vault" update={updateNotice.update} open={updateNotice.showNotice} onDismiss={updateNotice.dismiss} />
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-medium tracking-widest text-muted-foreground uppercase">
                {selectedFile ? tUnlock('vaultFile') : tUnlock('workspace')}
              </div>
              <h1 className="text-2xl font-semibold tracking-tight wrap-break-word sm:text-3xl">
                {selectedFile?.name ?? tUnlock('yourVaults')}
              </h1>
              <p className="text-sm text-muted-foreground">
                {selectedFile
                  ? tUnlock('fileIntro')
                  : tUnlock('noFileIntro')}
              </p>
            </div>
            {selectedFile && (
              <Badge variant="outline" className={unlocked ? (canWrite ? ACCENTS.emerald.badge : ACCENTS.amber.badge) : undefined}>
                {unlocked ? (
                  <>
                    <ShieldCheckIcon /> {canWrite ? tUnlock('readWrite') : tUnlock('readOnly')}
                  </>
                ) : (
                  <>
                    <LockKeyholeIcon /> {tUnlock('locked')}
                  </>
                )}
              </Badge>
            )}
          </div>
          {message && !edits && (
            <Alert
              variant={message.kind === 'error' ? 'destructive' : 'default'}
              className={message.kind === 'error' ? undefined : 'border-primary/25 bg-accent text-accent-foreground'}
            >
              {message.kind === 'error' ? <TriangleAlertIcon /> : <InfoIcon />}
              <AlertDescription className={message.kind === 'error' ? undefined : 'text-accent-foreground'}>
                <span>
                  {message.text}
                  {message.action && (
                    <Button type="button" variant="link" className="ms-1 h-auto p-0 align-baseline" onClick={message.action.onClick}>
                      {message.action.label}
                    </Button>
                  )}
                </span>
              </AlertDescription>
            </Alert>
          )}

          {!selectedFile ? (
            <Card className="min-h-64 justify-center text-center">
              <CardHeader className="justify-items-center gap-2">
                <div className="mb-2 grid size-11 place-items-center rounded-lg border bg-muted">
                  <DatabaseIcon className="size-5 text-muted-foreground" />
                </div>
                <CardTitle>{files.length ? tUnlock('selectFile') : tUnlock('noVaults')}</CardTitle>
                <CardDescription>
                  {files.length
                    ? tUnlock('selectFileHint')
                    : tUnlock('noVaultsHint')}
                </CardDescription>
              </CardHeader>
              {files.length > 0 && (
                // On a phone the sidebar is closed, so the vaults are offered here as well.
                <CardContent className="grid gap-2 md:hidden">
                  {files.map(/**
                   * Offers one vault.
                   * @param file - The vault.
                   */ (file) => (
                    <Button key={file.id} type="button" variant="outline" className="justify-start" onClick={/** Opens the vault's unlock form. */ () => selectFile(file)}>
                      <DatabaseIcon /> {file.name}
                    </Button>
                  ))}
                </CardContent>
              )}
            </Card>
          ) : !unlocked ? (
            <Card key={selectedFile.id} className="w-full max-w-lg">
              <CardHeader>
                <CardTitle>{tUnlock('unlockTitle')}</CardTitle>
                <CardDescription>
                  {tUnlock('unlockIntro')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {!hasBrowserCrypto() && (
                  <div className="mb-5">
                    <InsecureContextAlert action={tUnlock('insecureUnlock')} />
                  </div>
                )}
                <form className="grid gap-5" onSubmit={handleUnlock}>
                  <FieldGroup className="gap-4">
                    <Field>
                      <FieldLabel htmlFor="master-password">{tUnlock('masterPassword')}</FieldLabel>
                      <Input
                        id="master-password"
                        type="password"
                        autoComplete="off"
                        value={password}
                        onChange={/**
                         * Updates the master password draft for unlocking the selected vault.
                         * @param event - The master password input change event.
                         */ (event) => setPassword(event.target.value)}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="key-file">{tUnlock('keyFile')}</FieldLabel>
                      <Input
                        id="key-file"
                        type="file"
                        onChange={/**
                         * Stores the optional key file selected for local unlocking.
                         * @param event - The file input event containing the optional key file.
                         */ (event) => setKeyFile(event.target.files?.[0] ?? null)}
                      />
                    </Field>
                  </FieldGroup>
                  <Button type="submit" className="justify-self-start" disabled={busy !== null || !hasBrowserCrypto()}>
                    <LockKeyholeOpenIcon />
                    {busy === 'unlock' ? tUnlock('unlocking') : tUnlock('unlock')}
                  </Button>
                </form>
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                <Card size="sm">
                  <CardHeader>
                    <StatLabel icon={<KeyRoundIcon />} accent={ACCENTS.sky}>{t('statEntries')}</StatLabel>
                    <CardTitle className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{visibleCount}</CardTitle>
                  </CardHeader>
                </Card>
                <Card size="sm">
                  <CardHeader>
                    <StatLabel icon={<HardDriveIcon />} accent={ACCENTS.violet}>{t('vaultSize')}</StatLabel>
                    <CardTitle className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{formatBytes(selectedFile.size)}</CardTitle>
                  </CardHeader>
                </Card>
                <Card size="sm" className="col-span-2 lg:col-span-1">
                  <CardHeader>
                    <StatLabel icon={<ClockIcon />} accent={ACCENTS.amber}>{t('lastUpdated')}</StatLabel>
                    <CardTitle className="mt-1 text-base font-semibold">{formatDateTime(selectedFile.updatedAt)}</CardTitle>
                    <CardDescription>{t('revision', { revision: selectedFile.revision })}</CardDescription>
                  </CardHeader>
                </Card>
              </div>
              <Card className="gap-0 overflow-hidden py-0">
                <CardHeader className="gap-4 border-b py-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <CardTitle className="wrap-break-word">{securityView ? t('securityReport') : tagView ? t('tagTitle', { tag: tagView }) : expiredView ? t('expiredEntries') : expiringView ? t('expiringEntries') : currentFolder ? currentFolder.name : t('allEntries')}</CardTitle>
                      <CardDescription className="wrap-break-word">
                        {securityView
                          ? t('securityIntro')
                          : tagView
                          ? t('tagIntro')
                          : expiredView
                          ? t('expiredIntro', { count: expiredCount })
                          : expiringView
                          ? t('expiringIntro', { count: expiringCount, days: expiryWarningDays })
                          : currentFolder
                          ? t('folderIntro', { path: currentFolder.path, count: currentFolder.entryCount })
                          : t('allIntro', { count: visibleCount })}
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy !== null}
                        title={t('reloadHint')}
                        onClick={/** Reloads the open vault from the server. */ () => void handleReload()}
                      >
                        <RefreshCwIcon className={busy === 'reload' ? 'animate-spin' : undefined} />
                        {busy === 'reload' ? t('reloading') : t('reload')}
                      </Button>
                      {canWrite && currentFolder?.isRecycleBin && currentFolder.totalEntryCount > 0 && (
                        <Button variant="outline" size="sm" disabled={busy !== null} onClick={/** Asks to empty the recycle bin. */ () => setConfirmEmptyBin(true)}>
                          <Trash2Icon /> {t('emptyBin')}
                        </Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="outline" size="sm" disabled={busy !== null}>
                            <ArrowDownUpIcon /> {t('transfer')} <ChevronDownIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          {canWrite && (
                            <DropdownMenuItem onSelect={/** Opens the import dialog. */ () => setTransfer('import')}>
                              <FileUpIcon /> {t('importEntries')}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem onSelect={/** Opens the export dialog. */ () => setTransfer('export')}>
                            <DownloadIcon /> {t('exportEntries')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <Button
                        variant="outline"
                        size="sm"
                        title={shortcutsOn ? `${t('lockVault')} (${shortcutText('shift+l')})` : undefined}
                        disabled={busy === 'save' || busy === 'reload'}
                        onClick={/** Locks the vault and notifies the user. */ () => lockVault(true)}
                      >
                        <LockKeyholeIcon /> {t('lockVault')}
                      </Button>
                      {canWrite && (
                        <div className="flex">
                          <Button
                            size="sm"
                            className={templates.length ? 'rounded-e-none' : undefined}
                            title={shortcutsOn ? `${t('addEntry')} (${shortcutText('n')})` : undefined}
                            disabled={busy === 'save' || busy === 'reload'}
                            onClick={/** Opens an empty entry draft. */ () => startNewEntry()}
                          >
                            <PlusIcon /> {t('addEntry')}
                          </Button>
                          {templates.length > 0 && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  size="sm"
                                  className="rounded-s-none border-s border-s-primary-foreground/25 px-2"
                                  aria-label={t('addFromTemplate')}
                                  disabled={busy === 'save' || busy === 'reload'}
                                >
                                  <ChevronDownIcon />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-56">
                                <DropdownMenuLabel>{t('newFromTemplate')}</DropdownMenuLabel>
                                <DropdownMenuSeparator />
                                {templates.map(/**
                                 * Renders one template as a menu item.
                                 * @param template - A template of the vault.
                                 */ (template) => (
                                  <DropdownMenuItem key={template.id} onSelect={/** Opens a draft from this template. */ () => startNewEntry(template)}>
                                    {template.title}
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </CardHeader>
                {securityView && (
                  <SecurityReportTiles
                    report={report}
                    breach={{ ...breach, enabled: user.checkBreaches }}
                    onCheckBreaches={/** Checks all passwords again. */ () => void runBreachCheck(true)}
                    onOpenSettings={/** Opens the account settings. */ () => setShowProfile(true)}
                    active={securityIssue}
                    onSelect={/**
                     * Filters the list by a check.
                     * @param issue - The check, or null for all findings.
                     */ (issue) => {
                      setSecurityIssue(issue);
                      setSelection(new Set());
                    }}
                  />
                )}
                <DataTable
                  key={`${selectedFile.id}:${securityView ? `security:${securityIssue ?? 'all'}` : tagView ? `tag:${tagView}` : dateView ?? folderId ?? 'all'}`}
                  label={securityView ? t('tableSecurity') : tagView ? t('tableTag', { tag: tagView }) : expiredView ? t('expiredEntries') : expiringView ? t('expiringEntries') : currentFolder ? t('tableFolder', { folder: currentFolder.name }) : t('tableAll')}
                  rows={tableEntries}
                  columns={visibleColumns}
                  searchActions={
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="outline" size="sm">
                          <Columns3Icon /> {t('columns')}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuLabel>{t('showColumns')}</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        {OPTIONAL_COLUMNS.map(/**
                         * Renders the toggle of one column.
                         * @param column - One optional column.
                         */ (column) => (
                          <DropdownMenuCheckboxItem
                            key={column}
                            checked={!hiddenColumns.has(column)}
                            onSelect={/**
                             * Keeps the menu open so several columns can be changed.
                             * @param event - The select event.
                             */ (event) => event.preventDefault()}
                            onCheckedChange={/**
                             * Shows or hides the column and remembers the choice in this browser.
                             * @param checked - Whether the column is shown.
                             */ (checked) => toggleColumn(column, checked === true)}
                          >
                            {ENTRY_COLUMNS.find(/**
                             * Finds the column label.
                             * @param item - One column.
                             */ (item) => item.id === column)?.label}
                          </DropdownMenuCheckboxItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  }
                  searchLabel={t('search')}
                  matches={entryMatches}
                  controller={tableController}
                  rowId={entryRowId}
                  activeRowId={focusedId}
                  emptyMessage={securityView ? t('emptySecurity') : tagView ? t('emptyTag') : expiredView ? t('emptyExpired') : expiringView ? t('emptyExpiring') : currentFolder ? t('emptyFolder') : t('emptyVault')}
                  browseFilter={browseFilter}
                  leadingHeader={canWrite ? renderSelectAll : undefined}
                  toolbar={canWrite ? renderSelectionBar : undefined}
                  renderRow={/**
                   * Renders entry metadata with an action to open its details.
                   * @param entry - The unlocked entry to display in the table and open from the row.
                   */ (entry) => (
                    <TableRow
                      key={entry.id}
                      data-state={selection.has(entry.id) ? 'selected' : undefined}
                      aria-current={focusedId === entry.id ? 'true' : undefined}
                      title={t('doubleClick')}
                      className={cn('cursor-default', focusedId === entry.id && 'bg-accent/60 hover:bg-accent/60')}
                      onClick={/**
                       * Marks the row, unless a button, link or checkbox in it was clicked.
                       * @param event - The click event.
                       */ (event) => {
                        if (!isInteractive(event.target)) setFocusedId(entry.id);
                      }}
                      onDoubleClick={/**
                       * Opens the entry, unless a button, link or checkbox in the row was double-clicked.
                       * @param event - The double-click event.
                       */ (event) => {
                        if (!isInteractive(event.target)) openEntry(entry);
                      }}
                    >
                      {canWrite && (
                        <TableCell className="w-10 ps-6 pe-0">
                          <Checkbox
                            aria-label={t('selectEntry', { title: entry.title })}
                            checked={selection.has(entry.id)}
                            disabled={busy !== null}
                            onCheckedChange={/**
                             * Adds the entry to or removes it from the selection.
                             * @param checked - The new checkbox state.
                             */ (checked) => setSelected([entry.id], checked === true)}
                          />
                        </TableCell>
                      )}
                      <TableCell className={canWrite ? 'py-2 ps-1' : 'py-2 ps-3'}>
                        <Button
                          variant="ghost"
                          className="group/title h-auto max-w-44 items-start gap-2 px-3 py-1.5 text-start sm:max-w-72"
                          title={t('openEntry', { title: entry.title })}
                          onClick={/** Opens the entry. */ () => openEntry(entry)}
                        >
                          <EntryIcon iconUrl={entry.iconUrl} url={entry.url} showFavicons={showFavicons} title={entry.title} />
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-primary underline-offset-4 group-hover/title:underline group-focus-visible/title:underline">{entry.title}</span>
                            <span className="flex min-w-0 items-center gap-1.5 text-xs font-normal text-muted-foreground">
                              {entry.expired && (
                                <Badge variant="destructive" className="h-4 shrink-0 px-1.5 text-[0.65rem]">{t('expired')}</Badge>
                              )}
                              {isExpiringSoon(entry, expiryWarningDays) && (
                                <Badge variant="outline" className={cn('h-4 shrink-0 px-1.5 text-[0.65rem]', ACCENTS.amber.badge)}>
                                  {entry.expiresInDays === 0 ? t('expiresToday') : entry.expiresInDays === 1 ? t('expiresTomorrow') : t('expiresInDays', { count: entry.expiresInDays ?? 0 })}
                                </Badge>
                              )}
                              {(entry.template || entry.isTemplate) && (
                                <Badge variant="outline" className="h-4 shrink-0 px-1.5 text-[0.65rem]">
                                  {entry.isTemplate ? t('template') : entry.template?.title}
                                </Badge>
                              )}
                              <span className="truncate">{entry.groupPath}</span>
                            </span>
                          </span>
                        </Button>
                        {entry.tags.length > 0 && (
                          <span className="flex max-w-44 flex-wrap gap-1 ps-13 pb-1 sm:max-w-72">
                            {entry.tags.slice(0, 3).map(/**
                             * Renders one tag as a filter button.
                             * @param tag - One tag of the entry.
                             */ (tag) => (
                              <Badge key={tag} asChild variant="outline" className={cn('h-4 px-1.5 text-[0.65rem]', accentFor(tag).badge)}>
                                <button type="button" title={t('showTagged', { tag })} onClick={/** Filters the list by this tag. */ () => showTag(tag)}>
                                  {tag}
                                </button>
                              </Badge>
                            ))}
                            {entry.tags.length > 3 && (
                              <span className="text-[0.65rem] text-muted-foreground" title={entry.tags.slice(3).join(', ')}>+{entry.tags.length - 3}</span>
                            )}
                          </span>
                        )}
                      </TableCell>
                      {showColumn('username') && (
                        <TableCell className="text-muted-foreground">
                          <span className="flex max-w-36 min-w-0 items-center gap-1 sm:max-w-56">
                            {entry.username && (
                              <CopyButton
                                label={t('copyUsernameOf', { title: entry.title })}
                                tooltip={t('copyUsername')}
                                shortcut={shortcutsOn ? 'u' : undefined}
                                getValue={/** Returns the username. */ () => entry.username}
                                onCopy={/**
                                 * Copies the username.
                                 * @param value - The username.
                                 */ (value) => copyValue(value, tMsg('labelUsername'))}
                              />
                            )}
                            <span className="truncate">{entry.username || '—'}</span>
                          </span>
                        </TableCell>
                      )}
                      {showColumn('password') && (
                        <TableCell className="hidden text-muted-foreground sm:table-cell">
                          <span className="flex items-center gap-1">
                            {entry.password && (
                              <CopyButton
                                label={t('copyPasswordOf', { title: entry.title })}
                                tooltip={t('copyPassword')}
                                shortcut={shortcutsOn ? 'p' : undefined}
                                getValue={/** Returns the password. */ () => entry.password}
                                onCopy={/**
                                 * Copies the password.
                                 * @param value - The password.
                                 */ (value) => copyValue(value, tMsg('labelPassword'))}
                              />
                            )}
                            <span className="font-mono tracking-wider">{entry.password ? '••••••••' : '—'}</span>
                            {passwordWarning(entry) && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span tabIndex={0} aria-label={passwordWarning(entry) ?? undefined} className="inline-flex rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                    <TriangleAlertIcon className="size-4 text-amber-600 dark:text-amber-400" />
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent>{passwordWarning(entry)}</TooltipContent>
                              </Tooltip>
                            )}
                          </span>
                        </TableCell>
                      )}
                      {showColumn('totp') && (
                        <TableCell className="hidden sm:table-cell">
                          <span className="flex items-center gap-1">
                            {entry.otp && parseOtpSecret(entry.otp) && (
                              <CopyButton
                                label={t('copyTotpOf', { title: entry.title })}
                                tooltip={t('copyTotp')}
                                shortcut={shortcutsOn ? 't' : undefined}
                                getValue={/** Calculates the current TOTP code at the moment of copying. */ async () => {
                                  const config = parseOtpSecret(entry.otp);
                                  if (!config) throw new Error(t('invalidTotp'));
                                  return (await totpCode(config)).code;
                                }}
                                onCopy={/**
                                 * Copies the TOTP code.
                                 * @param value - The current code.
                                 */ (value) => copyValue(value, tMsg('labelTotpCode'))}
                              />
                            )}
                            {entry.otp ? (
                              <CircleCheckIcon aria-label={t('totpConfigured')} className="size-4 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <CircleXIcon aria-label={t('noTotp')} className="size-4 text-muted-foreground/60" />
                            )}
                          </span>
                        </TableCell>
                      )}
                      {showColumn('modified') && (
                        <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">
                          <span title={entry.modified ? formatDateTime(entry.modified) : undefined}>{formatRelative(entry.modified, renderedAt)}</span>
                        </TableCell>
                      )}
                      {showColumn('website') && (
                        <TableCell className="hidden text-muted-foreground md:table-cell">
                          <span className="flex max-w-56 min-w-0 items-center gap-1">
                            {openableUrl(entry.url) && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button asChild variant="ghost" size="icon-sm" className="size-7 shrink-0 text-muted-foreground hover:text-foreground">
                                    <a
                                      href={openableUrl(entry.url) ?? undefined}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      aria-label={t('openWebsiteOf', { title: entry.title })}
                                    >
                                      <ExternalLinkIcon />
                                    </a>
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>{t('openWebsite')}</TooltipContent>
                              </Tooltip>
                            )}
                            <span className="truncate">{entry.url || '—'}</span>
                          </span>
                        </TableCell>
                      )}
                    </TableRow>
                  )}
                />
              </Card>

              <Sheet
                open={edits !== null}
                onOpenChange={/**
                 * Discards the entry draft when the sheet closes outside a save.
                 * @param open - The requested entry sheet visibility.
                 */ (open) => {
                  if (!open && busy !== 'save') {
                    setSelectedEntry(null);
                    setEdits(null);
                  }
                }}
              >
                {edits && (
                  <SheetContent ref={entrySheet} className="w-full gap-0 overflow-y-auto sm:max-w-xl">
                    <SheetHeader className="border-b p-6 pe-12">
                      <SheetTitle className="flex items-center gap-2 wrap-break-word">
                        {selectedEntry && <EntryIcon iconUrl={selectedEntry.iconUrl} url={selectedEntry.url} showFavicons={showFavicons} className="size-5" />}
                        {selectedEntry ? selectedEntry.title : draftTemplate ? tEntry('newFromTemplate', { template: draftTemplate.title }) : tEntry('newEntry')}
                      </SheetTitle>
                      <SheetDescription>
                        {editingTemplate
                          ? tEntry('templateHint')
                          : canWrite
                            ? tEntry('encryptHint')
                            : tEntry('readOnlyHint')}
                      </SheetDescription>
                      {selectedEntry && (
                        <p className="text-xs text-muted-foreground">
                          {tEntry('createdModified', {
                            created: selectedEntry.created ? formatDateTime(selectedEntry.created) : tEntry('unknown'),
                            modified: selectedEntry.modified ? formatDateTime(selectedEntry.modified) : tEntry('unknown')
                          })}
                        </p>
                      )}
                    </SheetHeader>
                    <Tabs
                      value={selectedEntry ? sheetTab : 'details'}
                      onValueChange={/**
                       * Switches between the entry details and its history.
                       * @param value - The chosen tab.
                       */ (value) => setSheetTab(value === 'history' ? 'history' : 'details')}
                      className="gap-0"
                    >
                    {message && (
                      <Alert variant={message.kind === 'error' ? 'destructive' : 'default'} className="mx-6 mt-4 w-auto">
                        <AlertDescription>{message.text}</AlertDescription>
                      </Alert>
                    )}
                    {selectedEntry && (
                      <TabsList className="mx-6 mt-4">
                        <TabsTrigger value="details">{tEntry('details')}</TabsTrigger>
                        <TabsTrigger value="history">{tEntry('history', { count: selectedEntry.entry.history.length })}</TabsTrigger>
                      </TabsList>
                    )}
                    <TabsContent value="details">
                    <form ref={entryForm} className="grid gap-5 p-6" onSubmit={handleSave}>
                      <FieldGroup className="gap-4">
                        <Field>
                          <FieldLabel htmlFor="entry-title">{tEntry('title')}</FieldLabel>
                          <Input
                            id="entry-title"
                            value={edits.title}
                            readOnly={!canEditEntry || busy === 'save'}
                            onChange={/**
                             * Updates the draft entry title.
                             * @param event - The entry title input change event.
                             */ (event) => setEdits({ ...edits, title: event.target.value })}
                          />
                        </Field>
                        {showStandard('UserName', edits.username) && (
                          <Field>
                            <FieldLabel htmlFor="entry-username">{tEntry('username')}</FieldLabel>
                            <Input
                              id="entry-username"
                              value={edits.username}
                              readOnly={!canEditEntry || busy === 'save'}
                              onChange={/**
                               * Updates the draft entry username.
                               * @param event - The entry username input change event.
                               */ (event) => setEdits({ ...edits, username: event.target.value })}
                            />
                          </Field>
                        )}
                        {showStandard('Password', edits.password) && (
                          <Field>
                            <FieldLabel htmlFor="entry-password">{tEntry('password')}</FieldLabel>
                            <div className="flex gap-2">
                              <Input
                                id="entry-password"
                                type={showPassword ? 'text' : 'password'}
                                autoComplete="off"
                                className="font-mono"
                                value={edits.password}
                                readOnly={!canEditEntry || busy === 'save'}
                                onChange={/**
                                 * Updates the draft entry password.
                                 * @param event - The entry password input change event.
                                 */ (event) => setEdits({ ...edits, password: event.target.value })}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                aria-label={showPassword ? tEntry('hidePassword') : tEntry('showPassword')}
                                title={showPassword ? tEntry('hidePassword') : tEntry('showPassword')}
                                onClick={/** Shows or hides the password. */ () => setShowPassword(!showPassword)}
                              >
                                {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                              </Button>
                              {canEditEntry && (
                                <PasswordGenerator
                                  disabled={busy === 'save'}
                                  onUse={/**
                                   * Puts the generated password into the draft and shows it once.
                                   * @param password - The generated password.
                                   */ (password) => {
                                    setEdits({ ...edits, password });
                                    setShowPassword(true);
                                  }}
                                />
                              )}
                            </div>
                          </Field>
                        )}
                        {showStandard('URL', edits.url) && (
                          <Field>
                            <FieldLabel htmlFor="entry-url">{tEntry('website')}</FieldLabel>
                            <div className="flex gap-2">
                              <Input
                                id="entry-url"
                                value={edits.url}
                                readOnly={!canEditEntry || busy === 'save'}
                                onChange={/**
                                 * Updates the draft website URL.
                                 * @param event - The website URL input change event.
                                 */ (event) => setEdits({ ...edits, url: event.target.value })}
                              />
                              {showFavicons && canEditEntry && selectedEntry && faviconUrl(edits.url) && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="icon"
                                      aria-label={tEntry('saveIcon')}
                                      disabled={busy !== null}
                                      onClick={/** Downloads the website icon and stores it in the vault. */ () => void saveWebsiteIcon()}
                                    >
                                      <ImageDownIcon className={busy === 'icon' ? 'animate-pulse' : undefined} />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent className="max-w-64">
                                    {tEntry('saveIconHint', { host: new URL(faviconUrl(edits.url) ?? 'https://example.com').hostname })}
                                  </TooltipContent>
                                </Tooltip>
                              )}
                              {openableUrl(edits.url) && (
                                <Button asChild variant="outline" size="icon">
                                  <a href={openableUrl(edits.url) ?? undefined} target="_blank" rel="noopener noreferrer" aria-label={tEntry('openWebsite')} title={tEntry('openWebsite')}>
                                    <ExternalLinkIcon />
                                  </a>
                                </Button>
                              )}
                            </div>
                          </Field>
                        )}
                        {showStandard('Notes', edits.notes) && (
                          <Field>
                            <FieldLabel htmlFor="entry-notes">{tEntry('notes')}</FieldLabel>
                            <Textarea
                              id="entry-notes"
                              value={edits.notes}
                              readOnly={!canEditEntry || busy === 'save'}
                              onChange={/**
                               * Updates the draft notes.
                               * @param event - The entry notes input change event.
                               */ (event) => setEdits({ ...edits, notes: event.target.value })}
                            />
                          </Field>
                        )}
                        <Field>
                          <FieldLabel htmlFor="entry-tags">{tEntry('tags')}</FieldLabel>
                          <TagInput
                            id="entry-tags"
                            tags={edits.tags ?? []}
                            suggestions={vaultTags.map(/**
                             * Selects the tag name.
                             * @param item - One tag of the vault.
                             */ (item) => item.tag)}
                            canWrite={canEditEntry && busy !== 'save'}
                            onChange={/**
                             * Updates the tags in the draft.
                             * @param tags - The new list of tags.
                             */ (tags) => setEdits({ ...edits, tags })}
                          />
                        </Field>
                        {showStandard('otp', edits.otp) && (
                          <Field>
                            <FieldLabel htmlFor="entry-otp">{tEntry('totpSecret')}</FieldLabel>
                            <Input
                              id="entry-otp"
                              type="password"
                              autoComplete="off"
                              value={edits.otp}
                              readOnly={!canEditEntry || busy === 'save'}
                              onChange={/**
                               * Updates the draft TOTP secret or provisioning URI.
                               * @param event - The TOTP field change event containing a secret or provisioning URI.
                               */ (event) => setEdits({ ...edits, otp: event.target.value })}
                              aria-describedby="otp-help"
                            />
                            <FieldDescription id="otp-help">{tEntry('totpHelp')}</FieldDescription>
                          </Field>
                        )}
                      </FieldGroup>
                      {totp && (
                        <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/40 p-3">
                          <span className="font-mono text-lg tracking-widest">{totp.code}</span>
                          <Badge variant="secondary">{totp.secondsLeft}s</Badge>
                          <Button
                            variant="outline"
                            size="sm"
                            className="ms-auto"
                            type="button"
                            onClick={/** Copies the current TOTP code to the clipboard. */ () => void copyValue(totp.code, tMsg('labelTotpCode'))}
                          >
                            <CopyIcon /> {tEntry('copyCode')}
                          </Button>
                          {otpUri && (
                            <Button
                              variant="outline"
                              size="sm"
                              type="button"
                              title={tEntry('copyUriHint')}
                              onClick={/** Copies the provisioning URI without displaying its secret. */ () => void copyValue(otpUri, tMsg('labelTotpUri'))}
                            >
                              <CopyIcon /> {tEntry('copyUri')}
                            </Button>
                          )}
                        </div>
                      )}
                      {draftTemplate && !showAllFields && STANDARD_INPUTS.some(/**
                       * Checks whether a standard field is hidden by the template.
                       * @param item - One standard input.
                       */ (item) => !showStandard(item.key, edits[item.draft])) && (
                        <Button type="button" variant="link" size="sm" className="justify-self-start px-0" onClick={/** Shows the standard fields the template hides. */ () => setShowAllFields(true)}>
                          {tEntry('showAllFields')}
                        </Button>
                      )}
                      <EntryFields
                        key={selectedEntry?.id ?? `new:${edits.templateId ?? ''}`}
                        fields={edits.customFields ?? []}
                        template={draftTemplate}
                        canWrite={canEditEntry}
                        disabled={busy === 'save'}
                        onChange={/**
                         * Updates the custom fields in the draft.
                         * @param customFields - The complete new list of custom fields.
                         */ (customFields) => setEdits({ ...edits, customFields })}
                        onCopy={/**
                         * Copies a custom field value.
                         * @param value - The value to copy.
                         * @param label - The field label for the status message.
                         */ (value, label) => void copyValue(value, label)}
                      />
                      <Field>
                        <FieldLabel htmlFor="entry-expires">{tEntry('expires')}</FieldLabel>
                        <Input
                          id="entry-expires"
                          type="date"
                          className="max-w-48"
                          value={edits.expires ?? ''}
                          readOnly={!canEditEntry || busy === 'save'}
                          onChange={/**
                           * Updates the draft expiry date; an empty value means the entry does not expire.
                           * @param event - The date input change event.
                           */ (event) => setEdits({ ...edits, expires: event.target.value })}
                          aria-describedby="expires-help"
                        />
                        {canEditEntry && (
                          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={tEntry('expiresQuick')}>
                            <span className="text-xs text-muted-foreground">{tEntry('expiresQuick')}</span>
                            {[1, 3, 6, 12].map(/**
                             * Shows one quick choice.
                             * @param months - Months from today.
                             */ (months) => (
                              <Button
                                key={months}
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                disabled={busy === 'save'}
                                onClick={/** Sets the expiry date this many months ahead. */ () => setEdits({ ...edits, expires: expiryInMonths(months, new Date()) })}
                              >
                                {tEntry('inMonths', { count: months })}
                              </Button>
                            ))}
                          </div>
                        )}
                        <FieldDescription id="expires-help">{tEntry('expiresHelp')}</FieldDescription>
                      </Field>
                      <EntryAttachments
                        draft={edits.attachments}
                        canWrite={canEditEntry}
                        disabled={busy === 'save'}
                        onChange={/**
                         * Updates only the attachments in the open draft.
                         * @param attachments - The updated attachment list for the current entry.
                         */ (attachments) => {
                          setMessage(null);
                          setEdits({ ...edits, attachments });
                        }}
                        onError={/**
                         * Reports an attachment validation failure inside the entry editor.
                         * @param text - The reason the selected file could not be attached.
                         */ (text) => setMessage({ kind: 'error', text })}
                      />
                      <Separator />
                      <div className="flex flex-wrap gap-2">
                        {canEditEntry && (
                          <Button type="submit" disabled={busy === 'save'}>
                            {busy === 'save' ? tEntry('saving') : selectedEntry ? tEntry('saveEntry') : tEntry('createEntry')}
                          </Button>
                        )}
                        {canEditEntry && selectedEntry && sharePolicy?.enabled && selectedFile && !sharePolicy.blockedVaultIds.includes(selectedFile.id) && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy === 'save'}
                            onClick={/** Opens the share dialog for the open entry. */ () => {
                              setSharing(true);
                              void shareApi.policy().then(setSharePolicy, /** Keeps the known rules. */ () => undefined);
                            }}
                          >
                            <Share2Icon /> {tShare('share')}
                          </Button>
                        )}
                        {canEditEntry && selectedEntry && (
                          <Button
                            type="button"
                            variant="destructive"
                            disabled={busy === 'save'}
                            onClick={/** Asks to delete the open entry. */ () => requestDelete([selectedEntry.id], true)}
                          >
                            <Trash2Icon /> {tEntry('delete')}
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          disabled={!edits.username}
                          onClick={/** Copies the draft username to the clipboard. */ () => void copyValue(edits.username, tMsg('labelUsername'))}
                        >
                          <CopyIcon /> {tEntry('copyUsername')}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          disabled={!edits.password}
                          onClick={/** Copies the draft password to the clipboard. */ () => void copyValue(edits.password, tMsg('labelPassword'))}
                        >
                          <CopyIcon /> {tEntry('copyPassword')}
                        </Button>
                      </div>
                    </form>
                    </TabsContent>
                    {selectedEntry && db && (
                      <TabsContent value="history" className="p-6">
                        <EntryHistory
                          key={`${selectedEntry.id}:${selectedEntry.entry.history.length}`}
                          entry={selectedEntry.entry}
                          maxVersions={db.meta.historyMaxItems}
                          canWrite={canEditEntry}
                          busy={busy === 'save'}
                          onRestore={/**
                           * Restores a version.
                           * @param index - The version's index in the history.
                           */ (index) => changeVersion('restore', index)}
                          onDelete={/**
                           * Deletes a version.
                           * @param index - The version's index in the history.
                           */ (index) => changeVersion('delete', index)}
                          onCopy={/**
                           * Copies a value of an old version.
                           * @param value - The value to copy.
                           * @param label - The field name for the status message.
                           */ (value, label) => void copyValue(value, label)}
                        />
                      </TabsContent>
                    )}
                    </Tabs>
                  </SheetContent>
                )}
              </Sheet>
              <FolderNameDialog
                request={folderRequest}
                busy={busy === 'save'}
                validate={validateFolderName}
                onSubmit={/**
                 * Saves the new or renamed folder.
                 * @param request - The folder being created or renamed.
                 * @param name - The validated name.
                 */ (request, name) => void submitFolderName(request, name)}
                onClose={/** Closes the folder name dialog. */ () => setFolderRequest(null)}
              />
              <DeleteFolderDialog
                folder={folderToDelete}
                busy={busy === 'save'}
                onConfirm={/**
                 * Deletes the confirmed folder.
                 * @param folder - The empty folder to delete.
                 */ (folder) => void confirmDeleteFolder(folder)}
                onClose={/** Closes the delete confirmation. */ () => setFolderToDelete(null)}
              />
              {sharePolicy && selectedFile && (
                <ShareDialog
                  open={sharing && selectedEntry !== null}
                  onOpenChange={setSharing}
                  entry={selectedEntry}
                  vaultFileId={selectedFile.id}
                  policy={sharePolicy}
                  onCopy={/**
                   * Copies the link like other values.
                   * @param value - The link.
                   */ (value) => copyValue(value, tShare('link'))}
                />
              )}
              <CommandPalette
                open={palette}
                onOpenChange={setPalette}
                entries={regularEntries}
                folders={folders}
                actions={paletteActions}
                showFavicons={showFavicons}
                onOpenEntry={/**
                 * Opens the chosen entry and marks it in the list.
                 * @param entry - The entry.
                 */ (entry) => openEntry(entry)}
                onOpenFolder={openFolderView}
              />
              <ImportDialog
                open={transfer === 'import' && canWrite}
                existing={regularEntries}
                currentFolder={currentFolder}
                busy={busy === 'save'}
                onImport={importEntries}
                onClose={/** Closes the import dialog. */ () => setTransfer(null)}
              />
              <ExportDialog
                open={transfer === 'export'}
                db={db}
                vaultName={selectedFile.name}
                currentFolder={currentFolder}
                onExported={/**
                 * Closes the dialog and reports the download.
                 * @param count - The number of exported entries.
                 * @param file - The suggested file name.
                 */ (count, file) => {
                  setTransfer(null);
                  setMessage({ kind: 'notice', text: tMsg('exported', { count, file }) });
                }}
                onClose={/** Closes the export dialog. */ () => setTransfer(null)}
              />
              <MoveEntriesDialog
                open={moving}
                folders={folders}
                count={selection.size}
                sourceFolderIds={selectedFolderIds}
                busy={busy === 'save'}
                onMove={/**
                 * Moves the selection to the chosen folder.
                 * @param targetId - The destination folder.
                 */ (targetId) => void moveSelection(targetId)}
                onClose={/** Closes the move dialog. */ () => setMoving(false)}
              />
              <TagsDialog
                open={tagging}
                count={selection.size}
                vaultTags={vaultTags.map(/**
                 * Selects the tag name.
                 * @param item - One tag of the vault.
                 */ (item) => item.tag)}
                selectionTags={listTags(entries.filter(/**
                 * Keeps the selected entries.
                 * @param entry - One entry of the vault.
                 */ (entry) => selection.has(entry.id)))}
                busy={busy === 'save'}
                onApply={/**
                 * Applies the tag changes to the selection.
                 * @param add - Tags to add.
                 * @param remove - Tags to remove.
                 */ (add, remove) => void applySelectionTags(add, remove)}
                onClose={/** Closes the tags dialog. */ () => setTagging(false)}
              />
              <AlertDialog open={deleteRequest !== null} onOpenChange={/**
               * Closes the confirmation unless a save is running.
               * @param open - The requested dialog state.
               */ (open) => {
                if (!open && busy !== 'save') setDeleteRequest(null);
              }}>
                {deleteRequest && (
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>
                        {t(deleteRequest.permanent ? 'deletePermanentTitle' : 'recycleTitle', { count: deleteRequest.ids.length })}
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {deleteRequest.permanent
                          ? t('deletePermanentText')
                          : t('recycleText')}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel disabled={busy === 'save'}>{t('cancel')}</AlertDialogCancel>
                      <AlertDialogAction
                        variant="destructive"
                        disabled={busy === 'save'}
                        onClick={/**
                         * Deletes the entries and keeps the dialog open until the save finishes.
                         * @param event - The click event, prevented so the dialog does not close early.
                         */ (event) => {
                          event.preventDefault();
                          void confirmDelete();
                        }}
                      >
                        {busy === 'save' ? t('deleting') : deleteRequest.permanent ? t('deletePermanent') : t('moveToBin')}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                )}
              </AlertDialog>
              <AlertDialog open={confirmEmptyBin} onOpenChange={/**
               * Closes the confirmation unless a save is running.
               * @param open - The requested dialog state.
               */ (open) => {
                if (!open && busy !== 'save') setConfirmEmptyBin(false);
              }}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t('emptyBinTitle')}</AlertDialogTitle>
                    <AlertDialogDescription>
                      {t('emptyBinText')}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={busy === 'save'}>{t('cancel')}</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      disabled={busy === 'save'}
                      onClick={/**
                       * Empties the recycle bin and keeps the dialog open until the save finishes.
                       * @param event - The click event, prevented so the dialog does not close early.
                       */ (event) => {
                        event.preventDefault();
                        void confirmEmptyRecycleBin();
                      }}
                    >
                      {busy === 'save' ? t('deleting') : t('emptyBin')}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          )}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

/**
 * Renders vault navigation, the open vault's folder tree and the signed-in account's profile action.
 * @param props - The shortcut hint, the available files, active and unlocked file IDs, disabled state, selection callback, folder tree, signed-in account, and profile control.
 */
function VaultNavigation({
  shortcutHint,
  files,
  selectedId,
  openId,
  disabled,
  onSelect,
  folderTree,
  user,
  profile,
  update
}: {
  /** The hint that opens the shortcut overview, or null when the shortcuts are off. */
  shortcutHint: ReactNode;
  files: VaultFile[];
  selectedId: string | null;
  /** The vault that is currently unlocked; it is highlighted in green with an open lock. */
  openId: string | null;
  disabled: boolean;
  folderTree: ReactNode;
  onSelect: (file: VaultFile) => void;
  user: Pick<User, 'username' | 'email'>;
  profile: ReactNode;
  /** The newest version when an update is available, for the dot on the version badge. */
  update: string | null;
}) {
  const { setOpenMobile } = useSidebar();
  const tSidebar = useT(sidebarText);
  return (
    <Sidebar variant="inset">
      <SidebarHeader className="h-14 shrink-0 justify-center border-b px-5 py-0">
        <div className="flex items-center gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-gradient text-white shadow-sm">
            <KeyRoundIcon className="size-4" />
          </span>
          <div>
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              KeePort <VersionBadge update={update} />
            </p>
            <p className="text-xs text-muted-foreground">{tSidebar('personalVault')}</p>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>{tSidebar('sharedVaults')}</SidebarGroupLabel>
          {!files.length && <p className="px-2 py-1 text-sm text-muted-foreground">{tSidebar('noFiles')}</p>}
          <SidebarMenu>
            {files.map(/**
             * Renders a sidebar item for each accessible vault file.
             * @param file - The accessible vault to render as a navigation item.
             */ (file) => (
              <SidebarMenuItem key={file.id}>
                <SidebarMenuButton
                  type="button"
                  isActive={file.id === selectedId}
                  aria-current={file.id === selectedId ? 'true' : undefined}
                  disabled={disabled}
                  title={file.id === openId ? tSidebar('unlockedTitle', { name: file.name }) : file.name}
                  className={file.id === openId
                    ? 'bg-emerald-500/10 font-medium text-emerald-700 ring-1 ring-emerald-500/40 hover:bg-emerald-500/15 hover:text-emerald-800 data-active:bg-emerald-500/10 data-active:text-emerald-700 dark:text-emerald-300 dark:hover:text-emerald-200 dark:data-active:text-emerald-300'
                    : undefined}
                  onClick={/** Selects the vault only when it is not already active. */ () => {
                    if (file.id !== selectedId) onSelect(file);
                    setOpenMobile(false);
                  }}
                >
                  {file.id === openId ? <LockKeyholeOpenIcon /> : <DatabaseIcon />}
                  <span>
                    {file.name}
                    {file.id === openId && <span className="sr-only"> {tSidebar('unlockedSuffix')}</span>}
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
        {folderTree && (
          <>
            <SidebarSeparator className="mx-2" />
            {folderTree}
          </>
        )}
      </SidebarContent>
      {shortcutHint && <div className="px-3 pb-1">{shortcutHint}</div>}
      <SidebarFooter className="gap-3 border-t px-4 py-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldCheckIcon className="size-4 shrink-0" /> {tSidebar('decryptionLocal')}
        </div>
        <div className="flex min-w-0 items-center gap-2.5">
          <Avatar aria-hidden="true">
            <AvatarFallback className="bg-primary font-medium text-primary-foreground">
              {user.username.charAt(0).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold" title={user.username}>
              {user.username}
            </p>
            {user.email && (
              <p className="truncate text-xs text-muted-foreground" title={user.email}>
                {user.email}
              </p>
            )}
          </div>
        </div>
        <SidebarMenu>
          <SidebarMenuItem>{profile}</SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
