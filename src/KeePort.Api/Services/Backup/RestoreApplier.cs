using System.Globalization;
using System.Text.Json;
using KeePort.Api.Data;
using KeePort.Api.Security;
using Microsoft.Data.Sqlite;

namespace KeePort.Api.Services.Backup;

/// <summary>Which vault to restore and how.</summary>
/// <param name="Key">The vault's ID in the backup.</param>
/// <param name="Mode">"overwrite" replaces the current vault (its content becomes a new revision), "copy" adds it under a new name.</param>
public sealed record RestoreVaultChoice(string Key, string Mode);

/// <summary>What a partial restore brings back.</summary>
/// <param name="Users">Backup IDs of the accounts to restore.</param>
/// <param name="Vaults">The vaults to restore.</param>
/// <param name="Settings">Whether to restore the settings.</param>
/// <param name="Shares">Whether to restore the secret links.</param>
/// <param name="AuditLog">"keep", "merge" or "replace".</param>
/// <param name="WebDavLog">"keep", "merge" or "replace".</param>
/// <param name="EmailLog">"keep", "merge" or "replace".</param>
public sealed record RestoreSelection(
    IReadOnlyList<string> Users,
    IReadOnlyList<RestoreVaultChoice> Vaults,
    bool Settings,
    bool Shares,
    string AuditLog,
    string WebDavLog,
    string EmailLog);

/// <summary>A restore that waits for the next start of KeePort.</summary>
/// <param name="Token">The prepared backup.</param>
/// <param name="Mode">"full" or "selection".</param>
/// <param name="Selection">What to restore, for "selection".</param>
/// <param name="KeptUserId">The signed-in administrator, never overwritten.</param>
/// <param name="ActorName">Their username, for the log.</param>
/// <param name="FileName">The backup file.</param>
/// <param name="BackupCreatedAt">When the backup was made.</param>
/// <param name="RequestedAt">When the restore was started.</param>
public sealed record RestorePlan(
    string Token,
    string Mode,
    RestoreSelection? Selection,
    string KeptUserId,
    string ActorName,
    string FileName,
    DateTimeOffset BackupCreatedAt,
    DateTimeOffset RequestedAt);

/// <summary>What happened when a restore was applied; read after the start for the audit log and the e-mail.</summary>
/// <param name="Plan">The restore.</param>
/// <param name="Success">Whether it worked.</param>
/// <param name="Error">Why not.</param>
/// <param name="Summary">A short description of what was restored.</param>
/// <param name="FinishedAt">When it ended.</param>
public sealed record RestoreResult(RestorePlan Plan, bool Success, string? Error, string Summary, DateTimeOffset FinishedAt);

/// <summary>
/// Applies a prepared restore when KeePort starts, before the database, the keys and the certificate are used, so no
/// request and no cached setting sees a half-restored state. A failure puts the previous state back.
/// </summary>
public static class RestoreApplier
{
    /// <summary>The folder with prepared restores, inside the data directory.</summary>
    public const string WorkFolder = ".restore";

    /// <summary>The marker that names the restore to apply at the next start.</summary>
    public const string PendingMarker = "pending";

    /// <summary>The result of the last applied restore, read once after the start.</summary>
    public const string ResultFile = "result.json";

    /// <summary>The prefix of the folders that keep the state before a complete restore.</summary>
    public const string BeforePrefix = ".before-restore-";

    /// <summary>
    /// The file that names the previous state while a complete restore swaps the data. If KeePort stops in that moment,
    /// the next start puts the previous state back instead of starting with half the data.
    /// </summary>
    public const string SwapMarker = "swapping";

    /// <summary>The exit code with which KeePort ends to apply a restore; Docker then starts it again.</summary>
    public const int RestartExitCode = 75;

    private static readonly string[] DataItems = ["keeport.db", "keeport.db-wal", "keeport.db-shm", "vault", "vault-versions", "tls", "keys", "webdav-staging"];

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>The tables that hold an account's sign-in data; they are replaced together with the account.</summary>
    private static readonly string[] AuthTables = ["webauthn_credentials", "mfa_recovery_codes", "mfa_pending", "mfa_email_codes", "sessions", "account_tokens", "webauthn_challenges"];

    /// <summary>Applies the pending restore, if there is one; does nothing otherwise.</summary>
    /// <param name="configuration">The application configuration (for the data directory).</param>
    /// <param name="dataDir">The data directory.</param>
    /// <param name="log">Where to write progress (the container log).</param>
    public static void ApplyPending(IConfiguration configuration, string dataDir, TextWriter log)
    {
        var work = Path.Combine(dataDir, WorkFolder);
        RecoverInterruptedSwap(dataDir, work, log);
        var marker = Path.Combine(work, PendingMarker);
        if (!File.Exists(marker))
        {
            return;
        }
        var token = File.ReadAllText(marker).Trim();
        File.Delete(marker);
        var tokenDir = Path.Combine(work, token);
        RestorePlan? plan = null;
        try
        {
            plan = JsonSerializer.Deserialize<RestorePlan>(File.ReadAllText(Path.Combine(tokenDir, "plan.json")), Json)
                ?? throw new InvalidOperationException("The restore plan is empty.");
            Write(log, LogLevel.Warning, $"Applying the {plan.Mode} restore of {LogText.Clean(plan.FileName)} (made {plan.BackupCreatedAt:yyyy-MM-dd HH:mm} UTC), started by {LogText.Clean(plan.ActorName)}.");
            var summary = plan.Mode == "full"
                ? ApplyFull(configuration, dataDir, Path.Combine(tokenDir, "data"), plan)
                : ApplySelection(configuration, dataDir, Path.Combine(tokenDir, "data"), plan);
            WriteResult(work, new RestoreResult(plan, true, null, summary, DateTimeOffset.UtcNow));
            Write(log, LogLevel.Warning, $"Restore done. {summary}");
        }
        catch (Exception ex)
        {
            Write(log, LogLevel.Error, $"Restore FAILED, the previous state was kept. {ex.Message}");
            if (plan is not null)
            {
                WriteResult(work, new RestoreResult(plan, false, ex.Message, string.Empty, DateTimeOffset.UtcNow));
            }
        }
        finally
        {
            TryDeleteDirectory(tokenDir);
        }
    }

