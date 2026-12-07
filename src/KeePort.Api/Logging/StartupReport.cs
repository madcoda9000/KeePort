using KeePort.Api.Data;
using KeePort.Api.Services;
using KeePort.Api.Services.Backup;

namespace KeePort.Api.Logging;

/// <summary>
/// Writes the start summary to the container log: version, ports, admin certificate, data, backups, e-mail and trusted
/// proxies. It only shows what the admin console shows as well, never a password, passphrase or key ID.
/// </summary>
public static class StartupReport
{
    /// <summary>Writes the summary.</summary>
    /// <param name="services">The app's services.</param>
    /// <param name="logger">The logger of the start area.</param>
    /// <param name="adminCertificateCreated">Whether the admin certificate was created at this start.</param>
    /// <param name="adminHttpsTurnedOff">Whether KEEPORT_ADMIN_HTTPS=false turned HTTPS off for the admin ports.</param>
    public static void Write(IServiceProvider services, ILogger logger, bool adminCertificateCreated, bool adminHttpsTurnedOff)
    {
        var server = services.GetRequiredService<ServerInfo>();
        var db = services.GetRequiredService<KeePortDb>();
        var storage = services.GetRequiredService<DataStorageInfo>();

        logger.LogInformation("KeePort {Version} starting (time zone {TimeZone})", server.Version, TimeZoneInfo.Local.Id);
        WritePorts(logger, server, adminCertificateCreated, adminHttpsTurnedOff);
        WriteData(logger, db, storage);
        WriteBackups(logger, services);
        WriteEmail(logger, services);
        logger.LogInformation("Trusted proxies: {TrustedProxies}", server.TrustedProxies);
    }

    /// <summary>Writes the first-run notice with the setup token, when no administrator exists yet.</summary>
    /// <param name="db">The KeePort database.</param>
    /// <param name="server">The ports, for the address to open.</param>
    /// <param name="logger">The logger of the setup area.</param>
    /// <returns>Whether the notice was written.</returns>
    public static bool WriteSetupNotice(KeePortDb db, ServerInfo server, ILogger logger)
    {
        if (db.HasAdmin() || db.GetSetupToken() is not { } token)
        {
            return false;
        }
        var address = server.AdminPorts.Count > 0
            ? $"{(server.AdminHttps ? "https" : "http")}://<this server>:{server.AdminPorts[0]}/admin"
            : $"http://<this server>:{(server.VaultPorts.Count > 0 ? server.VaultPorts[0] : 8080)}/admin (creating vaults needs HTTPS: use a reverse proxy)";
        logger.LogWarning("============================================================");
        logger.LogWarning("KeePort first-run setup: no administrator exists yet.");
        logger.LogWarning("1. Open {Address}", address);
        logger.LogWarning("2. Enter the one-time setup token: {SetupToken}", token);
        logger.LogWarning("3. Create the administrator account.");
        logger.LogWarning("The setup token stays valid until the administrator exists. This notice repeats every {Minutes} minutes.", (int)SetupReminderService.DefaultInterval.TotalMinutes);
        logger.LogWarning("============================================================");
        return true;
    }

    /// <summary>Writes the listening ports and how the admin console is protected.</summary>
    /// <param name="logger">The logger.</param>
    /// <param name="server">The ports and certificate.</param>
    /// <param name="created">Whether the certificate was created at this start.</param>
    /// <param name="httpsTurnedOff">Whether HTTPS was turned off for the admin ports.</param>
    private static void WritePorts(ILogger logger, ServerInfo server, bool created, bool httpsTurnedOff)
    {
        if (server.VaultPorts.Count > 0)
        {
            logger.LogInformation("Web vault and WebDAV: http on port {Ports}", string.Join(", ", server.VaultPorts));
        }
        if (server.AdminPorts.Count == 0)
        {
            logger.LogInformation("Admin console: on the same port as the web vault");
        }
        else if (server.AdminHttps)
        {
            logger.LogInformation(
                "Admin console: https on port {Ports} with a {State} self-signed certificate (SHA-256 fingerprint {Fingerprint}, valid until {NotAfter:yyyy-MM-dd}). Your browser asks once to accept it.",
                string.Join(", ", server.AdminPorts), created ? "new" : "stored", server.AdminCertificateFingerprint, server.AdminCertificateNotAfter);
        }
        else if (httpsTurnedOff)
        {
            logger.LogWarning(
                "Admin console: plain http on port {Ports} (KEEPORT_ADMIN_HTTPS=false). Creating vaults needs HTTPS or localhost; use a reverse proxy with HTTPS or an SSH tunnel.",
                string.Join(", ", server.AdminPorts));
        }
        else
        {
            logger.LogInformation("Admin console: http on port {Ports}", string.Join(", ", server.AdminPorts));
        }
    }

