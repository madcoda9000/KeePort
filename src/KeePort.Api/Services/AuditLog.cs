using System.Collections.Concurrent;
using System.Text.RegularExpressions;
using KeePort.Api.Data;
using KeePort.Api.Logging;
using KeePort.Api.Security;
using Microsoft.AspNetCore.Http;

namespace KeePort.Api.Services;

/// <summary>The action tags of the audit log, grouped by category. Tags never change once released.</summary>
public static class AuditActions
{
    public const string LoginSucceeded = nameof(LoginSucceeded);
    public const string LoginFailed = nameof(LoginFailed);
    public const string Logout = nameof(Logout);
    public const string SetupCompleted = nameof(SetupCompleted);
    public const string SetupFailed = nameof(SetupFailed);

    public const string PasswordChanged = nameof(PasswordChanged);
    public const string EmailChanged = nameof(EmailChanged);
    public const string SettingsChanged = nameof(SettingsChanged);

    public const string UserCreated = nameof(UserCreated);
    public const string UserRoleChanged = nameof(UserRoleChanged);
    public const string UserDisabled = nameof(UserDisabled);
    public const string UserEnabled = nameof(UserEnabled);
    public const string UserPasswordReset = nameof(UserPasswordReset);
    public const string UserDeleted = nameof(UserDeleted);

    public const string VaultUploaded = nameof(VaultUploaded);
    public const string VaultRenamed = nameof(VaultRenamed);
    public const string VaultDeleted = nameof(VaultDeleted);
    public const string VaultRestored = nameof(VaultRestored);
    public const string VaultPermissionsChanged = nameof(VaultPermissionsChanged);
    public const string VaultSaved = nameof(VaultSaved);
    public const string VaultConflictCopy = nameof(VaultConflictCopy);
    public const string VaultDownloaded = nameof(VaultDownloaded);
    public const string VaultVersionRestored = nameof(VaultVersionRestored);

    public const string AppPasswordCreated = nameof(AppPasswordCreated);
    public const string AppPasswordRevoked = nameof(AppPasswordRevoked);

    public const string RateLimitsChanged = nameof(RateLimitsChanged);
    public const string EmailSettingsChanged = nameof(EmailSettingsChanged);
    public const string TestEmailSent = nameof(TestEmailSent);
    public const string InvitationSent = nameof(InvitationSent);
    public const string InvitationAccepted = nameof(InvitationAccepted);
    public const string PasswordResetRequested = nameof(PasswordResetRequested);
    public const string PasswordResetCompleted = nameof(PasswordResetCompleted);
    public const string EmailVerified = nameof(EmailVerified);
    public const string AuditRetentionChanged = nameof(AuditRetentionChanged);
    public const string VersionSettingsChanged = nameof(VersionSettingsChanged);
    public const string UpdateSettingsChanged = nameof(UpdateSettingsChanged);
    public const string MfaEnabled = nameof(MfaEnabled);
    public const string MfaDisabled = nameof(MfaDisabled);
    public const string MfaRecoveryCodesCreated = nameof(MfaRecoveryCodesCreated);
    public const string MfaReset = nameof(MfaReset);
    public const string MfaSettingsChanged = nameof(MfaSettingsChanged);
    public const string PasskeyAdded = nameof(PasskeyAdded);
    public const string PasskeyRemoved = nameof(PasskeyRemoved);

    public const string ShareCreated = nameof(ShareCreated);
    public const string ShareSent = nameof(ShareSent);
    public const string ShareViewed = nameof(ShareViewed);
    public const string ShareRevoked = nameof(ShareRevoked);
    public const string ShareSettingsChanged = nameof(ShareSettingsChanged);

    public const string BackupCreated = nameof(BackupCreated);
    public const string BackupFailed = nameof(BackupFailed);
    public const string BackupVerified = nameof(BackupVerified);
    public const string BackupDeleted = nameof(BackupDeleted);
    public const string BackupDownloaded = nameof(BackupDownloaded);
    public const string BackupUploaded = nameof(BackupUploaded);
    public const string BackupSettingsChanged = nameof(BackupSettingsChanged);
    public const string RestorePreviewed = nameof(RestorePreviewed);
    public const string RestoreStarted = nameof(RestoreStarted);
    public const string RestoreCompleted = nameof(RestoreCompleted);
    public const string RestoreFailed = nameof(RestoreFailed);

