using System.Globalization;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using KeePort.Api.Data;
using KeePort.Api.Security;

namespace KeePort.Api.Services.Backup;

/// <summary>One backup file in the list.</summary>
/// <param name="Name">The file name; uploaded files start with "uploaded/".</param>
/// <param name="Size">The size in bytes.</param>
/// <param name="CreatedAt">When the backup was made.</param>
/// <param name="KeePortVersion">The KeePort version that made it.</param>
/// <param name="MatchesPassphrase">Whether the configured passphrase opens it.</param>
/// <param name="Uploaded">Whether it was uploaded (kept out of the retention).</param>
/// <param name="CheckedAt">When it was last checked successfully or not.</param>
/// <param name="CheckOk">Whether that check worked.</param>
public sealed record BackupFileDto(string Name, long Size, DateTimeOffset CreatedAt, string KeePortVersion, bool MatchesPassphrase, bool Uploaded, DateTimeOffset? CheckedAt, bool? CheckOk);

/// <summary>The state of the backup feature for the admin console.</summary>
/// <param name="Passphrase">"ok", "missing", "tooShort" or "fileUnreadable".</param>
/// <param name="KeyId">A short ID of the passphrase, to tell which backups it opens.</param>
/// <param name="Directory">The backup folder inside the container.</param>
/// <param name="StorageKind">hostFolder, dockerVolume, notMounted or unknown.</param>
/// <param name="StorageSource">The folder on the host, if known.</param>
/// <param name="SameDiskAsData">Whether the backup folder is on the same file system as the data (no protection against a lost disk).</param>
/// <param name="Writable">Whether KeePort can write to the folder.</param>
/// <param name="FreeBytes">Free space in the folder.</param>
/// <param name="Time">The time of the daily backup, HH:mm.</param>
/// <param name="TimeZone">The server's time zone.</param>
/// <param name="RetentionDays">How many days backups are kept.</param>
/// <param name="NextRunAt">When the next scheduled backup runs.</param>
/// <param name="LastRun">The newest backup run.</param>
/// <param name="LastSuccess">The newest successful backup run.</param>
/// <param name="Running">Whether a backup, check or restore preparation runs right now.</param>
/// <param name="Restarting">Whether KeePort is about to restart to apply a restore.</param>
public sealed record BackupStatusDto(
    string Passphrase,
    string? KeyId,
    string Directory,
    string StorageKind,
    string? StorageSource,
    bool SameDiskAsData,
    bool Writable,
    long? FreeBytes,
    string Time,
    string TimeZone,
    int RetentionDays,
    DateTimeOffset? NextRunAt,
    BackupRunDto? LastRun,
    BackupRunDto? LastSuccess,
    bool Running,
    bool Restarting);

/// <summary>Everything the backup page of the admin console shows.</summary>
/// <param name="Status">The state.</param>
/// <param name="Backups">The backup files, newest first.</param>
/// <param name="Runs">The latest runs, newest first.</param>
public sealed record BackupOverviewDto(BackupStatusDto Status, IReadOnlyList<BackupFileDto> Backups, IReadOnlyList<BackupRunDto> Runs);

/// <summary>A backup, check or restore is already running.</summary>
public sealed class BackupBusyException() : Exception("A backup, check or restore is already running. Wait until it has finished.");

/// <summary>A user-facing backup error with a plain-language reason.</summary>
/// <param name="code">A short code for the admin console.</param>
/// <param name="message">What went wrong and what to do.</param>
public sealed class BackupException(string code, string message) : Exception(message)
{
    /// <summary>A short code for the admin console.</summary>
    public string Code { get; } = code;
}

/// <summary>
/// Makes, lists, checks and deletes backups. A backup is a consistent copy of the database (SQLite online backup),
/// the vault files and their versions (read while no vault can be written), the admin certificate and the
/// data-protection keys, packed and encrypted into one <c>.kpbak</c> file in the backup folder.
/// </summary>
public sealed partial class BackupService
{
    private readonly KeePortDb _db;
    private readonly VaultService _vaults;
    private readonly BackupOptions _options;
    private readonly ServerInfo _server;
    private readonly AuditLog _audit;
    private readonly EmailQueue _mail;
    private readonly ILogger<BackupService> _logger;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly DataStorageInfo _storage;
    private readonly bool _sameDiskAsData;

