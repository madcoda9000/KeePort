using System.Globalization;
using Microsoft.Data.Sqlite;

namespace KeePort.Api.Data;

/// <summary>One backup or check run, as shown in the backup history.</summary>
/// <param name="Id">The run's ID.</param>
/// <param name="Kind">"backup" or "verify".</param>
/// <param name="Trigger">"schedule", "manual", "beforeRestore" or "weekly".</param>
/// <param name="StartedAt">When it started.</param>
/// <param name="FinishedAt">When it ended; null while it runs.</param>
/// <param name="Success">Whether it worked; null while it runs.</param>
/// <param name="FileName">The backup file it wrote or checked.</param>
/// <param name="Size">The file size in bytes.</param>
/// <param name="Error">Why it failed, in plain words.</param>
/// <param name="ActorName">Who started it; null for the schedule.</param>
public sealed record BackupRunDto(
    long Id,
    string Kind,
    string Trigger,
    DateTimeOffset StartedAt,
    DateTimeOffset? FinishedAt,
    bool? Success,
    string? FileName,
    long? Size,
    string? Error,
    string? ActorName);

/// <summary>The backup settings kept in the database.</summary>
/// <param name="Time">The time of the daily backup, "HH:mm" in the server's time zone.</param>
/// <param name="RetentionDays">How many days backups are kept.</param>
public sealed record BackupScheduleSettings(string Time, int RetentionDays);

public sealed partial class KeePortDb
{
    /// <summary>The default time of the daily backup.</summary>
    public const string DefaultBackupTime = "21:00";

    /// <summary>The default number of days backups are kept.</summary>
    public const int DefaultBackupRetentionDays = 90;

    private const int BackupRunLimit = 500;

    /// <summary>Creates the table of backup and check runs.</summary>
    /// <param name="connection">An open connection.</param>
    private static void EnsureBackupSchema(SqliteConnection connection)
    {
        Execute(connection, """
            CREATE TABLE IF NOT EXISTS backup_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL CHECK (kind IN ('backup', 'verify')),
                trigger TEXT NOT NULL,
                started_at TEXT NOT NULL,
                finished_at TEXT NULL,
                success INTEGER NULL,
                file_name TEXT NULL,
                size INTEGER NULL,
                error TEXT NULL,
                actor_name TEXT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_backup_runs_started ON backup_runs(started_at);
            """);
        // A run that was still open when KeePort stopped can never finish.
        Execute(connection, """
            UPDATE backup_runs SET finished_at = started_at, success = 0, error = 'KeePort stopped during the run.'
            WHERE finished_at IS NULL;
            """);
    }

    /// <summary>Records the start of a backup or check run and returns its ID.</summary>
    /// <param name="kind">"backup" or "verify".</param>
    /// <param name="trigger">What started it.</param>
    /// <param name="startedAt">When it started.</param>
    /// <param name="actorName">Who started it; null for the schedule.</param>
    /// <param name="fileName">The file it checks, for a check.</param>
    public long StartBackupRun(string kind, string trigger, DateTimeOffset startedAt, string? actorName, string? fileName = null)
    {
        using var connection = Open();
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO backup_runs (kind, trigger, started_at, actor_name, file_name) VALUES (@kind, @trigger, @started, @actor, @file);
            SELECT last_insert_rowid();
            """;
        command.Parameters.AddWithValue("@kind", kind);
        command.Parameters.AddWithValue("@trigger", trigger);
        command.Parameters.AddWithValue("@started", startedAt.ToString("O"));
        command.Parameters.AddWithValue("@actor", (object?)actorName ?? DBNull.Value);
        command.Parameters.AddWithValue("@file", (object?)fileName ?? DBNull.Value);
        var id = Convert.ToInt64(command.ExecuteScalar(), CultureInfo.InvariantCulture);
        Execute(connection, """
            DELETE FROM backup_runs WHERE id NOT IN (SELECT id FROM backup_runs ORDER BY started_at DESC, id DESC LIMIT @limit);
            """, new SqliteParameter("@limit", BackupRunLimit));
        return id;
    }

    /// <summary>Records the end of a run.</summary>
    /// <param name="id">The run's ID.</param>
    /// <param name="finishedAt">When it ended.</param>
    /// <param name="success">Whether it worked.</param>
    /// <param name="fileName">The file it wrote or checked.</param>
    /// <param name="size">The file size.</param>
    /// <param name="error">Why it failed.</param>
    public void FinishBackupRun(long id, DateTimeOffset finishedAt, bool success, string? fileName, long? size, string? error)
    {
        using var connection = Open();
        connection.Open();
        Execute(connection, """
            UPDATE backup_runs SET finished_at = @finished, success = @success, file_name = COALESCE(@file, file_name), size = @size, error = @error
            WHERE id = @id;
            """,
            new SqliteParameter("@id", id),
            new SqliteParameter("@finished", finishedAt.ToString("O")),
            new SqliteParameter("@success", success ? 1 : 0),
            new SqliteParameter("@file", (object?)fileName ?? DBNull.Value),
            new SqliteParameter("@size", (object?)size ?? DBNull.Value),
            new SqliteParameter("@error", (object?)error ?? DBNull.Value));
    }

    /// <summary>Lists the newest runs first.</summary>
    /// <param name="limit">How many to return.</param>
    public IReadOnlyList<BackupRunDto> ListBackupRuns(int limit = 100)
    {
        using var connection = Open();
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, kind, trigger, started_at, finished_at, success, file_name, size, error, actor_name
            FROM backup_runs ORDER BY started_at DESC, id DESC LIMIT @limit;
            """;
        command.Parameters.AddWithValue("@limit", limit);
        using var reader = command.ExecuteReader();
        var runs = new List<BackupRunDto>();
        while (reader.Read())
        {
            runs.Add(new BackupRunDto(
                reader.GetInt64(0),
                reader.GetString(1),
                reader.GetString(2),
                ParseDate(reader.GetString(3)),
                reader.IsDBNull(4) ? null : ParseDate(reader.GetString(4)),
                reader.IsDBNull(5) ? null : reader.GetInt32(5) != 0,
                reader.IsDBNull(6) ? null : reader.GetString(6),
                reader.IsDBNull(7) ? null : reader.GetInt64(7),
                reader.IsDBNull(8) ? null : reader.GetString(8),
                reader.IsDBNull(9) ? null : reader.GetString(9)));
        }
        return runs;
    }