    /// <summary>Writes where the data is and how much there is.</summary>
    /// <param name="logger">The logger.</param>
    /// <param name="db">The KeePort database.</param>
    /// <param name="storage">Where /data comes from.</param>
    private static void WriteData(ILogger logger, KeePortDb db, DataStorageInfo storage)
    {
        var users = db.ListUsers().Count;
        var vaults = db.ListAllVaultFiles(includeDeleted: false).Count;
        switch (storage.Kind)
        {
            case DataStorageKind.HostFolder:
                logger.LogInformation("Data: {DataDir} is the host folder {Source}, {Users} accounts, {Vaults} vaults", storage.DataDir, storage.Source, users, vaults);
                break;
            case DataStorageKind.DockerVolume:
                logger.LogInformation("Data: {DataDir} in the Docker volume {Volume}, {Users} accounts, {Vaults} vaults", storage.DataDir, storage.VolumeName, users, vaults);
                logger.LogWarning(
                    "Data is stored in the Docker volume {Volume}. NAS backup tools such as Hyper Backup or Hybrid Backup Sync don't include it, and File Station doesn't show it. Set KEEPORT_DATA to a folder to back it up with them (DEPLOYMENT.md, \"Move data from the Docker volume to a folder\").",
                    storage.VolumeName);
                break;
            default:
                logger.LogInformation("Data: {DataDir}, {Users} accounts, {Vaults} vaults", storage.DataDir, users, vaults);
                logger.LogWarning("Data directory {DataDir} is not mounted: all data is lost when the container is recreated. Mount a folder or volume to {DataDir} (KEEPORT_DATA).", storage.DataDir, storage.DataDir);
                break;
        }
    }

    /// <summary>Writes the backup setup and the last backup, or why backups are off.</summary>
    /// <param name="logger">The logger.</param>
    /// <param name="services">The app's services.</param>
    private static void WriteBackups(ILogger logger, IServiceProvider services)
    {
        var options = services.GetRequiredService<BackupOptions>();
        switch (options.PassphraseState)
        {
            case BackupPassphraseState.Ok:
                var status = services.GetRequiredService<BackupService>().GetStatus(DateTimeOffset.UtcNow);
                var last = status.LastSuccess is { } success
                    ? $"last successful backup {success.StartedAt.ToLocalTime():yyyy-MM-dd HH:mm}"
                    : "no backup yet";
                logger.LogInformation("Backups: daily at {Time} to {Folder}, kept {Days} days, {Last}", status.Time, status.Directory, status.RetentionDays, last);
                if (!status.Writable)
                {
                    logger.LogWarning("Backups: the folder {Folder} is not writable. It must belong to UID/GID 1000.", status.Directory);
                }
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

    /// <summary>Writes whether e-mail is set up, with server and port but without user name or password.</summary>
    /// <param name="logger">The logger.</param>
    /// <param name="services">The app's services.</param>
    private static void WriteEmail(ILogger logger, IServiceProvider services)
    {
        var settings = services.GetRequiredService<EmailSettingsService>().Get();
        if (settings.Configured)
        {
            logger.LogInformation("E-mail: {Host}:{Port} {Security}", settings.Host, settings.Port, settings.Security);
        }
        else
        {
            logger.LogInformation("E-mail: not set up (Admin console → Settings → E-mail)");
        }
    }
}

/// <summary>Repeats the first-run notice while no administrator exists, so it is always near the end of the log.</summary>
/// <param name="db">The KeePort database.</param>
/// <param name="server">The ports, for the address in the notice.</param>
/// <param name="configuration">KeePort:SetupReminderSeconds overrides the interval (for tests).</param>
/// <param name="loggers">Creates the setup logger.</param>
public sealed class SetupReminderService(KeePortDb db, ServerInfo server, IConfiguration configuration, ILoggerFactory loggers) : BackgroundService
{
    /// <summary>How often the notice repeats.</summary>
    public static readonly TimeSpan DefaultInterval = TimeSpan.FromMinutes(10);

    /// <summary>Repeats the notice until an administrator exists or the app stops.</summary>
    /// <param name="stoppingToken">Signals that the app is stopping.</param>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var seconds = configuration.GetValue<int?>("KeePort:SetupReminderSeconds");
        var interval = seconds is > 0 ? TimeSpan.FromSeconds(seconds.Value) : DefaultInterval;
        var logger = loggers.CreateLogger(LogAreas.Setup);
        try
        {
            using var timer = new PeriodicTimer(interval);
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                if (!StartupReport.WriteSetupNotice(db, server, logger))
                {
                    return;
                }
            }
        }
        catch (OperationCanceledException)
        {
            // The app is stopping.
        }
    }
}