    /// <summary>Every known tag with its category, in the order shown in the admin console's filter.</summary>
    public static readonly IReadOnlyList<AuditActionDto> All =
    [
        new(LoginSucceeded, "auth"), new(LoginFailed, "auth"), new(Logout, "auth"), new(SetupCompleted, "auth"), new(SetupFailed, "auth"),
        new(InvitationAccepted, "auth"), new(PasswordResetRequested, "auth"), new(PasswordResetCompleted, "auth"),
        new(PasswordChanged, "account"), new(EmailChanged, "account"), new(SettingsChanged, "account"), new(EmailVerified, "account"),
        new(MfaEnabled, "account"), new(MfaDisabled, "account"), new(MfaRecoveryCodesCreated, "account"),
        new(PasskeyAdded, "account"), new(PasskeyRemoved, "account"),
        new(UserCreated, "user"), new(UserRoleChanged, "user"), new(UserDisabled, "user"), new(UserEnabled, "user"),
        new(UserPasswordReset, "user"), new(UserDeleted, "user"), new(InvitationSent, "user"), new(MfaReset, "user"),
        new(VaultUploaded, "vault"), new(VaultRenamed, "vault"), new(VaultDeleted, "vault"), new(VaultRestored, "vault"),
        new(VaultPermissionsChanged, "vault"), new(VaultSaved, "vault"), new(VaultConflictCopy, "vault"), new(VaultDownloaded, "vault"),
        new(VaultVersionRestored, "vault"),
        new(AppPasswordCreated, "webdav"), new(AppPasswordRevoked, "webdav"),
        new(RateLimitsChanged, "settings"), new(AuditRetentionChanged, "settings"), new(VersionSettingsChanged, "settings"), new(UpdateSettingsChanged, "settings"),
        new(EmailSettingsChanged, "settings"), new(TestEmailSent, "settings"), new(MfaSettingsChanged, "settings"),
        new(ShareCreated, "share"), new(ShareSent, "share"), new(ShareViewed, "share"), new(ShareRevoked, "share"), new(ShareSettingsChanged, "share"),
        new(BackupCreated, "backup"), new(BackupFailed, "backup"), new(BackupVerified, "backup"), new(BackupDeleted, "backup"),
        new(BackupDownloaded, "backup"), new(BackupUploaded, "backup"), new(BackupSettingsChanged, "backup"),
        new(RestorePreviewed, "backup"), new(RestoreStarted, "backup"), new(RestoreCompleted, "backup"), new(RestoreFailed, "backup")
    ];

    private static readonly Dictionary<string, string> Categories = All.ToDictionary(/* Tag. */ a => a.Action, /* Category. */ a => a.Category);

    /// <summary>Whether a tag is known.</summary>
    /// <param name="action">The action tag.</param>
    public static bool IsKnown(string action) => Categories.ContainsKey(action);

    /// <summary>Returns the category of a known tag.</summary>
    /// <param name="action">The action tag.</param>
    /// <exception cref="ArgumentException">The tag is not in <see cref="All"/>.</exception>
    public static string CategoryOf(string action)
        => Categories.TryGetValue(action, out var category) ? category : throw new ArgumentException($"Unknown audit action '{action}'.", nameof(action));
}

/// <summary>
/// Writes audit log entries. Recording never changes the outcome of the action it describes: a failure to write is
/// reported in the container log and otherwise ignored. Entries never contain passwords, tokens or vault content.
/// Every entry also goes to the container log as one short line, with e-mail addresses left out.
/// </summary>
public sealed partial class AuditLog
{
    /// <summary>Actions that go to the container log as a warning even when they succeed, because they change access.</summary>
    private static readonly HashSet<string> Notable = new(StringComparer.Ordinal)
    {
        AuditActions.SetupCompleted, AuditActions.UserDeleted, AuditActions.UserRoleChanged, AuditActions.UserDisabled,
        AuditActions.UserPasswordReset, AuditActions.MfaReset, AuditActions.MfaDisabled, AuditActions.MfaSettingsChanged,
        AuditActions.RateLimitsChanged, AuditActions.VaultDeleted, AuditActions.RestoreStarted, AuditActions.RestoreCompleted
    };

    private readonly ILoggerFactory? _loggers;
    private readonly ConcurrentDictionary<string, ILogger> _mirrors = new(StringComparer.Ordinal);

    private const int MaxTextLength = 200;
    private const int MaxUserAgentLength = 300;

    private readonly KeePortDb _db;
    private readonly ILogger<AuditLog> _logger;
    private int _retentionDays;

    /// <summary>Creates the audit log and reads the configured retention.</summary>
    /// <param name="db">The SQLite store for KeePort metadata.</param>
    /// <param name="logger">The container log for write failures.</param>
    /// <param name="loggers">Creates the container loggers for the entries; null writes no lines (container commands).</param>
    public AuditLog(KeePortDb db, ILogger<AuditLog> logger, ILoggerFactory? loggers = null)
    {
        _db = db;
        _logger = logger;
        _loggers = loggers;
        _retentionDays = db.GetAuditRetentionDays();
    }

    /// <summary>The number of days entries are kept.</summary>
    public int RetentionDays => _retentionDays;

    /// <summary>Changes how many days entries are kept and removes older entries.</summary>
    /// <param name="days">Days to keep entries.</param>
    public void SetRetentionDays(int days)
    {
        _db.SetAuditRetentionDays(days);
        _retentionDays = days;
    }