    /// <summary>Creates the service.</summary>
    /// <param name="db">The SQLite store.</param>
    /// <param name="vaults">The vault service, for its write locks.</param>
    /// <param name="options">Backup folder and passphrase.</param>
    /// <param name="server">The running version.</param>
    /// <param name="audit">The audit log.</param>
    /// <param name="mail">The e-mail queue for failure notices.</param>
    /// <param name="dataStorage">Where the data directory is stored.</param>
    /// <param name="logger">The container log.</param>
    public BackupService(KeePortDb db, VaultService vaults, BackupOptions options, ServerInfo server, AuditLog audit, EmailQueue mail,
        DataStorageInfo dataStorage, ILogger<BackupService> logger)
    {
        _db = db;
        _vaults = vaults;
        _options = options;
        _server = server;
        _audit = audit;
        _mail = mail;
        _logger = logger;
        _storage = DataLocation.DetectCurrent(options.Directory);
        // Same file system (device major:minor in mountinfo) means the same disk: a broken disk would take both.
        _sameDiskAsData = _storage.Device is not null && string.Equals(_storage.Device, dataStorage.Device, StringComparison.Ordinal);
    }

    /// <summary>The backup options.</summary>
    public BackupOptions Options => _options;

    /// <summary>Whether a backup, check or restore preparation is running.</summary>
    public bool Running => _gate.CurrentCount == 0;

    /// <summary>Whether KeePort is about to restart to apply a restore.</summary>
    public bool Restarting { get; internal set; }

    /// <summary>Waits for the single slot for backup work; throws when it is taken and <paramref name="wait"/> is false.</summary>
    /// <param name="wait">Whether to wait for a running job.</param>
    /// <param name="cancellationToken">Cancels waiting.</param>
    internal async Task<IDisposable> EnterAsync(bool wait, CancellationToken cancellationToken)
    {
        if (wait)
        {
            await _gate.WaitAsync(cancellationToken);
        }
        else if (!await _gate.WaitAsync(0, cancellationToken))
        {
            throw new BackupBusyException();
        }
        return new Releaser(_gate);
    }

    /// <summary>Releases the slot when disposed.</summary>
    /// <param name="gate">The slot.</param>
    private sealed class Releaser(SemaphoreSlim gate) : IDisposable
    {
        private int _released;

