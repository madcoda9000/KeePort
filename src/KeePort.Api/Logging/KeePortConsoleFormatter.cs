using System.Globalization;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Logging.Console;

namespace KeePort.Api.Logging;

/// <summary>
/// Writes each log message as one line with local time, level and a short area, e.g.
/// <c>2026-12-07 09:14:03 INFO  [Auth] LoginSucceeded: user admin, session Admin console, from 192.168.2.10</c>.
/// Exceptions follow on indented lines below. The time zone is the container's (<c>TZ</c>).
/// </summary>
public sealed class KeePortConsoleFormatter : ConsoleFormatter
{
    /// <summary>The name the console logger selects this formatter by.</summary>
    public const string FormatterName = "keeport";

    /// <summary>Short area names for the categories that log the most, so a line says where it comes from.</summary>
    private static readonly Dictionary<string, string> Areas = new(StringComparer.Ordinal)
    {
        ["KeePort.Api.Endpoints.WebDavEndpoints"] = "WebDAV",
        ["KeePort.Api.Endpoints.AdminEndpoints"] = "Admin",
        ["KeePort.Api.Endpoints.VaultEndpoints"] = "Vault",
        ["KeePort.Api.Endpoints.AuthEndpoints"] = "Auth",
        ["KeePort.Api.Services.EmailQueue"] = "E-mail",
        ["KeePort.Api.Services.EmailWorker"] = "E-mail",
        ["KeePort.Api.Services.SecurityNotifier"] = "E-mail",
        ["KeePort.Api.Services.UpdateCheckService"] = "Update",
        ["KeePort.Api.Services.VersionCleanupService"] = "Versions",
        ["KeePort.Api.Services.ShareCleanupService"] = "Shares",
        ["KeePort.Api.Services.AdminWarningService"] = "Warnings",
        ["KeePort.Api.Services.AuditLog"] = "Audit",
        ["KeePort.Api.Services.Backup.BackupService"] = "Backup",
        ["KeePort.Api.Services.Backup.BackupScheduler"] = "Backup",
        ["KeePort.Api.Services.Backup.RestoreService"] = "Restore",
        ["KeePort.Api.Security.TrustedProxies"] = "Proxy",
        ["KeePort.Api"] = "Start",
        ["Microsoft.Hosting.Lifetime"] = "Host"
    };

    /// <summary>Creates the formatter.</summary>
    public KeePortConsoleFormatter() : base(FormatterName)
    {
    }

    /// <summary>Writes one entry; entries without a message and without an exception are skipped.</summary>
    /// <typeparam name="TState">The state type of the entry.</typeparam>
    /// <param name="logEntry">The entry to write.</param>
    /// <param name="scopeProvider">Scopes are not written.</param>
    /// <param name="textWriter">The console output.</param>
    public override void Write<TState>(in LogEntry<TState> logEntry, IExternalScopeProvider? scopeProvider, TextWriter textWriter)
    {
        var message = logEntry.Formatter?.Invoke(logEntry.State, logEntry.Exception);
        if (string.IsNullOrEmpty(message) && logEntry.Exception is null)
        {
            return;
        }
        textWriter.Write(Format(DateTimeOffset.Now, logEntry.LogLevel, logEntry.Category, message ?? string.Empty, logEntry.Exception));
    }

    /// <summary>Builds the text of one entry, ending with a line break.</summary>
    /// <param name="time">The local time of the entry.</param>
    /// <param name="level">The level.</param>
    /// <param name="category">The logger category.</param>
    /// <param name="message">The formatted message.</param>
    /// <param name="exception">An exception to append, if any.</param>
    /// <returns>The line, plus indented lines for a multi-line message or an exception.</returns>
    public static string Format(DateTimeOffset time, LogLevel level, string category, string message, Exception? exception)
    {
        var builder = new System.Text.StringBuilder(message.Length + 48);
        builder.Append(time.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture))
            .Append(' ')
            .Append(LevelName(level).PadRight(5))
            .Append(" [").Append(AreaOf(category)).Append("] ");
        AppendIndented(builder, message.TrimEnd());
        builder.Append('\n');
        if (exception is not null)
        {
            builder.Append("    ");
            AppendIndented(builder, exception.ToString().TrimEnd());
            builder.Append('\n');
        }
        return builder.ToString();
    }

    /// <summary>The short area for a logger category: a known name, otherwise the last part of the category.</summary>
    /// <param name="category">The logger category, e.g. <c>KeePort.Api.Services.EmailQueue</c>.</param>
    /// <returns>The area, e.g. <c>E-mail</c>.</returns>
    public static string AreaOf(string category)
    {
        if (Areas.TryGetValue(category, out var area))
        {
            return area;
        }
        if (category.StartsWith("KeePort.Log.", StringComparison.Ordinal))
        {
            return category["KeePort.Log.".Length..];
        }
        var dot = category.LastIndexOf('.');
        return dot < 0 ? category : category[(dot + 1)..];
    }

    /// <summary>The level as a short upper-case word.</summary>
    /// <param name="level">The level.</param>
    private static string LevelName(LogLevel level) => level switch
    {
        LogLevel.Trace => "TRACE",
        LogLevel.Debug => "DEBUG",
        LogLevel.Information => "INFO",
        LogLevel.Warning => "WARN",
        LogLevel.Error => "ERROR",
        LogLevel.Critical => "CRIT",
        _ => "NONE"
    };

    /// <summary>Appends a text, indenting every line after the first so continuation lines stay with their entry.</summary>
    /// <param name="builder">The output.</param>
    /// <param name="text">The text.</param>
    private static void AppendIndented(System.Text.StringBuilder builder, string text)
        => builder.Append(text.Replace("\r\n", "\n", StringComparison.Ordinal).Replace("\n", "\n    ", StringComparison.Ordinal));
}

/// <summary>Logger categories for KeePort's own areas that are not a class, e.g. the start summary and the audit events.</summary>
public static class LogAreas
{
    /// <summary>The start summary and the first-run setup notice.</summary>
    public const string Start = "KeePort.Log.Start";

    /// <summary>The setup notice and its reminder.</summary>
    public const string Setup = "KeePort.Log.Setup";

    /// <summary>Errors in requests that KeePort did not handle.</summary>
    public const string Error = "KeePort.Log.Error";

    /// <summary>The category for audit events of one audit area.</summary>
    /// <param name="auditCategory">The audit category, e.g. <c>auth</c>.</param>
    /// <returns>A category such as <c>KeePort.Log.Auth</c>.</returns>
    public static string ForAudit(string auditCategory) => "KeePort.Log." + auditCategory switch
    {
        "auth" => "Auth",
        "account" => "Account",
        "user" => "Users",
        "vault" => "Vault",
        "webdav" => "WebDAV",
        "settings" => "Settings",
        "share" => "Shares",
        "backup" => "Backup",
        _ => auditCategory
    };
}
