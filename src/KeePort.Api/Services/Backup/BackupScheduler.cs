using System.Globalization;
using KeePort.Api.Data;

namespace KeePort.Api.Services.Backup;

/// <summary>Computes the times of the daily backup in the server's time zone (TZ), including daylight saving changes.</summary>
public static class BackupSchedule
{
    /// <summary>The most recent scheduled time at or before <paramref name="now"/>.</summary>
    /// <param name="now">The current time.</param>
    /// <param name="time">The daily time, HH:mm, in the server's time zone.</param>
    /// <param name="zone">The time zone; the server's when null.</param>
    public static DateTimeOffset LastSlot(DateTimeOffset now, string time, TimeZoneInfo? zone = null)
    {
        zone ??= TimeZoneInfo.Local;
        var local = TimeZoneInfo.ConvertTime(now, zone);
        var today = Slot(DateOnly.FromDateTime(local.DateTime), time, zone);
        return today <= now ? today : Slot(DateOnly.FromDateTime(local.DateTime).AddDays(-1), time, zone);
    }

    /// <summary>The next scheduled time after <paramref name="now"/>.</summary>
    /// <param name="now">The current time.</param>
    /// <param name="time">The daily time, HH:mm, in the server's time zone.</param>
    /// <param name="zone">The time zone; the server's when null.</param>
    public static DateTimeOffset NextRun(DateTimeOffset now, string time, TimeZoneInfo? zone = null)
    {
        zone ??= TimeZoneInfo.Local;
        var local = TimeZoneInfo.ConvertTime(now, zone);
        var today = Slot(DateOnly.FromDateTime(local.DateTime), time, zone);
        return today > now ? today : Slot(DateOnly.FromDateTime(local.DateTime).AddDays(1), time, zone);
    }

    /// <summary>
    /// The scheduled time on a day. A time that does not exist that day (skipped by the change to summer time) moves to
    /// the first valid minute after it; a time that exists twice (change to winter time) is the first one.
    /// </summary>
    /// <param name="day">The day in the time zone.</param>
    /// <param name="time">HH:mm.</param>
    /// <param name="zone">The time zone.</param>
    private static DateTimeOffset Slot(DateOnly day, string time, TimeZoneInfo zone)
    {
        var clock = TimeOnly.ParseExact(time, "HH:mm", CultureInfo.InvariantCulture);
        var local = day.ToDateTime(clock, DateTimeKind.Unspecified);
        while (zone.IsInvalidTime(local))
        {
            local = local.AddMinutes(1);
        }
        var offset = zone.IsAmbiguousTime(local) ? zone.GetAmbiguousTimeOffsets(local).Max() : zone.GetUtcOffset(local);
        return new DateTimeOffset(local, offset);
    }
}

/// <summary>
/// Runs the daily backup at the configured time, catches up a missed one (KeePort was not running) once it has run
/// for five minutes, checks the newest backup once a week and cleans up leftovers. Without a usable passphrase it does
/// nothing; the dashboard shows why.
/// </summary>
/// <param name="backups">The backup service.</param>
/// <param name="db">The SQLite store, for the schedule and the history.</param>
/// <param name="logger">The container log.</param>
public sealed class BackupScheduler(BackupService backups, KeePortDb db, ILogger<BackupScheduler> logger) : BackgroundService
{
    /// <summary>How long KeePort must run before a missed backup is caught up.</summary>
    public static readonly TimeSpan CatchUpDelay = TimeSpan.FromMinutes(5);

    /// <summary>How often the newest backup is checked.</summary>
    public static readonly TimeSpan CheckInterval = TimeSpan.FromDays(7);

    private readonly DateTimeOffset _started = DateTimeOffset.UtcNow;
    private DateTimeOffset _lastCleanup = DateTimeOffset.MinValue;

    /// <summary>Checks once a minute whether something is due.</summary>
    /// <param name="stoppingToken">Signals that the app is stopping.</param>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        LogStartState();
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    await TickAsync(DateTimeOffset.UtcNow, stoppingToken);
                }
                catch (BackupBusyException)
                {
                    // Another job runs; the next tick tries again.
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException or Microsoft.Data.Sqlite.SqliteException)
                {
                    logger.LogWarning(ex, "The backup schedule could not run.");
                }
            }
        }
        catch (OperationCanceledException)
        {
            // The app is stopping.
        }
    }

    /// <summary>Writes the backup setup to the container log once at start.</summary>
    private void LogStartState()
    {
        var options = backups.Options;
        var settings = db.GetBackupSettings();
        switch (options.PassphraseState)
        {
            case BackupPassphraseState.Ok:
                logger.LogInformation("Backups: daily at {Time} ({TimeZone}) to {Folder}, kept {Days} days.", settings.Time, TimeZoneInfo.Local.Id, options.Directory, settings.RetentionDays);
                break;
            case BackupPassphraseState.TooShort:
                logger.LogWarning("Backups are off: KEEPORT_BACKUP_PASSPHRASE is shorter than {Length} characters.", BackupOptions.MinPassphraseLength);
                break;
            case BackupPassphraseState.FileUnreadable:
                logger.LogWarning("Backups are off: the file in KEEPORT_BACKUP_PASSPHRASE_FILE cannot be read.");
                break;
            default:
                logger.LogWarning("Backups are off: set KEEPORT_BACKUP_PASSPHRASE (at least {Length} characters) and KEEPORT_BACKUP_PATH in .env.", BackupOptions.MinPassphraseLength);
                break;
        }
    }

    /// <summary>Runs what is due at <paramref name="now"/>: the daily backup, the weekly check, the daily clean-up.</summary>
    /// <param name="now">The current time.</param>
    /// <param name="cancellationToken">Cancels the work.</param>
    public async Task TickAsync(DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (now - _lastCleanup > TimeSpan.FromDays(1))
        {
            _lastCleanup = now;
            backups.CleanStaleFiles();
            backups.CleanRestoreLeftovers();
            if (backups.Options.PassphraseState == BackupPassphraseState.Ok)
            {
                backups.ApplyRetention(now);
            }
        }
        if (backups.Options.PassphraseState != BackupPassphraseState.Ok || backups.Restarting || !db.HasAdmin())
        {
            return;
        }

        var settings = db.GetBackupSettings();
        var slot = BackupSchedule.LastSlot(now, settings.Time);
        var attempted = db.FindBackupRun("backup", slot, successOnly: false, trigger: "schedule") is not null
            || db.FindBackupRun("backup", slot, successOnly: true) is not null;
        // Right at the scheduled minute it runs at once; a slot missed while KeePort was off waits for a few minutes of uptime.
        var onTime = now - slot < TimeSpan.FromMinutes(2);
        if (!attempted && (onTime || now - _started >= CatchUpDelay))
        {
            await backups.CreateAsync("schedule", null, cancellationToken);
            return;
        }

        var lastCheck = db.FindBackupRun("verify", now - CheckInterval, successOnly: false);
        var newest = backups.ListBackups().FirstOrDefault(/* Own backups made with this passphrase. */ b => !b.Uploaded && b.MatchesPassphrase);
        if (lastCheck is null && newest is not null && now - newest.CreatedAt > TimeSpan.FromHours(1) && now - _started >= CatchUpDelay)
        {
            await backups.VerifyAsync(newest.Name, "weekly", null, cancellationToken);
        }
    }
}
