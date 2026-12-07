using KeePort.Api.Logging;
using KeePort.Api.Services;
using Microsoft.Extensions.Logging;

namespace KeePort.Api.Tests;

/// <summary>The line format of the container log and the cleaning of values.</summary>
public class LoggingTests
{
    private static readonly DateTimeOffset Time = new(2026, 12, 7, 9, 14, 3, TimeSpan.FromHours(1));

    /// <summary>A message is one line with time, level and area.</summary>
    [Fact]
    public void FormatsOneLinePerMessage()
    {
        var line = KeePortConsoleFormatter.Format(Time, LogLevel.Information, "KeePort.Log.Auth", "LoginSucceeded: by admin", null);
        Assert.Equal("2026-12-07 09:14:03 INFO  [Auth] LoginSucceeded: by admin\n", line);
        Assert.Equal("2026-12-07 09:14:03 WARN  [Backup] x\n", KeePortConsoleFormatter.Format(Time, LogLevel.Warning, "KeePort.Api.Services.Backup.BackupScheduler", "x", null));
    }

    /// <summary>Continuation lines and exceptions are indented below their entry.</summary>
    [Fact]
    public void IndentsContinuationLinesAndExceptions()
    {
        var text = KeePortConsoleFormatter.Format(Time, LogLevel.Error, "KeePort.Log.Error", "first\nsecond", new InvalidOperationException("broken"));
        var lines = text.TrimEnd('\n').Split('\n');
        Assert.Equal("2026-12-07 09:14:03 ERROR [Error] first", lines[0]);
        Assert.Equal("    second", lines[1]);
        Assert.StartsWith("    System.InvalidOperationException: broken", lines[2]);
        Assert.All(lines.Skip(1), /* Indented. */ l => Assert.StartsWith("    ", l));
    }

    /// <summary>Known categories get a short area; others keep their last part.</summary>
    [Theory]
    [InlineData("KeePort.Api", "Start")]
    [InlineData("KeePort.Api.Endpoints.WebDavEndpoints", "WebDAV")]
    [InlineData("KeePort.Api.Services.EmailQueue", "E-mail")]
    [InlineData("KeePort.Log.Setup", "Setup")]
    [InlineData("Microsoft.AspNetCore.Server.Kestrel", "Kestrel")]
    public void ShortensCategories(string category, string area) => Assert.Equal(area, KeePortConsoleFormatter.AreaOf(category));

    /// <summary>KEEPORT_LOG_LEVEL accepts the documented values and rejects others.</summary>
    [Fact]
    public void ReadsTheLogLevel()
    {
        Assert.Equal(LogLevel.Information, LogSetup.ReadLevel(null));
        Assert.Equal(LogLevel.Information, LogSetup.ReadLevel("Info"));
        Assert.Equal(LogLevel.Debug, LogSetup.ReadLevel("debug"));
        Assert.Equal(LogLevel.Warning, LogSetup.ReadLevel(" warning "));
        Assert.Equal(LogLevel.Error, LogSetup.ReadLevel("error"));
        Assert.Throws<InvalidOperationException>(() => LogSetup.ReadLevel("verbose"));
    }

    /// <summary>Audit values leave out e-mail addresses and cannot add lines.</summary>
    [Fact]
    public void CleansAuditValuesForTheLog()
    {
        Assert.Equal("<e-mail> → <e-mail>", AuditLog.ForLog("old@example.com → new@example.com"));
        Assert.Equal("To <e-mail>", AuditLog.ForLog("To first.last+tag@mail.example.org"));
        Assert.Equal("bob\\nLoginSucceeded: by admin", AuditLog.ForLog("bob\nLoginSucceeded: by admin"));
    }

    /// <summary>Secret link IDs and query strings stay out of error lines.</summary>
    [Fact]
    public void LeavesSecretLinksOutOfErrorPaths()
    {
        Assert.Equal("/s/…", ErrorLogging.PathForLog("/s/abc123"));
        Assert.Equal("/api/share/…", ErrorLogging.PathForLog("/api/share/abc123/open"));
        Assert.Equal("/api/admin/users", ErrorLogging.PathForLog("/api/admin/users"));
        Assert.Equal("/api/x\\n", ErrorLogging.PathForLog("/api/x\n"));
    }
}
