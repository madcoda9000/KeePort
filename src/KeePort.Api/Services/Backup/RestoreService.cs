using System.Security.Cryptography;
using System.Text.Json;
using KeePort.Api.Data;
using KeePort.Api.Security;

namespace KeePort.Api.Services.Backup;

/// <summary>Where a prepared restore comes from.</summary>
/// <param name="FileName">The backup's name in the list.</param>
/// <param name="CreatedAt">When it was made.</param>
/// <param name="PreparedBy">The administrator who prepared it.</param>
public sealed record RestoreMeta(string FileName, DateTimeOffset CreatedAt, string PreparedBy);

/// <summary>A restore cannot be prepared or started; the message says why.</summary>
/// <param name="code">A short code for the admin console.</param>
/// <param name="message">What went wrong and what to do.</param>
public sealed class RestoreException(string code, string message) : Exception(message)
{
    /// <summary>A short code for the admin console.</summary>
    public string Code { get; } = code;
}

/// <summary>
/// Prepares and starts restores. Preparing decrypts and checks a backup, unpacks it into <c>/data/.restore/&lt;token&gt;</c>,
/// brings its database to the current schema and compares it with the current state (the "what if"). Starting makes a
/// backup of the current state, records the plan and restarts KeePort, which applies it before anything else
/// (<see cref="RestoreApplier"/>).
/// </summary>
/// <param name="db">The SQLite store.</param>
/// <param name="backups">The backup service.</param>
/// <param name="server">The running version.</param>
/// <param name="audit">The audit log.</param>
/// <param name="configuration">The application configuration.</param>
/// <param name="lifetime">Stops KeePort for the restart.</param>
/// <param name="logger">The container log.</param>
public sealed class RestoreService(
    KeePortDb db,
    BackupService backups,
    ServerInfo server,
    AuditLog audit,
    IConfiguration configuration,
    IHostApplicationLifetime lifetime,
    ILogger<RestoreService> logger)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>The valid ways to restore a log.</summary>
    public static readonly IReadOnlySet<string> LogModes = new HashSet<string>(StringComparer.Ordinal) { "keep", "merge", "replace" };

    private string WorkDir => Path.Combine(db.DataDir, RestoreApplier.WorkFolder);

    /// <summary>Decrypts, checks and unpacks a backup and returns the "what if" for the signed-in administrator.</summary>
    /// <param name="fileName">The backup's name in the list.</param>
    /// <param name="passphrase">The passphrase; null to use the configured one.</param>
    /// <param name="actor">The signed-in administrator, who is kept.</param>
    /// <param name="cancellationToken">Cancels the preparation.</param>
    /// <exception cref="RestoreException">The backup cannot be used.</exception>
    /// <exception cref="BackupBusyException">Another job runs.</exception>
    public async Task<RestorePreviewDto> PrepareAsync(string fileName, string? passphrase, UserRecord actor, CancellationToken cancellationToken)
    {
        using var slot = await backups.EnterAsync(wait: false, cancellationToken);
        var path = backups.ResolvePath(fileName) ?? throw new RestoreException("not_found", "The backup no longer exists.");
        var token = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        var tokenDir = Path.Combine(WorkDir, token);
        var dataDir = Path.Combine(tokenDir, "data");
        try
        {
            await using var input = File.OpenRead(path);
            var (header, headerBytes) = BackupFile.ReadHeader(input);
            if (ReleaseVersion.TryParse(header.KeePortVersion, out var made) && ReleaseVersion.TryParse(server.Version, out var running) &&
                made is not null && running is not null && made.CompareTo(running) > 0)
            {
                throw new RestoreException("newer_version", $"The backup was made with KeePort {header.KeePortVersion}; this server runs {server.Version}. Update KeePort to {header.KeePortVersion} or newer first.");
            }
            var secret = string.IsNullOrEmpty(passphrase) ? backups.Options.Passphrase : passphrase;
            if (secret is null || (string.IsNullOrEmpty(passphrase) && header.KeyId != backups.Options.KeyId))
            {
                throw new RestoreException("passphrase_required", "Enter the passphrase this backup was made with.");
            }
            byte[] key;
            try
            {
                key = BackupFile.UnwrapKey(header, secret);
            }
            catch (BackupPassphraseException)
            {
                audit.Record(null, AuditActions.RestorePreviewed, success: false, actor: actor, targetType: "backup", targetName: fileName, details: "Wrong passphrase");
                throw new RestoreException("wrong_passphrase", "The passphrase does not open this backup.");
            }

            RemoveOldPreparations();
            Directory.CreateDirectory(dataDir);
            BackupManifest manifest;
            try
            {
                await using var payload = BackupFile.OpenPayload(input, headerBytes, header, key);
                manifest = await BackupArchive.ReadAsync(payload, dataDir, cancellationToken);
            }
            finally
            {
                CryptographicOperations.ZeroMemory(key);
            }
            if (!File.Exists(Path.Combine(dataDir, BackupArchive.DatabaseName)))
            {
                throw new RestoreException("damaged", "The backup holds no database.");
            }
            RestoreCheck.Validate(dataDir);
            Migrate(dataDir);
            await File.WriteAllTextAsync(Path.Combine(tokenDir, "manifest.json"), JsonSerializer.Serialize(manifest, Json), cancellationToken);
            await File.WriteAllTextAsync(Path.Combine(tokenDir, "meta.json"), JsonSerializer.Serialize(new RestoreMeta(fileName, header.CreatedAt, actor.Id), Json), cancellationToken);

            var preview = BuildPreview(token, tokenDir, actor);
            audit.Record(null, AuditActions.RestorePreviewed, actor: actor, targetType: "backup", targetName: fileName,
                details: $"Backup of {header.CreatedAt:yyyy-MM-dd HH:mm} UTC, KeePort {header.KeePortVersion}");
            logger.LogInformation("Restore of {File} prepared by {User}.", LogText.Clean(fileName), actor.Username);
            return preview;
        }
        catch (KeePort.Api.Data.DataTooNewException)
        {
            TryDelete(tokenDir);
            throw new RestoreException("newer_version", "The backup's database is from a newer KeePort. Update KeePort first.");
        }
        catch (Exception ex) when (ex is BackupCorruptException or IOException or UnauthorizedAccessException or InvalidOperationException or Microsoft.Data.Sqlite.SqliteException)
        {
            TryDelete(tokenDir);
            logger.LogWarning(ex, "Restore of {File} could not be prepared.", LogText.Clean(fileName));
            throw new RestoreException("damaged", ex is BackupCorruptException ? ex.Message : $"The backup could not be unpacked: {ex.Message}");
        }
        catch
        {
            TryDelete(tokenDir);
            throw;
        }
    }

    /// <summary>Returns the "what if" of a prepared restore again, e.g. after a reload of the page.</summary>
    /// <param name="token">The prepared backup.</param>
    /// <param name="actor">The signed-in administrator.</param>
    /// <exception cref="RestoreException">The preparation is gone or belongs to another administrator.</exception>
    public RestorePreviewDto GetPreview(string token, UserRecord actor) => BuildPreview(token, PreparedDir(token, actor), actor);

    /// <summary>
    /// Starts a restore: checks the administrator's password and the selection, backs up the current state, records the
    /// plan and stops KeePort with exit code 75. Docker starts it again, and the restore is applied before anything else.
    /// </summary>
    /// <param name="token">The prepared backup.</param>
    /// <param name="mode">"full" or "selection".</param>
    /// <param name="selection">What to restore, for "selection".</param>
    /// <param name="actor">The signed-in administrator.</param>
    /// <param name="cancellationToken">Cancels the backup of the current state.</param>
    /// <exception cref="RestoreException">The request is invalid or the current state could not be backed up.</exception>
    public async Task<RestorePlan> StartAsync(string token, string mode, RestoreSelection? selection, UserRecord actor, CancellationToken cancellationToken)
    {
        var tokenDir = PreparedDir(token, actor);
        if (mode is not ("full" or "selection"))
        {
            throw new RestoreException("invalid_mode", "Choose a complete restore or a selection.");
        }
        if (mode == "selection")
        {
            if (selection is null || selection.Users is null || selection.Vaults is null ||
                !LogModes.Contains(selection.AuditLog ?? "") || !LogModes.Contains(selection.WebDavLog ?? "") || !LogModes.Contains(selection.EmailLog ?? "") ||
                selection.Vaults.Any(/* Valid modes only. */ v => v.Mode is not ("overwrite" or "copy")))
            {
                throw new RestoreException("invalid_selection", "The selection is invalid.");
            }
            if (selection.Users.Count == 0 && selection.Vaults.Count == 0 && !selection.Settings && !selection.Shares &&
                selection.AuditLog == "keep" && selection.WebDavLog == "keep" && selection.EmailLog == "keep")
            {
                throw new RestoreException("empty_selection", "Nothing is selected.");
            }
        }
        var meta = JsonSerializer.Deserialize<RestoreMeta>(await File.ReadAllTextAsync(Path.Combine(tokenDir, "meta.json"), cancellationToken), Json)!;

        using var slot = await backups.EnterAsync(wait: false, cancellationToken);
        if (backups.Options.PassphraseState == BackupPassphraseState.Ok)
        {
            var safety = await backups.CreateAsync("beforeRestore", actor, cancellationToken, holdingGate: true);
            if (safety.Success != true)
            {
                throw new RestoreException("safety_backup_failed", $"The current state could not be backed up, so nothing was restored. {safety.Error}");
            }
        }
        else
        {
            logger.LogWarning("Restore without a backup of the current state: no usable backup passphrase is set.");
        }

        var plan = new RestorePlan(token, mode, mode == "selection" ? selection : null, actor.Id, actor.Username, meta.FileName, meta.CreatedAt, DateTimeOffset.UtcNow);
        await File.WriteAllTextAsync(Path.Combine(tokenDir, "plan.json"), JsonSerializer.Serialize(plan, Json), cancellationToken);
        await File.WriteAllTextAsync(Path.Combine(WorkDir, RestoreApplier.PendingMarker), token, cancellationToken);
        audit.Record(null, AuditActions.RestoreStarted, actor: actor, targetType: "backup", targetName: meta.FileName,
            details: mode == "full" ? "Complete restore" : "Partial restore");
        logger.LogWarning("Restore of {File} ({Mode}) started by {User}: KeePort restarts now to apply it.", LogText.Clean(meta.FileName), mode == "full" ? "full" : "selection", actor.Username);

        backups.Restarting = true;
        Environment.ExitCode = RestoreApplier.RestartExitCode;
        // Gives the response a moment to reach the browser before the server stops.
        _ = Task.Run(/* Stops KeePort shortly after answering. */ async () =>
        {
            await Task.Delay(TimeSpan.FromSeconds(1));
            lifetime.StopApplication();
        });
        return plan;
    }

    /// <summary>Discards a prepared restore.</summary>
    /// <param name="token">The prepared backup.</param>
    /// <param name="actor">The signed-in administrator.</param>
    public void Discard(string token, UserRecord actor)
    {
        try
        {
            // Only the administrator who prepared it can discard it, like every other step of a prepared restore.
            TryDelete(PreparedDir(token, actor));
        }
        catch (RestoreException)
        {
            // Gone already, or someone else's: nothing to do.
        }
    }

    /// <summary>
    /// Reports the result of a restore applied at this start: in the audit log of the restored data and by e-mail to
    /// the administrators.
    /// </summary>
    public void ReportAppliedRestore()
    {
        var result = RestoreApplier.TakeResult(db.DataDir);
        if (result is null)
        {
            return;
        }
        var actor = db.GetUserById(result.Plan.KeptUserId);
        var backupTime = EmailTemplates.FormatTime(result.Plan.BackupCreatedAt);
        if (result.Success)
        {
            audit.Record(null, AuditActions.RestoreCompleted, actor: actor, actorName: actor is null ? result.Plan.ActorName : null, targetType: "backup",
                targetName: result.Plan.FileName, details: $"Backup of {result.Plan.BackupCreatedAt:yyyy-MM-dd HH:mm} UTC. {result.Summary}");
            backups.NotifyAdmins(EmailTemplates.Kinds.RestoreCompleted, new Dictionary<string, string>
            {
                ["file"] = result.Plan.FileName,
                ["backupTime"] = backupTime,
                ["user"] = result.Plan.ActorName,
                ["summary"] = result.Summary
            });
        }
        else
        {
            audit.Record(null, AuditActions.RestoreFailed, success: false, actor: actor, actorName: actor is null ? result.Plan.ActorName : null,
                targetType: "backup", targetName: result.Plan.FileName, details: result.Error);
            backups.NotifyAdmins(EmailTemplates.Kinds.RestoreFailed, new Dictionary<string, string>
            {
                ["file"] = result.Plan.FileName,
                ["backupTime"] = backupTime,
                ["user"] = result.Plan.ActorName,
                ["reason"] = result.Error ?? "?"
            });
        }
    }

    /// <summary>Builds the "what if" from a prepared backup.</summary>
    /// <param name="token">The prepared backup.</param>
    /// <param name="tokenDir">Its folder.</param>
    /// <param name="actor">The signed-in administrator.</param>
    private RestorePreviewDto BuildPreview(string token, string tokenDir, UserRecord actor)
    {
        var manifest = JsonSerializer.Deserialize<BackupManifest>(File.ReadAllText(Path.Combine(tokenDir, "manifest.json")), Json)!;
        var meta = JsonSerializer.Deserialize<RestoreMeta>(File.ReadAllText(Path.Combine(tokenDir, "meta.json")), Json)!;
        var current = RestoreSnapshot.Load(db.DatabasePath);
        var backup = RestoreSnapshot.Load(Path.Combine(tokenDir, "data", BackupArchive.DatabaseName));
        return new RestorePlanner(current, backup, actor.Id).Preview(token, meta.FileName, manifest);
    }

    /// <summary>The folder of a prepared restore, which only the administrator who prepared it may use.</summary>
    /// <param name="token">The token.</param>
    /// <param name="actor">The signed-in administrator.</param>
    private string PreparedDir(string token, UserRecord actor)
    {
        var tokenDir = FindPreparedDir(token);
        if (tokenDir is null || !File.Exists(Path.Combine(tokenDir, "meta.json")))
        {
            throw new RestoreException("expired", "The prepared backup is gone. Choose the backup again.");
        }
        var meta = JsonSerializer.Deserialize<RestoreMeta>(File.ReadAllText(Path.Combine(tokenDir, "meta.json")), Json);
        if (meta?.PreparedBy != actor.Id)
        {
            throw new RestoreException("expired", "The prepared backup is gone. Choose the backup again.");
        }
        return tokenDir;
    }

    /// <summary>
    /// Finds the folder of a prepared restore. The path comes from the folders that exist in the work folder, never from
    /// the token itself, so a token cannot point anywhere else.
    /// </summary>
    /// <param name="token">The token from the request.</param>
    /// <returns>The folder, or null when the token is malformed or nothing was prepared under it.</returns>
    private string? FindPreparedDir(string token)
    {
        if (!IsToken(token) || !Directory.Exists(WorkDir))
        {
            return null;
        }
        return Directory.EnumerateDirectories(WorkDir).FirstOrDefault(/* The folder named like the token. */ dir => string.Equals(Path.GetFileName(dir), token, StringComparison.Ordinal));
    }

    /// <summary>Whether a text is a token this service creates (32 hex digits).</summary>
    /// <param name="token">The text.</param>
    private static bool IsToken(string token) => token.Length == 32 && token.All(char.IsAsciiHexDigitLower);

    /// <summary>Removes earlier preparations; only one restore is prepared at a time.</summary>
    private void RemoveOldPreparations()
    {
        if (!Directory.Exists(WorkDir))
        {
            return;
        }
        foreach (var path in Directory.EnumerateDirectories(WorkDir))
        {
            TryDelete(path);
        }
    }

    /// <summary>Brings the unpacked database to the current schema.</summary>
    /// <param name="dataDir">The unpacked backup.</param>
    private void Migrate(string dataDir)
    {
        var settings = new ConfigurationBuilder().AddConfiguration(configuration)
            .AddInMemoryCollection(new Dictionary<string, string?> { ["KeePort:DataDir"] = dataDir }).Build();
        new KeePortDb(settings).Initialize();
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
    }

    /// <summary>Deletes a folder, ignoring errors.</summary>
    /// <param name="path">The folder.</param>
    private static void TryDelete(string path)
    {
        try
        {
            if (Directory.Exists(path))
            {
                Directory.Delete(path, recursive: true);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // Removed by the daily clean-up.
        }
    }
}