        /// <summary>Releases the slot once.</summary>
        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                gate.Release();
            }
        }
    }

    /// <summary>Builds the overview for the admin console.</summary>
    /// <param name="now">The current time.</param>
    public BackupOverviewDto GetOverview(DateTimeOffset now)
    {
        var runs = _db.ListBackupRuns(100);
        return new BackupOverviewDto(GetStatus(now, runs), ListBackups(runs), runs);
    }

    /// <summary>Builds the state shown on the backup page and the dashboard.</summary>
    /// <param name="now">The current time.</param>
    /// <param name="runs">The latest runs; read when null.</param>
    public BackupStatusDto GetStatus(DateTimeOffset now, IReadOnlyList<BackupRunDto>? runs = null)
    {
        runs ??= _db.ListBackupRuns(100);
        var settings = _db.GetBackupSettings();
        long? free = null;
        try
        {
            free = System.IO.Directory.Exists(_options.Directory) ? new DriveInfo(_options.Directory).AvailableFreeSpace : null;
        }
        catch (Exception ex) when (ex is IOException or ArgumentException or UnauthorizedAccessException)
        {
        }
        var backups = runs.Where(/* Backup runs. */ r => r.Kind == "backup").ToList();
        return new BackupStatusDto(
            PassphraseName(_options.PassphraseState),
            _options.PassphraseState == BackupPassphraseState.Ok ? _options.KeyId : null,
            _options.Directory,
            System.Text.Json.JsonNamingPolicy.CamelCase.ConvertName(_storage.Kind.ToString()),
            _storage.Source,
            _sameDiskAsData,
            IsWritable(),
            free,
            settings.Time,
            TimeZoneInfo.Local.Id,
            settings.RetentionDays,
            _options.PassphraseState == BackupPassphraseState.Ok ? BackupSchedule.NextRun(now, settings.Time) : null,
            backups.FirstOrDefault(/* Finished. */ r => r.Success is not null),
            backups.FirstOrDefault(/* Worked. */ r => r.Success == true),
            Running,
            Restarting);
    }

    /// <summary>The name of a passphrase state for the admin console.</summary>
    /// <param name="state">The state.</param>
    private static string PassphraseName(BackupPassphraseState state) => state switch
    {
        BackupPassphraseState.Ok => "ok",
        BackupPassphraseState.TooShort => "tooShort",
        BackupPassphraseState.FileUnreadable => "fileUnreadable",
        _ => "missing"
    };

    /// <summary>Lists the backup files, newest first, with the result of their last check.</summary>
    /// <param name="runs">The latest runs; read when null.</param>
    public IReadOnlyList<BackupFileDto> ListBackups(IReadOnlyList<BackupRunDto>? runs = null)
    {
        runs ??= _db.ListBackupRuns(500);
        var result = new List<BackupFileDto>();
        foreach (var (name, path, uploaded) in EnumerateFiles())
        {
            var header = BackupFile.TryReadHeader(path);
            if (header is null)
            {
                continue;
            }
            var check = runs.FirstOrDefault(/* The latest finished run that wrote or checked this file. */ r => r.FileName == name && r.Success is not null);
            result.Add(new BackupFileDto(name, new FileInfo(path).Length, header.CreatedAt, header.KeePortVersion,
                _options.KeyId is not null && header.KeyId == _options.KeyId, uploaded, check?.FinishedAt, check?.Success));
        }
        return result.OrderByDescending(/* Newest first. */ b => b.CreatedAt).ToList();
    }

    /// <summary>Finds the file of a listed backup; null for unknown or unsafe names.</summary>
    /// <param name="name">The name from the list, e.g. "keeport-backup-….kpbak" or "uploaded/….kpbak".</param>
    public string? ResolvePath(string name)
    {
        foreach (var (listed, path, _) in EnumerateFiles())
        {
            if (string.Equals(listed, name, StringComparison.Ordinal))
            {
                return path;
            }
        }
        return null;
    }

    /// <summary>The backup files in the folder and in its "uploaded" subfolder.</summary>
    private IEnumerable<(string Name, string Path, bool Uploaded)> EnumerateFiles()
    {
        foreach (var (folder, prefix, uploaded) in new[] { (_options.Directory, "", false), (_options.UploadDirectory, "uploaded/", true) })
        {
            if (!System.IO.Directory.Exists(folder))
            {
                continue;
            }
            IEnumerable<string> files;
            try
            {
                files = System.IO.Directory.EnumerateFiles(folder, "*" + BackupFile.Extension).ToList();
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                continue;
            }
            foreach (var path in files)
            {
                var file = Path.GetFileName(path);
                if (SafeName().IsMatch(file))
                {
                    yield return (prefix + file, path, uploaded);
                }
            }
        }
    }

    /// <summary>File names KeePort accepts in the backup folder: letters, digits, dot, dash, underscore.</summary>
    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.kpbak$")]
    private static partial Regex SafeName();

    /// <summary>Whether KeePort can create files in the backup folder.</summary>
    private bool IsWritable()
    {
        try
        {
            System.IO.Directory.CreateDirectory(_options.Directory);
            var probe = Path.Combine(_options.Directory, $".keeport-write-test-{Guid.NewGuid():N}");
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    /// <summary>
    /// Makes a backup. Only one backup, check or restore runs at a time; with <paramref name="holdingGate"/> the caller
    /// already holds the slot (e.g. the backup made right before a restore).
    /// </summary>
    /// <param name="trigger">"schedule", "manual" or "beforeRestore".</param>
    /// <param name="actor">Who started it; null for the schedule.</param>
    /// <param name="cancellationToken">Cancels the backup.</param>
    /// <param name="holdingGate">Whether the caller holds the slot already.</param>
    /// <returns>The finished run.</returns>
    /// <exception cref="BackupBusyException">Another job runs.</exception>
    public async Task<BackupRunDto> CreateAsync(string trigger, UserRecord? actor, CancellationToken cancellationToken, bool holdingGate = false)
    {
        using var slot = holdingGate ? null : await EnterAsync(wait: false, cancellationToken);
        var started = DateTimeOffset.UtcNow;
        var runId = _db.StartBackupRun("backup", trigger, started, actor?.Username);
        // The unencrypted copy is made inside /data, only readable by KeePort, never in the backup folder, which is often
        // synced elsewhere; only the encrypted .kpbak goes there.
        var staging = Path.Combine(StagingRoot, Guid.NewGuid().ToString("N"));
        string? partial = null;
        _logger.LogInformation("Backup started ({Trigger}).", trigger);
        try
        {
            if (_options.Passphrase is not { } passphrase || _options.KeyId is not { } keyId)
            {
                throw new BackupException("no_passphrase", "No usable backup passphrase is set. Set KEEPORT_BACKUP_PASSPHRASE (at least 16 characters) in .env and recreate the container.");
            }
            EnsureWritable();
            CleanStaleFiles();

            var name = FreeFileName(started);
            if (OperatingSystem.IsWindows())
            {
                System.IO.Directory.CreateDirectory(staging);
            }
            else
            {
                System.IO.Directory.CreateDirectory(StagingRoot, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
                System.IO.Directory.CreateDirectory(staging, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
            }
            await _vaults.RunExclusiveAsync(/* Copies the database and the vault files as one consistent state. */ async () =>
            {
                _db.BackupDatabaseTo(Path.Combine(staging, BackupArchive.DatabaseName));
                KeePortDb.MarkRunFinishedIn(Path.Combine(staging, BackupArchive.DatabaseName), runId, name);
                await CopyFolderAsync(Path.Combine(_db.DataDir, "vault"), Path.Combine(staging, "vault"), cancellationToken);
                await CopyFolderAsync(Path.Combine(_db.DataDir, "vault-versions"), Path.Combine(staging, "vault-versions"), cancellationToken);
            }, cancellationToken);
            await CopyFolderAsync(Path.Combine(_db.DataDir, "tls"), Path.Combine(staging, "tls"), cancellationToken);
            await CopyFolderAsync(Path.Combine(_db.DataDir, "keys"), Path.Combine(staging, "keys"), cancellationToken);

            var files = BackupArchive.DescribeFiles(staging);
            var counts = KeePortDb.CountContents(Path.Combine(staging, BackupArchive.DatabaseName));
            var needed = files.Sum(/* Uncompressed size; the backup is at most about that big. */ f => f.Size) + 16L * 1024 * 1024;
            var free = new DriveInfo(_options.Directory).AvailableFreeSpace;
            if (free < needed)
            {
                throw new BackupException("disk_full", $"Not enough free space in the backup folder: about {FormatBytes(needed)} needed, {FormatBytes(free)} free.");
            }
            var manifest = new BackupManifest(BackupFile.CurrentFormatVersion, started, _server.Version, trigger,
                new BackupCounts(counts.Users, counts.Vaults, counts.Versions, counts.AppPasswords, counts.Audit, counts.WebDav, counts.Email), files);

            var target = Path.Combine(_options.Directory, name);
            partial = target + ".partial";
            byte[] dataKey;
            await using (var output = new FileStream(partial, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, useAsync: true))
            {
                dataKey = await BackupFile.WriteAsync(output, passphrase, keyId, _server.Version, started,
                    /* Writes the archive into the encrypting stream. */ (stream, token) => BackupArchive.WriteAsync(stream, staging, manifest, token),
                    cancellationToken, _options.Kdf);
            }
            try
            {
                await CheckFileAsync(partial, dataKey, cancellationToken);
            }
            finally
            {
                CryptographicOperations.ZeroMemory(dataKey);
            }
            File.Move(partial, target);
            partial = null;
            var size = new FileInfo(target).Length;
            _db.FinishBackupRun(runId, DateTimeOffset.UtcNow, true, name, size, null);
            _audit.Record(null, AuditActions.BackupCreated, actor: actor, actorName: actor is null ? "System" : null, targetType: "backup", targetName: name,
                details: $"{Describe(trigger)}, {FormatBytes(size)}, {counts.Users} accounts, {counts.Vaults} vaults");
            _logger.LogInformation("Backup {File} written ({Size}, {Seconds:0.0} s).", name, FormatBytes(size), (DateTimeOffset.UtcNow - started).TotalSeconds);
            ApplyRetention(DateTimeOffset.UtcNow);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            var reason = Explain(ex);
            _db.FinishBackupRun(runId, DateTimeOffset.UtcNow, false, null, null, reason);
            _audit.Record(null, AuditActions.BackupFailed, success: false, actor: actor, actorName: actor is null ? "System" : null, targetType: "backup",
                details: $"{Describe(trigger)}: {reason}");
            _logger.LogError(ex is BackupException ? null : ex, "Backup failed: {Reason}", reason);
            NotifyAdmins(EmailTemplates.Kinds.BackupFailed, new Dictionary<string, string>
            {
                ["time"] = EmailTemplates.FormatTime(started),
                ["reason"] = reason
            });
        }
        catch (OperationCanceledException)
        {
            _db.FinishBackupRun(runId, DateTimeOffset.UtcNow, false, null, null, "KeePort stopped during the backup.");
            throw;
        }
        finally
        {
            TryDelete(staging);
            if (partial is not null)
            {
                TryDelete(partial);
            }
        }
        return _db.ListBackupRuns(500).First(/* This run. */ r => r.Id == runId);
    }

    /// <summary>Checks a backup completely: decrypts every block and compares every file with the manifest.</summary>
    /// <param name="name">The backup's name in the list.</param>
    /// <param name="trigger">"manual" or "weekly".</param>
    /// <param name="actor">Who started it; null for the schedule.</param>
    /// <param name="cancellationToken">Cancels the check.</param>
    /// <exception cref="BackupBusyException">Another job runs.</exception>
    public async Task<BackupRunDto> VerifyAsync(string name, string trigger, UserRecord? actor, CancellationToken cancellationToken)
    {
        using var slot = await EnterAsync(wait: false, cancellationToken);
        var runId = _db.StartBackupRun("verify", trigger, DateTimeOffset.UtcNow, actor?.Username, name);
        try
        {
            var path = ResolvePath(name) ?? throw new BackupException("not_found", "The backup no longer exists.");
            await using var input = File.OpenRead(path);
            var (header, headerBytes) = BackupFile.ReadHeader(input);
            if (_options.Passphrase is not { } passphrase)
            {
                throw new BackupException("no_passphrase", "No usable backup passphrase is set, so the backup cannot be checked.");
            }
            if (header.KeyId != _options.KeyId)
            {
                throw new BackupException("other_passphrase", "The backup was made with another passphrase. It can still be restored with that passphrase.");
            }
            var key = BackupFile.UnwrapKey(header, passphrase);
            try
            {
                await using var payload = BackupFile.OpenPayload(input, headerBytes, header, key);
                await BackupArchive.ReadAsync(payload, null, cancellationToken);
            }
            finally
            {
                CryptographicOperations.ZeroMemory(key);
            }
            _db.FinishBackupRun(runId, DateTimeOffset.UtcNow, true, name, new FileInfo(path).Length, null);
            _audit.Record(null, AuditActions.BackupVerified, actor: actor, actorName: actor is null ? "System" : null, targetType: "backup", targetName: name,
                details: Describe(trigger));
            _logger.LogInformation("Backup {File} checked: complete and readable.", LogText.Clean(name));
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            var reason = Explain(ex);
            _db.FinishBackupRun(runId, DateTimeOffset.UtcNow, false, name, null, reason);
            _audit.Record(null, AuditActions.BackupVerified, success: false, actor: actor, actorName: actor is null ? "System" : null, targetType: "backup",
                targetName: name, details: $"{Describe(trigger)}: {reason}");
            _logger.LogError("Backup check of {File} failed: {Reason}", LogText.Clean(name), LogText.Clean(reason));
            if (ex is not BackupException { Code: "other_passphrase" or "no_passphrase" })
            {
                NotifyAdmins(EmailTemplates.Kinds.BackupFailed, new Dictionary<string, string>
                {
                    ["time"] = EmailTemplates.FormatTime(DateTimeOffset.UtcNow),
                    ["reason"] = $"{name}: {reason}"
                });
            }
        }
        return _db.ListBackupRuns(500).First(/* This run. */ r => r.Id == runId);
    }

    /// <summary>Deletes a backup file.</summary>
    /// <param name="name">The backup's name in the list.</param>
    /// <param name="actor">The administrator.</param>
    /// <returns>False when it does not exist.</returns>
    public bool Delete(string name, UserRecord actor)
    {
        var path = ResolvePath(name);
        if (path is null)
        {
            return false;
        }
        File.Delete(path);
        _audit.Record(null, AuditActions.BackupDeleted, actor: actor, targetType: "backup", targetName: name);
        _logger.LogInformation("Backup {File} deleted by {User}.", LogText.Clean(name), actor.Username);
        return true;
    }

    /// <summary>
    /// Deletes backups older than the retention. The newest successful backup always stays, and uploaded backups are
    /// only removed after 7 days.
    /// </summary>
    /// <param name="now">The current time.</param>
    public void ApplyRetention(DateTimeOffset now)
    {
        var settings = _db.GetBackupSettings();
        var cutoff = now.AddDays(-settings.RetentionDays);
        var backups = ListBackups();
        var newest = backups.Where(/* Own backups. */ b => !b.Uploaded).Select(/* Name. */ b => b.Name).FirstOrDefault();
        foreach (var backup in backups)
        {
            var expired = backup.Uploaded ? backup.CreatedAt < now.AddDays(-7) && FileAge(backup.Name) > TimeSpan.FromDays(7) : backup.CreatedAt < cutoff;
            if (!expired || backup.Name == newest || ResolvePath(backup.Name) is not { } path)
            {
                continue;
            }
            TryDelete(path);
            _audit.Record(null, AuditActions.BackupDeleted, actorName: "System", targetType: "backup", targetName: backup.Name,
                details: backup.Uploaded ? "Uploaded more than 7 days ago" : $"Older than {settings.RetentionDays} days");
            _logger.LogInformation("Backup {File} deleted: older than the retention.", backup.Name);
        }
    }

    /// <summary>How long ago a backup file was written or uploaded.</summary>
    /// <param name="name">The backup's name in the list.</param>
    private TimeSpan FileAge(string name)
        => ResolvePath(name) is { } path ? DateTime.UtcNow - File.GetLastWriteTimeUtc(path) : TimeSpan.Zero;

    /// <summary>Stores an uploaded backup in the "uploaded" folder after checking its header.</summary>
    /// <param name="upload">The uploaded content.</param>
    /// <param name="fileName">The original file name.</param>
    /// <param name="actor">The administrator.</param>
    /// <param name="cancellationToken">Cancels the upload.</param>
    /// <returns>The name in the list.</returns>
    public async Task<string> StoreUploadAsync(Stream upload, string? fileName, UserRecord actor, CancellationToken cancellationToken)
    {
        System.IO.Directory.CreateDirectory(_options.UploadDirectory);
        var baseName = Path.GetFileNameWithoutExtension(fileName ?? "backup");
        var clean = new string(baseName.Select(/* Keeps safe characters. */ c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.' ? c : '-').ToArray()).Trim('.', '-');
        if (clean.Length == 0 || !char.IsAsciiLetterOrDigit(clean[0]))
        {
            clean = "backup-" + clean;
        }
        clean = clean[..Math.Min(clean.Length, 100)];
        var name = clean + BackupFile.Extension;
        for (var i = 2; File.Exists(Path.Combine(_options.UploadDirectory, name)); i++)
        {
            name = $"{clean}-{i}{BackupFile.Extension}";
        }
        var target = Path.Combine(_options.UploadDirectory, name);
        var temp = target + ".partial";
        try
        {
            await using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, useAsync: true))
            {
                await upload.CopyToAsync(output, cancellationToken);
            }
            await using (var check = File.OpenRead(temp))
            {
                BackupFile.ReadHeader(check);
            }
            File.Move(temp, target);
        }
        finally
        {
            TryDelete(temp);
        }
        _audit.Record(null, AuditActions.BackupUploaded, actor: actor, targetType: "backup", targetName: "uploaded/" + name,
            details: FormatBytes(new FileInfo(target).Length));
        return "uploaded/" + name;
    }

    /// <summary>Records a download of a backup file.</summary>
    /// <param name="name">The backup's name.</param>
    /// <param name="context">The request.</param>
    public void RecordDownload(string name, HttpContext context)
        => _audit.Record(context, AuditActions.BackupDownloaded, targetType: "backup", targetName: name);

    /// <summary>The folder in /data where a backup run copies the data before encrypting it.</summary>
    private string StagingRoot => Path.Combine(_db.DataDir, ".backup-staging");

    /// <summary>
    /// Removes leftovers of interrupted runs: copies in /data and partial files older than a day, and at once any
    /// unencrypted copy that versions before 0.35.3 left in the backup folder.
    /// </summary>
    public void CleanStaleFiles()
    {
        if (System.IO.Directory.Exists(StagingRoot))
        {
            foreach (var path in System.IO.Directory.EnumerateDirectories(StagingRoot))
            {
                if (System.IO.Directory.GetLastWriteTimeUtc(path) < DateTime.UtcNow.AddDays(-1))
                {
                    TryDelete(path);
                }
            }
        }
        if (!System.IO.Directory.Exists(_options.Directory))
        {
            return;
        }
        var cutoff = DateTime.UtcNow.AddDays(-1);
        foreach (var folder in new[] { _options.Directory, _options.UploadDirectory })
        {
            if (!System.IO.Directory.Exists(folder))
            {
                continue;
            }
            foreach (var path in System.IO.Directory.EnumerateFileSystemEntries(folder))
            {
                var name = Path.GetFileName(path);
                if (name.StartsWith(".staging-", StringComparison.Ordinal) ||
                    (name.EndsWith(".partial", StringComparison.Ordinal) && File.GetLastWriteTimeUtc(path) < cutoff))
                {
                    TryDelete(path);
                }
            }
        }
    }

    /// <summary>Removes the states kept before a complete restore after 7 days, and abandoned restore previews after a day.</summary>
    public void CleanRestoreLeftovers()
    {
        foreach (var path in System.IO.Directory.EnumerateDirectories(_db.DataDir, RestoreApplier.BeforePrefix + "*"))
        {
            if (System.IO.Directory.GetCreationTimeUtc(path) < DateTime.UtcNow.AddDays(-7))
            {
                TryDelete(path);
                _logger.LogInformation("Removed {Folder}, the state before a restore 7 days ago.", Path.GetFileName(path));
            }
        }
        var work = Path.Combine(_db.DataDir, RestoreApplier.WorkFolder);
        if (System.IO.Directory.Exists(work))
        {
            foreach (var path in System.IO.Directory.EnumerateDirectories(work))
            {
                if (System.IO.Directory.GetLastWriteTimeUtc(path) < DateTime.UtcNow.AddDays(-1))
                {
                    TryDelete(path);
                }
            }
        }
    }

    /// <summary>Sends an e-mail to every active administrator with a confirmed address.</summary>
    /// <param name="kind">The template.</param>
    /// <param name="values">Placeholder values.</param>
    public void NotifyAdmins(string kind, Dictionary<string, string> values)
    {
        try
        {
            foreach (var admin in _db.ListUsers().Where(/* Active admins with a confirmed address. */ u =>
                u.Role == UserRole.Admin && !u.Disabled && u.Email is not null && u.EmailVerifiedAt is not null))
            {
                _mail.Enqueue(kind, admin.Email!, admin.Language, values);
            }
        }
        catch (Exception ex) when (ex is Microsoft.Data.Sqlite.SqliteException or InvalidOperationException or IOException)
        {
            _logger.LogWarning(ex, "Could not queue the e-mail {Kind}.", kind);
        }
    }

    /// <summary>Checks a written file completely with the data key it was written with.</summary>
    /// <param name="path">The file.</param>
    /// <param name="dataKey">The data key.</param>
    /// <param name="cancellationToken">Cancels the check.</param>
    private static async Task CheckFileAsync(string path, byte[] dataKey, CancellationToken cancellationToken)
    {
        await using var input = File.OpenRead(path);
        var (header, headerBytes) = BackupFile.ReadHeader(input);
        await using var payload = BackupFile.OpenPayload(input, headerBytes, header, dataKey);
        await BackupArchive.ReadAsync(payload, null, cancellationToken);
    }

    /// <summary>Makes sure the backup folder exists and is writable.</summary>
    /// <exception cref="BackupException">It is not.</exception>
    private void EnsureWritable()
    {
        if (!IsWritable())
        {
            throw new BackupException("not_writable",
                $"KeePort cannot write to the backup folder {_options.Directory}. Check KEEPORT_BACKUP_PATH and give the folder on the host to UID/GID 1000:1000.");
        }
    }

    /// <summary>A file name for a new backup from the local time and the version, unique in the folder.</summary>
    /// <param name="time">When the backup was made.</param>
    private string FreeFileName(DateTimeOffset time)
    {
        var stem = $"keeport-backup-{TimeZoneInfo.ConvertTime(time, TimeZoneInfo.Local):yyyyMMdd-HHmmss}-v{_server.Version}";
        var name = stem + BackupFile.Extension;
        for (var i = 2; File.Exists(Path.Combine(_options.Directory, name)); i++)
        {
            name = $"{stem}-{i}{BackupFile.Extension}";
        }
        return name;
    }

    /// <summary>Copies a folder recursively; a missing folder is skipped.</summary>
    /// <param name="source">The folder to copy.</param>
    /// <param name="target">The new folder.</param>
    /// <param name="cancellationToken">Cancels the copy.</param>
    private static async Task CopyFolderAsync(string source, string target, CancellationToken cancellationToken)
    {
        if (!System.IO.Directory.Exists(source))
        {
            return;
        }
        foreach (var file in System.IO.Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var name = Path.GetFileName(file);
            if (name.EndsWith(".tmp", StringComparison.Ordinal) || name.EndsWith(".restore-tmp", StringComparison.Ordinal))
            {
                continue;
            }
            var destination = Path.Combine(target, Path.GetRelativePath(source, file));
            System.IO.Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
            await using var from = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 81920, useAsync: true);
            await using var to = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, useAsync: true);
            await from.CopyToAsync(to, cancellationToken);
        }
    }

    /// <summary>Turns an exception into a plain-language reason for the history, the log and the e-mail.</summary>
    /// <param name="ex">The error.</param>
    private string Explain(Exception ex) => ex switch
    {
        BackupException backup => backup.Message,
        BackupCorruptException corrupt => corrupt.Message,
        BackupPassphraseException passphrase => passphrase.Message,
        UnauthorizedAccessException => $"No permission to write to {_options.Directory}. Give the folder on the host to UID/GID 1000:1000.",
        IOException io when io.HResult is 28 or unchecked((int)0x80070070) => $"The disk with the backup folder is full. {io.Message}",
        IOException io => $"Reading or writing files failed: {io.Message}",
        Microsoft.Data.Sqlite.SqliteException sqlite => $"The database could not be copied: {sqlite.Message}",
        _ => $"Unexpected error: {ex.Message}"
    };

    /// <summary>The trigger in words for the audit log.</summary>
    /// <param name="trigger">The trigger.</param>
    private static string Describe(string trigger) => trigger switch
    {
        "schedule" => "Scheduled",
        "manual" => "Started by hand",
        "beforeRestore" => "Before a restore",
        "weekly" => "Weekly check",
        _ => trigger
    };

    /// <summary>Formats a size as KB, MB or GB.</summary>
    /// <param name="bytes">The size in bytes.</param>
    public static string FormatBytes(long bytes) => bytes switch
    {
        >= 1024L * 1024 * 1024 => (bytes / (1024d * 1024 * 1024)).ToString("0.0", CultureInfo.InvariantCulture) + " GB",
        >= 1024L * 1024 => (bytes / (1024d * 1024)).ToString("0.0", CultureInfo.InvariantCulture) + " MB",
        _ => Math.Max(1, (int)Math.Round(bytes / 1024d)).ToString(CultureInfo.InvariantCulture) + " KB"
    };

    /// <summary>Deletes a file or folder, ignoring errors.</summary>
    /// <param name="path">The path.</param>
    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
            else if (System.IO.Directory.Exists(path))
            {
                System.IO.Directory.Delete(path, recursive: true);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // Removed by the next clean-up.
        }
    }
}