    /// <summary>Returns the newest run of a kind that started at or after a time, optionally only successful ones.</summary>
    /// <param name="kind">"backup" or "verify".</param>
    /// <param name="since">The earliest start.</param>
    /// <param name="successOnly">Only runs that worked.</param>
    /// <param name="trigger">Only runs with this trigger; null for any.</param>
    public BackupRunDto? FindBackupRun(string kind, DateTimeOffset since, bool successOnly, string? trigger = null)
        => ListBackupRuns(BackupRunLimit).FirstOrDefault(/* Matches kind, time, outcome and trigger. */ r =>
            r.Kind == kind && r.StartedAt >= since && (!successOnly || r.Success == true) && (trigger is null || r.Trigger == trigger));

    /// <summary>Reads the time of the daily backup and the retention.</summary>
    public BackupScheduleSettings GetBackupSettings()
    {
        var time = GetState("backup_time");
        using var connection = Open();
        connection.Open();
        return new BackupScheduleSettings(
            IsValidBackupTime(time) ? time! : DefaultBackupTime,
            ReadIntState(connection, "backup_retention_days", DefaultBackupRetentionDays));
    }

    /// <summary>Stores the time of the daily backup and the retention.</summary>
    /// <param name="settings">The new settings; the caller has checked them.</param>
    public void SetBackupSettings(BackupScheduleSettings settings)
    {
        SetState("backup_time", settings.Time);
        SetState("backup_retention_days", settings.RetentionDays.ToString(CultureInfo.InvariantCulture));
    }

    /// <summary>Whether a text is a time of day in the form HH:mm.</summary>
    /// <param name="time">The text.</param>
    public static bool IsValidBackupTime(string? time)
        => time is { Length: 5 } && TimeOnly.TryParseExact(time, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);

    /// <summary>
    /// Writes a consistent copy of the database to a new file with SQLite's online backup, while KeePort keeps running.
    /// </summary>
    /// <param name="path">The new database file.</param>
    public void BackupDatabaseTo(string path)
    {
        using var source = Open();
        source.Open();
        using var target = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Pooling = false
        }.ToString());
        target.Open();
        source.BackupDatabase(target);
        using var command = target.CreateCommand();
        // The copy is a single file: no write-ahead log next to it.
        command.CommandText = "PRAGMA journal_mode = DELETE;";
        command.ExecuteNonQuery();
        // Rebuilds the copy without free pages, which can still hold deleted e-mail bodies, codes or secret links.
        command.CommandText = "VACUUM;";
        command.ExecuteNonQuery();
    }

    /// <summary>
    /// Marks a run as successful in a copied database: the copy is taken while the backup that contains it is still
    /// running, and after a restore it should not look like a run that was interrupted.
    /// </summary>
    /// <param name="path">The copied database file.</param>
    /// <param name="runId">The run.</param>
    /// <param name="fileName">The backup file the run writes.</param>
    public static void MarkRunFinishedIn(string path, long runId, string fileName)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Pooling = false }.ToString());
        connection.Open();
        Execute(connection, "UPDATE backup_runs SET finished_at = started_at, success = 1, file_name = @file WHERE id = @id;",
            new SqliteParameter("@file", fileName), new SqliteParameter("@id", runId));
    }

    /// <summary>Counts users, vaults, versions, app passwords and log entries of a database file.</summary>
    /// <param name="path">The database file.</param>
    public static (int Users, int Vaults, int Versions, int AppPasswords, int Audit, int WebDav, int Email) CountContents(string path)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        }.ToString());
        connection.Open();
        /* Counts the rows of one table, 0 when it does not exist in an older database. */
        int Count(string sql)
        {
            try
            {
                using var command = connection.CreateCommand();
                command.CommandText = sql;
                return Convert.ToInt32(command.ExecuteScalar(), CultureInfo.InvariantCulture);
            }
            catch (SqliteException)
            {
                return 0;
            }
        }
        return (
            Count("SELECT COUNT(*) FROM users;"),
            Count("SELECT COUNT(*) FROM vault_files;"),
            Count("SELECT COUNT(*) FROM vault_revisions WHERE archived = 1;"),
            Count("SELECT COUNT(*) FROM webdav_credentials WHERE revoked_at IS NULL;"),
            Count("SELECT COUNT(*) FROM audit_log;"),
            Count("SELECT COUNT(*) FROM webdav_request_log;"),
            Count("SELECT COUNT(*) FROM email_outbox;"));
    }
}