    /// <summary>Records one event. The acting account defaults to the signed-in account of the request.</summary>
    /// <param name="context">The request that caused the event, for account, IP address and browser; null for the system.</param>
    /// <param name="action">One of the <see cref="AuditActions"/> tags.</param>
    /// <param name="success">Whether the action succeeded.</param>
    /// <param name="actor">The acting account, when it differs from the signed-in account (e.g. at sign-in).</param>
    /// <param name="actorName">The name to record when no account exists, e.g. the name typed at a failed sign-in.</param>
    /// <param name="targetType">The kind of object acted on: user, vault, appPassword or settings.</param>
    /// <param name="targetId">The ID of the object acted on.</param>
    /// <param name="targetName">The name of the object acted on.</param>
    /// <param name="details">A short, secret-free description.</param>
    public void Record(
        HttpContext? context,
        string action,
        bool success = true,
        UserRecord? actor = null,
        string? actorName = null,
        string? targetType = null,
        string? targetId = null,
        string? targetName = null,
        string? details = null)
    {
        string? ip = null;
        try
        {
            actor ??= context is null ? null : ApiAuth.GetUser(context);
            ip = context is null ? null : ClientIp.Format(context.Connection.RemoteIpAddress);
            var userAgent = context?.Request.Headers.UserAgent.ToString();
            _db.AddAuditEntry(new AuditEntryDto(
                0,
                DateTimeOffset.UtcNow,
                AuditActions.CategoryOf(action),
                action,
                success,
                actor?.Id,
                Shorten(actor?.Username ?? actorName, MaxTextLength),
                targetType,
                targetId,
                Shorten(targetName, MaxTextLength),
                Shorten(details, MaxTextLength * 2),
                ip,
                string.IsNullOrWhiteSpace(userAgent) ? null : Shorten(userAgent, MaxUserAgentLength)),
                _retentionDays);
        }
        catch (Exception ex) when (ex is Microsoft.Data.Sqlite.SqliteException or IOException or InvalidOperationException or ArgumentException)
        {
            _logger.LogWarning(ex, "Could not write audit log entry {Action}.", action);
        }
        Mirror(action, success, actor?.Username ?? actorName, targetType, targetName, details, ip);
    }

    /// <summary>
    /// Writes the entry to the container log as one line, e.g.
    /// <c>LoginFailed: by bob, session Admin console, Wrong password, from 192.168.2.50</c>. Failures and the
    /// <see cref="Notable"/> actions are warnings. Values are cleaned of line breaks, and e-mail addresses are replaced.
    /// </summary>
    /// <param name="action">The action tag.</param>
    /// <param name="success">Whether the action succeeded.</param>
    /// <param name="actor">The acting account's name.</param>
    /// <param name="targetType">The kind of object acted on.</param>
    /// <param name="targetName">The name of the object acted on.</param>
    /// <param name="details">The secret-free description.</param>
    /// <param name="ip">The client's IP address.</param>
    private void Mirror(string action, bool success, string? actor, string? targetType, string? targetName, string? details, string? ip)
    {
        if (_loggers is null || !AuditActions.IsKnown(action))
        {
            return;
        }
        var logger = _mirrors.GetOrAdd(AuditActions.CategoryOf(action), /* Creates the logger of an audit area once. */ category => _loggers.CreateLogger(LogAreas.ForAudit(category)));
        var parts = new List<string>(4);
        if (!string.IsNullOrWhiteSpace(actor))
        {
            parts.Add("by " + ForLog(actor));
        }
        if (!string.IsNullOrWhiteSpace(targetName))
        {
            parts.Add(string.IsNullOrEmpty(targetType) ? ForLog(targetName) : $"{targetType} {ForLog(targetName)}");
        }
        if (!string.IsNullOrWhiteSpace(details))
        {
            parts.Add(ForLog(details));
        }
        if (ip is not null)
        {
            parts.Add("from " + ip);
        }
        var level = !success || Notable.Contains(action) ? LogLevel.Warning : LogLevel.Information;
        var result = success || action.EndsWith("Failed", StringComparison.Ordinal) ? string.Empty : " (failed)";
        logger.Log(level, "{Action}{Result}: {Entry}", action, result, string.Join(", ", parts));
    }

    /// <summary>Shortens a value for the container log, replaces e-mail addresses and escapes control characters.</summary>
    /// <param name="value">The value.</param>
    /// <returns>The value as it may appear in the log.</returns>
    public static string ForLog(string value)
        => LogText.Clean(EmailPattern().Replace(Shorten(value, MaxTextLength * 2)!, "<e-mail>"))!;

    /// <summary>Matches e-mail addresses, which stay in the audit log but not in the container log.</summary>
    [GeneratedRegex(@"[^\s@,;:<>()\[\]""']+@[^\s@,;:<>()\[\]""']+\.[A-Za-z]{2,}")]
    private static partial Regex EmailPattern();

    /// <summary>Cuts a text to a maximum length, keeping null as null.</summary>
    /// <param name="text">The text to shorten.</param>
    /// <param name="maxLength">The maximum number of characters.</param>
    private static string? Shorten(string? text, int maxLength)
    {
        if (text is null)
        {
            return null;
        }
        var trimmed = text.Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..(maxLength - 1)] + "…";
    }
}