    /// <summary>Reads and removes the result of the last restore; null when there is none.</summary>
    /// <param name="dataDir">The data directory.</param>
    public static RestoreResult? TakeResult(string dataDir)
    {
        var path = Path.Combine(dataDir, WorkFolder, ResultFile);
        if (!File.Exists(path))
        {
            return null;
        }
        try
        {
            return JsonSerializer.Deserialize<RestoreResult>(File.ReadAllText(path), Json);
        }
        catch (JsonException)
        {
            return null;
        }
        finally
        {
            File.Delete(path);
        }
    }

    /// <summary>Stores the result for <see cref="TakeResult"/>.</summary>
    /// <param name="work">The restore folder.</param>
    /// <param name="result">The result.</param>
    private static void WriteResult(string work, RestoreResult result)
    {
        Directory.CreateDirectory(work);
        File.WriteAllText(Path.Combine(work, ResultFile), JsonSerializer.Serialize(result, Json));
    }

    /// <summary>
    /// Puts the previous state back when KeePort stopped while a complete restore swapped the data (power cut, killed
    /// container): every data item still in the before-restore folder goes back, replacing what was moved in.
    /// </summary>
    /// <param name="dataDir">The data directory.</param>
    /// <param name="work">The restore folder.</param>
    /// <param name="log">Where to write what happened.</param>
    private static void RecoverInterruptedSwap(string dataDir, string work, TextWriter log)
    {
        var marker = Path.Combine(work, SwapMarker);
        if (!File.Exists(marker))
        {
            return;
        }
        var name = File.ReadAllText(marker).Trim();
        var before = Path.Combine(dataDir, name);
        if (name.StartsWith(BeforePrefix, StringComparison.Ordinal) && !name.Contains('/') && !name.Contains('\\') && Directory.Exists(before))
        {
            SqliteConnection.ClearAllPools();
            foreach (var item in DataItems)
            {
                var saved = Path.Combine(before, item);
                if (File.Exists(saved) || Directory.Exists(saved))
                {
                    TryDeletePath(Path.Combine(dataDir, item));
                    Move(saved, Path.Combine(dataDir, item));
                }
            }
            Write(log, LogLevel.Warning, "A complete restore was interrupted while it swapped the data. The previous state was put back; start the restore again.");
        }
        File.Delete(marker);
    }

    // ---------------------------------------------------------------- complete restore

    /// <summary>
    /// Replaces the data directory with the backup, keeps the previous state in <c>.before-restore-…</c> and copies the
    /// signed-in administrator back in. On any error the previous state is put back.
    /// </summary>
    /// <param name="configuration">The application configuration.</param>
    /// <param name="dataDir">The data directory.</param>
    /// <param name="restored">The extracted backup.</param>
    /// <param name="plan">The restore.</param>
    private static string ApplyFull(IConfiguration configuration, string dataDir, string restored, RestorePlan plan)
    {
        var before = Path.Combine(dataDir, BeforePrefix + DateTimeOffset.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture));
        Directory.CreateDirectory(before);
        SqliteConnection.ClearAllPools();
        var moved = new List<string>();
        var swapMarker = Path.Combine(dataDir, WorkFolder, SwapMarker);
        try
        {
            File.WriteAllText(swapMarker, Path.GetFileName(before));
            foreach (var item in DataItems)
            {
                if (Move(Path.Combine(dataDir, item), Path.Combine(before, item)))
                {
                    moved.Add(item);
                }
            }
            foreach (var item in DataItems)
            {
                Move(Path.Combine(restored, item), Path.Combine(dataDir, item));
            }
            // The swap is complete; from here on, errors are handled below and a stop leaves the restored data in place.
            File.Delete(swapMarker);
            Directory.CreateDirectory(Path.Combine(dataDir, "vault"));
            MergeKeys(Path.Combine(before, "keys"), Path.Combine(dataDir, "keys"));
            Migrate(configuration, dataDir);

            using var connection = OpenWritable(Path.Combine(dataDir, "keeport.db"));
            Execute(connection, "PRAGMA foreign_keys = OFF;");
            Execute(connection, "ATTACH DATABASE @path AS old;", new SqliteParameter("@path", Path.Combine(before, "keeport.db")));
            using (var transaction = connection.BeginTransaction())
            {
                KeepUser(connection, transaction, plan.KeptUserId);
                Execute(connection, transaction, "DELETE FROM sessions WHERE user_id <> @kept;", new SqliteParameter("@kept", plan.KeptUserId));
                Execute(connection, transaction, "DELETE FROM mfa_pending; DELETE FROM webauthn_challenges; DELETE FROM app_state WHERE key = 'setup_token';");
                StopUnsentMail(connection, transaction, "1 = 1");
                // The backup history describes the files in the backup folder, which a restore does not touch.
                var runColumns = CommonColumns(connection, transaction, "backup_runs", "old").Where(/* Renumbered. */ c => c != "id").ToList();
                Execute(connection, transaction, $"""
                    INSERT INTO main.backup_runs ({string.Join(", ", runColumns)})
                    SELECT {string.Join(", ", runColumns.Select(/* Qualified. */ c => "o." + c))} FROM old.backup_runs o
                    WHERE NOT EXISTS (SELECT 1 FROM main.backup_runs r WHERE r.started_at = o.started_at AND r.kind = o.kind);
                    """);
                CheckForeignKeys(connection, transaction);
                transaction.Commit();
            }
            Execute(connection, "DETACH DATABASE old;");
            var counts = KeePortDb.CountContents(Path.Combine(dataDir, "keeport.db"));
            return $"Complete restore: {counts.Users} accounts, {counts.Vaults} vaults, {counts.Versions} versions. The previous state is in {Path.GetFileName(before)}.";
        }
        catch
        {
            SqliteConnection.ClearAllPools();
            foreach (var item in DataItems)
            {
                var current = Path.Combine(dataDir, item);
                if (moved.Contains(item) || File.Exists(current) || Directory.Exists(current))
                {
                    TryDeletePath(current);
                }
            }
            foreach (var item in moved)
            {
                Move(Path.Combine(before, item), Path.Combine(dataDir, item));
            }
            TryDeleteDirectory(before);
            TryDeletePath(swapMarker);
            throw;
        }
    }

    /// <summary>
    /// Puts the signed-in administrator from the previous database (attached as "old") into the restored one: an account
    /// with the same username from the backup is replaced, and its vault permissions, app passwords and secret links
    /// move to the kept account.
    /// </summary>
    /// <param name="connection">The restored database with "old" attached.</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="keptId">The kept account's ID.</param>
    private static void KeepUser(SqliteConnection connection, SqliteTransaction transaction, string keptId)
    {
        var username = Scalar(connection, transaction, "SELECT username FROM old.users WHERE id = @id;", new SqliteParameter("@id", keptId))
            ?? throw new InvalidOperationException("The signed-in administrator no longer exists.");
        var same = Scalar(connection, transaction, "SELECT id FROM main.users WHERE username = @name COLLATE NOCASE AND id <> @id;",
            new SqliteParameter("@name", username), new SqliteParameter("@id", keptId));
        if (same is not null)
        {
            Repoint(connection, transaction, same, keptId);
            DeleteUserRows(connection, transaction, same);
        }
        foreach (var table in AuthTables)
        {
            Execute(connection, transaction, $"DELETE FROM main.{table} WHERE user_id = @id;", new SqliteParameter("@id", keptId));
        }
        Execute(connection, transaction, "DELETE FROM main.users WHERE id = @id;", new SqliteParameter("@id", keptId));
        CopyRows(connection, transaction, "users", "old", "id = @id", new SqliteParameter("@id", keptId));
        foreach (var table in new[] { "webauthn_credentials", "mfa_recovery_codes", "sessions", "webdav_credentials" })
        {
            CopyRows(connection, transaction, table, "old", "user_id = @id", new SqliteParameter("@id", keptId));
        }
    }

    /// <summary>Moves an account's vault permissions, app passwords, secret links and sharing exceptions to another account.</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="fromId">The account that goes away.</param>
    /// <param name="toId">The account that takes over.</param>
    private static void Repoint(SqliteConnection connection, SqliteTransaction transaction, string fromId, string toId)
    {
        foreach (var (table, column) in new[] { ("vault_permissions", "user_id"), ("webdav_credentials", "user_id"), ("shares", "owner_user_id"), ("share_user_overrides", "user_id") })
        {
            Execute(connection, transaction, $"UPDATE OR IGNORE main.{table} SET {column} = @to WHERE {column} = @from;",
                new SqliteParameter("@to", toId), new SqliteParameter("@from", fromId));
            Execute(connection, transaction, $"DELETE FROM main.{table} WHERE {column} = @from;", new SqliteParameter("@from", fromId));
        }
    }

    /// <summary>Deletes an account and its sign-in data (with foreign keys off, so dependent rows are removed by hand).</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="userId">The account.</param>
    private static void DeleteUserRows(SqliteConnection connection, SqliteTransaction transaction, string userId)
    {
        foreach (var table in AuthTables)
        {
            Execute(connection, transaction, $"DELETE FROM main.{table} WHERE user_id = @id;", new SqliteParameter("@id", userId));
        }
        Execute(connection, transaction, "DELETE FROM main.users WHERE id = @id;", new SqliteParameter("@id", userId));
    }

    // ---------------------------------------------------------------- partial restore

    /// <summary>
    /// Brings back the selected accounts, vaults, settings, secret links and logs into the current state, in one
    /// transaction. Vault files are written next to their targets first and swapped in after the commit.
    /// </summary>
    /// <param name="configuration">The application configuration.</param>
    /// <param name="dataDir">The data directory.</param>
    /// <param name="restored">The extracted backup.</param>
    /// <param name="plan">The restore.</param>
    private static string ApplySelection(IConfiguration configuration, string dataDir, string restored, RestorePlan plan)
    {
        var selection = plan.Selection ?? throw new InvalidOperationException("Nothing was selected.");
        Migrate(configuration, dataDir);
        Migrate(configuration, restored);
        MergeKeys(Path.Combine(restored, "keys"), Path.Combine(dataDir, "keys"));

        var livePath = Path.Combine(dataDir, "keeport.db");
        var current = RestoreSnapshot.Load(livePath);
        var backup = RestoreSnapshot.Load(Path.Combine(restored, "keeport.db"));
        var planner = new RestorePlanner(current, backup, plan.KeptUserId);
        var now = DateTimeOffset.UtcNow;
        var staged = new List<(string Temp, string Target)>();
        var summary = new List<string>();

        SqliteConnection.ClearAllPools();
        using var connection = OpenWritable(livePath);
        Execute(connection, "PRAGMA foreign_keys = OFF;");
        Execute(connection, "ATTACH DATABASE @path AS b;", new SqliteParameter("@path", Path.Combine(restored, "keeport.db")));
        try
        {
            using var transaction = connection.BeginTransaction();
            Execute(connection, transaction, """
                CREATE TEMP TABLE user_map (b_id TEXT PRIMARY KEY, l_id TEXT NOT NULL);
                CREATE TEMP TABLE vault_map (b_id TEXT PRIMARY KEY, l_id TEXT NOT NULL);
                """);

            // Accounts: the kept administrator and existing accounts keep their IDs; selected new accounts are added.
            var selectedUsers = selection.Users.ToHashSet(StringComparer.Ordinal);
            var restoredUsers = 0;
            foreach (var user in backup.Users.Values)
            {
                var match = planner.MatchUser(user);
                string? liveId = match?.Id;
                if (match is null && selectedUsers.Contains(user.Id))
                {
                    liveId = current.Users.ContainsKey(user.Id) ? Guid.NewGuid().ToString("N") : user.Id;
                }
                if (liveId is not null)
                {
                    Execute(connection, transaction, "INSERT INTO user_map (b_id, l_id) VALUES (@b, @l);", new SqliteParameter("@b", user.Id), new SqliteParameter("@l", liveId));
                }
                if (liveId is null || !selectedUsers.Contains(user.Id) || liveId == plan.KeptUserId)
                {
                    continue;
                }
                RestoreUser(connection, transaction, user.Id, liveId, exists: match is not null);
                restoredUsers++;
            }

            // Vaults matched to the current ones, so permissions can be mapped even for vaults that are not restored.
            foreach (var vault in backup.Vaults.Values)
            {
                if (planner.MatchVault(vault) is { } match)
                {
                    Execute(connection, transaction, "INSERT INTO vault_map (b_id, l_id) VALUES (@b, @l);", new SqliteParameter("@b", vault.Id), new SqliteParameter("@l", match.Id));
                }
            }
            var (maxVersions, _) = ReadVersionSettings(connection, transaction);
            var restoredVaults = 0;
            foreach (var choice in selection.Vaults)
            {
                if (!backup.Vaults.TryGetValue(choice.Key, out var vault))
                {
                    continue;
                }
                var match = planner.MatchVault(vault);
                var liveId = choice.Mode != "copy" && match is not null
                    ? OverwriteVault(connection, transaction, dataDir, restored, vault, match, plan, maxVersions, now, staged)
                    : AddVault(connection, transaction, dataDir, restored, vault, current, copy: choice.Mode == "copy" || match is not null, plan, now, staged);
                Execute(connection, transaction, "INSERT OR REPLACE INTO vault_map (b_id, l_id) VALUES (@b, @l);", new SqliteParameter("@b", vault.Id), new SqliteParameter("@l", liveId));
                // The vault's permissions as in the backup, for accounts that exist afterwards.
                Execute(connection, transaction, "DELETE FROM main.vault_permissions WHERE file_id = @l;", new SqliteParameter("@l", liveId));
                Execute(connection, transaction, """
                    INSERT OR REPLACE INTO main.vault_permissions (file_id, user_id, permission, updated_at)
                    SELECT @l, m.l_id, p.permission, p.updated_at FROM b.vault_permissions p JOIN user_map m ON m.b_id = p.user_id
                    WHERE p.file_id = @b AND EXISTS (SELECT 1 FROM main.users u WHERE u.id = m.l_id);
                    """, new SqliteParameter("@l", liveId), new SqliteParameter("@b", vault.Id));
                restoredVaults++;
            }

            // Selected accounts get their permissions as in the backup, for vaults that exist afterwards.
            foreach (var userId in selectedUsers)
            {
                var liveId = Scalar(connection, transaction, "SELECT l_id FROM user_map WHERE b_id = @b;", new SqliteParameter("@b", userId));
                if (liveId is null || liveId == plan.KeptUserId)
                {
                    continue;
                }
                Execute(connection, transaction, "DELETE FROM main.vault_permissions WHERE user_id = @l;", new SqliteParameter("@l", liveId));
                Execute(connection, transaction, """
                    INSERT OR REPLACE INTO main.vault_permissions (file_id, user_id, permission, updated_at)
                    SELECT v.l_id, @l, p.permission, p.updated_at FROM b.vault_permissions p JOIN vault_map v ON v.b_id = p.file_id
                    WHERE p.user_id = @b AND EXISTS (SELECT 1 FROM main.vault_files f WHERE f.id = v.l_id);
                    """, new SqliteParameter("@l", liveId), new SqliteParameter("@b", userId));
            }
            summary.Add($"{restoredUsers} accounts, {restoredVaults} vaults");

            if (selection.Settings)
            {
                foreach (var key in RestoreSnapshot.SettingKeys)
                {
                    Execute(connection, transaction, "DELETE FROM main.app_state WHERE key = @k;", new SqliteParameter("@k", key));
                    Execute(connection, transaction, "INSERT INTO main.app_state (key, value) SELECT key, value FROM b.app_state WHERE key = @k;", new SqliteParameter("@k", key));
                }
                Execute(connection, transaction, """
                    DELETE FROM main.rate_limit_settings;
                    INSERT INTO main.rate_limit_settings (id, auth_per_minute, webdav_per_minute) SELECT id, auth_per_minute, webdav_per_minute FROM b.rate_limit_settings;
                    DELETE FROM main.share_vault_blocks;
                    INSERT OR IGNORE INTO main.share_vault_blocks (vault_file_id) SELECT COALESCE(v.l_id, s.vault_file_id) FROM b.share_vault_blocks s LEFT JOIN vault_map v ON v.b_id = s.vault_file_id;
                    INSERT OR REPLACE INTO main.share_user_overrides (user_id, mode) SELECT m.l_id, o.mode FROM b.share_user_overrides o JOIN user_map m ON m.b_id = o.user_id
                    WHERE EXISTS (SELECT 1 FROM main.users u WHERE u.id = m.l_id);
                    """);
                summary.Add("settings");
            }

            if (selection.Shares)
            {
                var columns = CommonColumns(connection, transaction, "shares", "b").Where(/* Owner and vault are mapped below. */ c => c is not ("owner_user_id" or "vault_file_id")).ToList();
                Execute(connection, transaction, $"""
                    INSERT OR IGNORE INTO main.shares ({string.Join(", ", columns)}, owner_user_id, vault_file_id)
                    SELECT {string.Join(", ", columns.Select(/* Qualified. */ c => "s." + c))}, m.l_id, COALESCE(v.l_id, s.vault_file_id)
                    FROM b.shares s JOIN user_map m ON m.b_id = s.owner_user_id LEFT JOIN vault_map v ON v.b_id = s.vault_file_id
                    WHERE EXISTS (SELECT 1 FROM main.users u WHERE u.id = m.l_id);
                    """);
                summary.Add("secret links");
            }

            foreach (var (log, mode) in new[] { ("audit", selection.AuditLog), ("webdav", selection.WebDavLog), ("email", selection.EmailLog) })
            {
                if (mode is "merge" or "replace")
                {
                    RestoreLog(connection, transaction, log, mode == "replace", now);
                    summary.Add($"{log} log ({mode})");
                }
            }

            Execute(connection, transaction, "DELETE FROM main.mfa_pending; DELETE FROM main.webauthn_challenges;");
            CheckForeignKeys(connection, transaction);
            transaction.Commit();
        }
        catch
        {
            foreach (var (temp, _) in staged)
            {
                TryDeletePath(temp);
            }
            throw;
        }
        finally
        {
            Execute(connection, "DETACH DATABASE b;");
        }

        foreach (var (temp, target) in staged)
        {
            File.Move(temp, target, overwrite: true);
        }
        return "Partial restore: " + string.Join(", ", summary) + ".";
    }

    /// <summary>Restores one account: adds it or overwrites the current one, with its sign-in data and app passwords.</summary>
    /// <param name="connection">The database with the backup attached as "b".</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="backupId">The account's ID in the backup.</param>
    /// <param name="liveId">The account's ID after the restore.</param>
    /// <param name="exists">Whether it exists now.</param>
    private static void RestoreUser(SqliteConnection connection, SqliteTransaction transaction, string backupId, string liveId, bool exists)
    {
        var columns = CommonColumns(connection, transaction, "users", "b").Where(/* The ID stays. */ c => c != "id").ToList();
        if (exists)
        {
            var assignments = string.Join(", ", columns.Select(/* Takes the backup's value. */ c => $"{c} = (SELECT {c} FROM b.users WHERE id = @b)"));
            Execute(connection, transaction, $"UPDATE main.users SET {assignments} WHERE id = @l;", new SqliteParameter("@b", backupId), new SqliteParameter("@l", liveId));
            var credentials = $"SELECT id FROM main.webdav_credentials WHERE user_id = '{liveId.Replace("'", "''")}'";
            Execute(connection, transaction, $"DELETE FROM main.webdav_read_state WHERE credential_id IN ({credentials});");
            Execute(connection, transaction, "DELETE FROM main.webdav_credentials WHERE user_id = @l;", new SqliteParameter("@l", liveId));
            foreach (var table in AuthTables)
            {
                Execute(connection, transaction, $"DELETE FROM main.{table} WHERE user_id = @l;", new SqliteParameter("@l", liveId));
            }
        }
        else
        {
            Execute(connection, transaction, $"INSERT INTO main.users (id, {string.Join(", ", columns)}) SELECT @l, {string.Join(", ", columns)} FROM b.users WHERE id = @b;",
                new SqliteParameter("@b", backupId), new SqliteParameter("@l", liveId));
        }
        foreach (var table in new[] { "webauthn_credentials", "mfa_recovery_codes", "webdav_credentials" })
        {
            var tableColumns = CommonColumns(connection, transaction, table, "b").Where(/* Mapped below. */ c => c != "user_id").ToList();
            Execute(connection, transaction, $"""
                INSERT OR IGNORE INTO main.{table} ({string.Join(", ", tableColumns)}, user_id)
                SELECT {string.Join(", ", tableColumns)}, @l FROM b.{table} WHERE user_id = @b;
                """, new SqliteParameter("@b", backupId), new SqliteParameter("@l", liveId));
        }
        // What each restored app password last downloaded, for vaults that exist; protects against blind overwrites.
        Execute(connection, transaction, """
            INSERT OR IGNORE INTO main.webdav_read_state (credential_id, file_id, etag, updated_at)
            SELECT r.credential_id, r.file_id, r.etag, r.updated_at FROM b.webdav_read_state r
            JOIN b.webdav_credentials c ON c.id = r.credential_id
            WHERE c.user_id = @b AND EXISTS (SELECT 1 FROM main.webdav_credentials w WHERE w.id = r.credential_id AND w.user_id = @l)
              AND EXISTS (SELECT 1 FROM main.vault_files f WHERE f.id = r.file_id);
            """, new SqliteParameter("@b", backupId), new SqliteParameter("@l", liveId));
    }

    /// <summary>
    /// Replaces a current vault with the backup's: a different content becomes a new revision (the current one is kept as
    /// an earlier version), and name and recycle-bin state follow the backup.
    /// </summary>
    /// <returns>The vault's ID.</returns>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="dataDir">The data directory.</param>
    /// <param name="restored">The extracted backup.</param>
    /// <param name="vault">The backup's vault.</param>
    /// <param name="match">The current vault.</param>
    /// <param name="plan">The restore.</param>
    /// <param name="maxVersions">How many versions are kept; 0 means versions are off.</param>
    /// <param name="now">The current time.</param>
    /// <param name="staged">Collects files to swap in after the commit.</param>
    private static string OverwriteVault(SqliteConnection connection, SqliteTransaction transaction, string dataDir, string restored,
        RestoreVault vault, RestoreVault match, RestorePlan plan, int maxVersions, DateTimeOffset now, List<(string, string)> staged)
    {
        if (match.Sha256 != vault.Sha256)
        {
            var target = Path.Combine(dataDir, "vault", match.StoredName);
            if (maxVersions > 0 && File.Exists(target))
            {
                var versionPath = Path.Combine(dataDir, "vault-versions", match.Id, match.Revision.ToString(CultureInfo.InvariantCulture) + ".kdbx");
                Directory.CreateDirectory(Path.GetDirectoryName(versionPath)!);
                File.Copy(target, versionPath, overwrite: true);
                Execute(connection, transaction, """
                    INSERT INTO main.vault_revisions (file_id, revision, size, sha256, saved_at, saved_by, saved_by_name, source, archived)
                    VALUES (@id, @rev, @size, @sha, @at, NULL, NULL, NULL, 1)
                    ON CONFLICT(file_id, revision) DO UPDATE SET archived = 1;
                    """, new SqliteParameter("@id", match.Id), new SqliteParameter("@rev", match.Revision), new SqliteParameter("@size", match.Size),
                    new SqliteParameter("@sha", match.Sha256), new SqliteParameter("@at", match.UpdatedAt.ToString("O")));
            }
            staged.Add((Stage(Path.Combine(restored, "vault", vault.StoredName), target), target));
            var revision = match.Revision + 1;
            Execute(connection, transaction, """
                UPDATE main.vault_files SET size = @size, sha256 = @sha, revision = @rev, etag = @etag, updated_at = @at, updated_by = @by WHERE id = @id;
                INSERT OR REPLACE INTO main.vault_revisions (file_id, revision, size, sha256, saved_at, saved_by, saved_by_name, source, archived)
                VALUES (@id, @rev, @size, @sha, @at, @by, @byName, @source, 0);
                """, new SqliteParameter("@id", match.Id), new SqliteParameter("@size", vault.Size), new SqliteParameter("@sha", vault.Sha256),
                new SqliteParameter("@rev", revision), new SqliteParameter("@etag", VaultService.BuildETag(vault.Sha256, revision)),
                new SqliteParameter("@at", now.ToString("O")), new SqliteParameter("@by", plan.KeptUserId), new SqliteParameter("@byName", plan.ActorName),
                new SqliteParameter("@source", RestoreSource(plan)));
        }
        var nameTaken = Scalar(connection, transaction, "SELECT id FROM main.vault_files WHERE name = @name COLLATE NOCASE AND id <> @id AND deleted_at IS NULL;",
            new SqliteParameter("@name", vault.Name), new SqliteParameter("@id", match.Id)) is not null;
        Execute(connection, transaction, """
            UPDATE main.vault_files SET name = CASE WHEN @taken THEN name ELSE @name END,
                deleted_at = (SELECT deleted_at FROM b.vault_files WHERE id = @b) WHERE id = @id;
            """, new SqliteParameter("@taken", nameTaken ? 1 : 0), new SqliteParameter("@name", vault.Name),
            new SqliteParameter("@b", vault.Id), new SqliteParameter("@id", match.Id));
        return match.Id;
    }

    /// <summary>
    /// Adds a vault from the backup: with its versions when it does not exist now, or as a copy under a new name with
    /// only the backup's content as revision 1.
    /// </summary>
    /// <returns>The new vault's ID.</returns>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="dataDir">The data directory.</param>
    /// <param name="restored">The extracted backup.</param>
    /// <param name="vault">The backup's vault.</param>
    /// <param name="current">The current state, for free IDs and names.</param>
    /// <param name="copy">Whether to add it as a copy.</param>
    /// <param name="plan">The restore.</param>
    /// <param name="now">The current time.</param>
    /// <param name="staged">Collects files to swap in after the commit.</param>
    private static string AddVault(SqliteConnection connection, SqliteTransaction transaction, string dataDir, string restored,
        RestoreVault vault, RestoreSnapshot current, bool copy, RestorePlan plan, DateTimeOffset now, List<(string, string)> staged)
    {
        var id = !copy && !current.Vaults.ContainsKey(vault.Id) ? vault.Id : Guid.NewGuid().ToString("N");
        var storedName = id + ".kdbx";
        var target = Path.Combine(dataDir, "vault", storedName);
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        staged.Add((Stage(Path.Combine(restored, "vault", vault.StoredName), target), target));
        if (!copy)
        {
            var columns = CommonColumns(connection, transaction, "vault_files", "b").Where(/* Set below. */ c => c is not ("id" or "stored_name")).ToList();
            Execute(connection, transaction, $"""
                INSERT INTO main.vault_files (id, stored_name, {string.Join(", ", columns)})
                SELECT @id, @stored, {string.Join(", ", columns)} FROM b.vault_files WHERE id = @b;
                INSERT OR REPLACE INTO main.vault_revisions (file_id, revision, size, sha256, saved_at, saved_by, saved_by_name, source, archived)
                SELECT @id, revision, size, sha256, saved_at, saved_by, saved_by_name, source, archived FROM b.vault_revisions WHERE file_id = @b;
                """, new SqliteParameter("@id", id), new SqliteParameter("@stored", storedName), new SqliteParameter("@b", vault.Id));
            var versions = Path.Combine(restored, "vault-versions", vault.Id);
            if (Directory.Exists(versions))
            {
                var targetVersions = Path.Combine(dataDir, "vault-versions", id);
                Directory.CreateDirectory(targetVersions);
                foreach (var file in Directory.EnumerateFiles(versions, "*.kdbx"))
                {
                    var versionTarget = Path.Combine(targetVersions, Path.GetFileName(file));
                    staged.Add((Stage(file, versionTarget), versionTarget));
                }
            }
            return id;
        }

        var name = FreeName(connection, transaction, vault.Name, plan.BackupCreatedAt);
        Execute(connection, transaction, """
            INSERT INTO main.vault_files (id, name, stored_name, size, sha256, revision, etag, created_at, updated_at, deleted_at, created_by, updated_by)
            VALUES (@id, @name, @stored, @size, @sha, 1, @etag, @at, @at, NULL, @by, @by);
            INSERT INTO main.vault_revisions (file_id, revision, size, sha256, saved_at, saved_by, saved_by_name, source, archived)
            VALUES (@id, 1, @size, @sha, @at, @by, @byName, @source, 0);
            """, new SqliteParameter("@id", id), new SqliteParameter("@name", name), new SqliteParameter("@stored", storedName),
            new SqliteParameter("@size", vault.Size), new SqliteParameter("@sha", vault.Sha256), new SqliteParameter("@etag", VaultService.BuildETag(vault.Sha256, 1)),
            new SqliteParameter("@at", now.ToString("O")), new SqliteParameter("@by", plan.KeptUserId), new SqliteParameter("@byName", plan.ActorName),
            new SqliteParameter("@source", RestoreSource(plan)));
        return id;
    }

    /// <summary>A vault name that is not taken yet, e.g. "Family (backup 2026-12-06).kdbx".</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="name">The backup's name.</param>
    /// <param name="backupDate">When the backup was made.</param>
    private static string FreeName(SqliteConnection connection, SqliteTransaction transaction, string name, DateTimeOffset backupDate)
    {
        var stem = name.EndsWith(".kdbx", StringComparison.OrdinalIgnoreCase) ? name[..^5] : name;
        var date = backupDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        for (var i = 1; ; i++)
        {
            var candidate = i == 1 ? $"{stem} (backup {date}).kdbx" : $"{stem} (backup {date}, {i}).kdbx";
            if (Scalar(connection, transaction, "SELECT id FROM main.vault_files WHERE name = @name COLLATE NOCASE;", new SqliteParameter("@name", candidate)) is null)
            {
                return candidate;
            }
        }
    }

    /// <summary>The source shown in a vault's version list for content that came from a backup.</summary>
    /// <param name="plan">The restore.</param>
    private static string RestoreSource(RestorePlan plan)
        => $"Restore from backup of {plan.BackupCreatedAt.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)} UTC";

    /// <summary>
    /// Restores one log. "replace" takes the backup's entries; "merge" adds the backup's entries that are missing now.
    /// Either way the table is rewritten in time order. Unsent e-mails from the backup are marked as not sent.
    /// </summary>
    /// <param name="connection">The database with the backup attached as "b".</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="log">"audit", "webdav" or "email".</param>
    /// <param name="replace">Whether to replace instead of merging.</param>
    /// <param name="now">The current time.</param>
    private static void RestoreLog(SqliteConnection connection, SqliteTransaction transaction, string log, bool replace, DateTimeOffset now)
    {
        var (table, timeColumn) = RestoreSnapshot.LogTables[log];
        var columns = CommonColumns(connection, transaction, table, "b").Where(/* Renumbered. */ c => c != "id").ToList();
        var list = string.Join(", ", columns);
        var match = string.Join(" AND ", columns.Select(/* Same value, NULL included. */ c => $"x.{c} IS s.{c}"));
        Execute(connection, transaction, $"""
            CREATE TEMP TABLE log_merge AS SELECT {list}, 0 AS from_backup FROM main.{table} WHERE 0;
            {(replace ? "" : $"INSERT INTO log_merge SELECT {list}, 0 FROM main.{table};")}
            INSERT INTO log_merge SELECT {string.Join(", ", columns.Select(/* Qualified. */ c => "s." + c))}, 1 FROM b.{table} s
            {(replace ? "" : $"WHERE NOT EXISTS (SELECT 1 FROM main.{table} x WHERE {match})")};
            """);
        if (log == "email")
        {
            Execute(connection, transaction, """
                UPDATE log_merge SET failed_at = @now, last_error = 'Not sent: restored from a backup.'
                WHERE from_backup = 1 AND sent_at IS NULL AND failed_at IS NULL;
                """, new SqliteParameter("@now", now.ToString("O")));
        }
        Execute(connection, transaction, $"""
            DELETE FROM main.{table};
            INSERT INTO main.{table} ({list}) SELECT {list} FROM log_merge ORDER BY {timeColumn};
            DROP TABLE log_merge;
            """);
    }

    /// <summary>Marks e-mails that were waiting in the backup as not sent, so a restore never sends old e-mails.</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="where">Which rows.</param>
    private static void StopUnsentMail(SqliteConnection connection, SqliteTransaction transaction, string where)
        => Execute(connection, transaction, $"""
            UPDATE main.email_outbox SET failed_at = @now, last_error = 'Not sent: restored from a backup.'
            WHERE sent_at IS NULL AND failed_at IS NULL AND {where};
            """, new SqliteParameter("@now", DateTimeOffset.UtcNow.ToString("O")));

    // ---------------------------------------------------------------- helpers

    /// <summary>Copies a file next to its target under a temporary name and returns that name.</summary>
    /// <param name="source">The file from the backup.</param>
    /// <param name="target">Where it goes after the commit.</param>
    private static string Stage(string source, string target)
    {
        var temp = target + ".restore-tmp";
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        File.Copy(source, temp, overwrite: true);
        return temp;
    }

    /// <summary>
    /// Adds the backup's data-protection keys to the current ones, so secrets protected with either (SMTP password,
    /// TOTP secrets) can be read afterwards. Existing keys are never replaced.
    /// </summary>
    /// <param name="from">The keys to add.</param>
    /// <param name="to">The key folder in use.</param>
    private static void MergeKeys(string from, string to)
    {
        if (!Directory.Exists(from))
        {
            return;
        }
        Directory.CreateDirectory(to);
        foreach (var file in Directory.EnumerateFiles(from, "*.xml"))
        {
            var target = Path.Combine(to, Path.GetFileName(file));
            if (!File.Exists(target))
            {
                File.Copy(file, target);
            }
        }
    }

    /// <summary>Brings a database to the current schema, as a normal start would.</summary>
    /// <param name="configuration">The application configuration.</param>
    /// <param name="dataDir">The folder with keeport.db.</param>
    private static void Migrate(IConfiguration configuration, string dataDir)
    {
        var settings = new ConfigurationBuilder().AddConfiguration(configuration)
            .AddInMemoryCollection(new Dictionary<string, string?> { ["KeePort:DataDir"] = dataDir }).Build();
        new KeePortDb(settings).Initialize();
        SqliteConnection.ClearAllPools();
    }

    /// <summary>Reads how many versions are kept per vault.</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    private static (int MaxCount, int MaxDays) ReadVersionSettings(SqliteConnection connection, SqliteTransaction transaction)
    {
        /* Reads one whole number from app_state. */
        int Read(string key, int fallback)
            => int.TryParse(Scalar(connection, transaction, "SELECT value FROM main.app_state WHERE key = @k;", new SqliteParameter("@k", key)),
                NumberStyles.None, CultureInfo.InvariantCulture, out var value) ? value : fallback;
        return (Read("version_max_count", KeePortDb.DefaultVersionMaxCount), Read("version_max_days", KeePortDb.DefaultVersionMaxDays));
    }

    /// <summary>Fails when rows point to accounts or vaults that do not exist.</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    private static void CheckForeignKeys(SqliteConnection connection, SqliteTransaction transaction)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "PRAGMA main.foreign_key_check;";
        using var reader = command.ExecuteReader();
        if (reader.Read())
        {
            throw new InvalidOperationException($"The restored data is inconsistent (table {reader.GetString(0)} refers to {reader.GetString(2)}).");
        }
    }

    /// <summary>The columns a table has in both the current database and an attached one.</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="table">The table.</param>
    /// <param name="other">The attached schema.</param>
    private static List<string> CommonColumns(SqliteConnection connection, SqliteTransaction transaction, string table, string other)
    {
        var main = Columns(connection, transaction, "main", table);
        return Columns(connection, transaction, other, table).Where(main.Contains).ToList();
    }

    /// <summary>The columns of a table.</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="schema">The schema.</param>
    /// <param name="table">The table.</param>
    private static List<string> Columns(SqliteConnection connection, SqliteTransaction transaction, string schema, string table)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = $"PRAGMA {schema}.table_info({table});";
        using var reader = command.ExecuteReader();
        var columns = new List<string>();
        while (reader.Read())
        {
            columns.Add(reader.GetString(1));
        }
        return columns;
    }

    /// <summary>Copies the rows of a table from an attached database that match a condition.</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The open transaction.</param>
    /// <param name="table">The table.</param>
    /// <param name="from">The attached schema.</param>
    /// <param name="where">The condition.</param>
    /// <param name="parameters">Its parameters.</param>
    private static void CopyRows(SqliteConnection connection, SqliteTransaction transaction, string table, string from, string where, params SqliteParameter[] parameters)
    {
        var columns = string.Join(", ", CommonColumns(connection, transaction, table, from));
        Execute(connection, transaction, $"INSERT OR IGNORE INTO main.{table} ({columns}) SELECT {columns} FROM {from}.{table} WHERE {where};", parameters);
    }

    /// <summary>Opens a database for writing.</summary>
    /// <param name="path">The database file.</param>
    private static SqliteConnection OpenWritable(string path)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = SqliteOpenMode.ReadWrite,
            Pooling = false
        }.ToString());
        connection.Open();
        return connection;
    }

    /// <summary>Runs SQL without a transaction.</summary>
    /// <param name="connection">The database.</param>
    /// <param name="sql">The statements.</param>
    /// <param name="parameters">Their parameters.</param>
    private static void Execute(SqliteConnection connection, string sql, params SqliteParameter[] parameters)
    {
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.Parameters.AddRange(parameters);
        command.ExecuteNonQuery();
    }

    /// <summary>Runs SQL in a transaction.</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The transaction.</param>
    /// <param name="sql">The statements.</param>
    /// <param name="parameters">Their parameters.</param>
    private static void Execute(SqliteConnection connection, SqliteTransaction transaction, string sql, params SqliteParameter[] parameters)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        command.Parameters.AddRange(parameters);
        command.ExecuteNonQuery();
    }

    /// <summary>Returns the first value of a query as text, or null.</summary>
    /// <param name="connection">The database.</param>
    /// <param name="transaction">The transaction.</param>
    /// <param name="sql">The query.</param>
    /// <param name="parameters">Its parameters.</param>
    private static string? Scalar(SqliteConnection connection, SqliteTransaction transaction, string sql, params SqliteParameter[] parameters)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        command.Parameters.AddRange(parameters);
        return command.ExecuteScalar() is { } value and not DBNull ? Convert.ToString(value, CultureInfo.InvariantCulture) : null;
    }

    /// <summary>Moves a file or folder; false when the source does not exist.</summary>
    /// <param name="source">The source.</param>
    /// <param name="target">The target.</param>
    private static bool Move(string source, string target)
    {
        if (File.Exists(source))
        {
            File.Move(source, target, overwrite: true);
            return true;
        }
        if (Directory.Exists(source))
        {
            Directory.Move(source, target);
            return true;
        }
        return false;
    }

    /// <summary>Deletes a file or folder, ignoring errors.</summary>
    /// <param name="path">The path.</param>
    private static void TryDeletePath(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
            else if (Directory.Exists(path))
            {
                Directory.Delete(path, recursive: true);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // Left for the next clean-up.
        }
    }

    /// <summary>Deletes a folder, ignoring errors.</summary>
    /// <param name="path">The folder.</param>
    private static void TryDeleteDirectory(string path) => TryDeletePath(path);

    /// <summary>
    /// Writes a restore message in the line format of the container log; the restore runs before logging is set up.
    /// </summary>
    /// <param name="log">The console.</param>
    /// <param name="level">The level.</param>
    /// <param name="message">The message.</param>
    private static void Write(TextWriter log, LogLevel level, string message)
        => log.Write(KeePort.Api.Logging.KeePortConsoleFormatter.Format(DateTimeOffset.Now, level, "KeePort.Log.Restore", message, null));
}
