using System.Globalization;
using Microsoft.Data.Sqlite;

namespace KeePort.Api.Services.Backup;

/// <summary>An account as far as the restore compares it.</summary>
/// <param name="Id">The account ID.</param>
/// <param name="Username">The username.</param>
/// <param name="Role">Admin or User.</param>
/// <param name="Disabled">Whether it is disabled.</param>
/// <param name="Email">The e-mail address.</param>
/// <param name="PasswordHash">The password hash, only to tell whether the password differs.</param>
/// <param name="MfaTotpSecret">The protected TOTP secret, only to tell whether it differs.</param>
/// <param name="MfaEmail">Whether e-mail codes are on.</param>
/// <param name="Passkeys">The credential IDs of its passkeys.</param>
/// <param name="AppPasswords">The usernames of its active WebDAV app passwords.</param>
/// <param name="Language">The preferred language.</param>
public sealed record RestoreUser(
    string Id,
    string Username,
    string Role,
    bool Disabled,
    string? Email,
    string PasswordHash,
    string? MfaTotpSecret,
    bool MfaEmail,
    IReadOnlySet<string> Passkeys,
    IReadOnlySet<string> AppPasswords,
    string? Language);

/// <summary>A vault as far as the restore compares it.</summary>
/// <param name="Id">The vault ID.</param>
/// <param name="Name">The display name.</param>
/// <param name="StoredName">The file name in the vault folder.</param>
/// <param name="Size">The content size.</param>
/// <param name="Sha256">The content hash.</param>
/// <param name="Revision">The current revision.</param>
/// <param name="UpdatedAt">When the content or name last changed.</param>
/// <param name="Deleted">Whether it is in the recycle bin.</param>
/// <param name="Versions">How many earlier versions are kept.</param>
/// <param name="Permissions">Username → permission (Read or ReadWrite).</param>
public sealed record RestoreVault(
    string Id,
    string Name,
    string StoredName,
    long Size,
    string Sha256,
    long Revision,
    DateTimeOffset UpdatedAt,
    bool Deleted,
    int Versions,
    IReadOnlyDictionary<string, string> Permissions);

/// <summary>The size and time range of one log.</summary>
/// <param name="Count">Number of entries.</param>
/// <param name="From">The oldest entry.</param>
/// <param name="To">The newest entry.</param>
public sealed record RestoreLogStats(int Count, DateTimeOffset? From, DateTimeOffset? To);

/// <summary>
/// What a KeePort database holds, read into memory for the restore preview: accounts, vaults, settings, secret links
/// and log sizes. Secrets are only compared, never returned.
/// </summary>
/// <param name="Users">Accounts by ID.</param>
/// <param name="Vaults">Vaults by ID.</param>
/// <param name="Settings">Setting name → value (flattened JSON for settings stored as JSON).</param>
/// <param name="ShareIds">IDs of the secret links.</param>
/// <param name="Logs">"audit", "webdav" and "email" → size and range.</param>
public sealed record RestoreSnapshot(
    IReadOnlyDictionary<string, RestoreUser> Users,
    IReadOnlyDictionary<string, RestoreVault> Vaults,
    IReadOnlyDictionary<string, string?> Settings,
    IReadOnlySet<string> ShareIds,
    IReadOnlyDictionary<string, RestoreLogStats> Logs)
{
    /// <summary>
    /// The keys in app_state that are settings an administrator chose. Everything else there is state KeePort keeps for
    /// itself (setup token, update check, last warnings …) and is restored only with a complete restore.
    /// </summary>
    public static readonly IReadOnlyList<string> SettingKeys =
    [
        "email_settings", "mfa_settings", "share_settings", "update_check_enabled", "update_show_in_vault",
        "version_max_count", "version_max_days", "audit_retention_days", "backup_time", "backup_retention_days"
    ];

    /// <summary>The names of the logs and their tables.</summary>
    public static readonly IReadOnlyDictionary<string, (string Table, string TimeColumn)> LogTables = new Dictionary<string, (string, string)>
    {
        ["audit"] = ("audit_log", "occurred_at"),
        ["webdav"] = ("webdav_request_log", "occurred_at"),
        ["email"] = ("email_outbox", "created_at")
    };

    /// <summary>Opens a database file read-only and reads what the restore compares.</summary>
    /// <param name="path">The keeport.db file.</param>
    public static RestoreSnapshot Load(string path)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        }.ToString());
        connection.Open();

        var passkeys = Group(connection, "SELECT user_id, credential_id FROM webauthn_credentials;");
        var appPasswords = Group(connection, "SELECT user_id, username FROM webdav_credentials WHERE revoked_at IS NULL;");
        var users = new Dictionary<string, RestoreUser>(StringComparer.Ordinal);
        var usernames = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var row in Rows(connection, "SELECT id, username, role, disabled, email, password_hash, mfa_totp_secret, mfa_email_enabled_at, language FROM users;"))
        {
            var id = row[0]!;
            usernames[id] = row[1]!;
            users[id] = new RestoreUser(id, row[1]!, row[2]!, row[3] == "1", row[4], row[5]!, row[6], row[7] is not null,
                passkeys.GetValueOrDefault(id) ?? new HashSet<string>(), appPasswords.GetValueOrDefault(id) ?? new HashSet<string>(), row[8]);
        }

        var permissions = new Dictionary<string, Dictionary<string, string>>(StringComparer.Ordinal);
        foreach (var row in Rows(connection, "SELECT file_id, user_id, permission FROM vault_permissions;"))
        {
            if (usernames.TryGetValue(row[1]!, out var username))
            {
                (permissions.TryGetValue(row[0]!, out var map) ? map : permissions[row[0]!] = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase))[username] = row[2]!;
            }
        }
        var versions = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var row in Rows(connection, "SELECT file_id, COUNT(*) FROM vault_revisions WHERE archived = 1 GROUP BY file_id;"))
        {
            versions[row[0]!] = int.Parse(row[1]!, CultureInfo.InvariantCulture);
        }
        var vaults = new Dictionary<string, RestoreVault>(StringComparer.Ordinal);
        foreach (var row in Rows(connection, "SELECT id, name, stored_name, size, sha256, revision, updated_at, deleted_at FROM vault_files;"))
        {
            var id = row[0]!;
            vaults[id] = new RestoreVault(id, row[1]!, row[2]!, long.Parse(row[3]!, CultureInfo.InvariantCulture), row[4]!,
                long.Parse(row[5]!, CultureInfo.InvariantCulture), ParseDate(row[6]!), row[7] is not null, versions.GetValueOrDefault(id),
                permissions.GetValueOrDefault(id) ?? new Dictionary<string, string>());
        }

        var settings = new Dictionary<string, string?>(StringComparer.Ordinal);
        var state = Rows(connection, "SELECT key, value FROM app_state;").ToDictionary(/* Key. */ r => r[0]!, /* Value. */ r => r[1]);
        foreach (var key in SettingKeys)
        {
            if (state.TryGetValue(key, out var value))
            {
                Flatten(settings, key, value);
            }
        }
        foreach (var row in Rows(connection, "SELECT auth_per_minute, webdav_per_minute FROM rate_limit_settings WHERE id = 1;"))
        {
            settings["rate_limits.auth_per_minute"] = row[0];
            settings["rate_limits.webdav_per_minute"] = row[1];
        }

        var shares = Rows(connection, "SELECT id FROM shares;").Select(/* ID. */ r => r[0]!).ToHashSet(StringComparer.Ordinal);
        var logs = new Dictionary<string, RestoreLogStats>(StringComparer.Ordinal);
        foreach (var (log, (table, column)) in LogTables)
        {
            var row = Rows(connection, $"SELECT COUNT(*), MIN({column}), MAX({column}) FROM {table};").FirstOrDefault();
            logs[log] = row is null
                ? new RestoreLogStats(0, null, null)
                : new RestoreLogStats(int.Parse(row[0]!, CultureInfo.InvariantCulture), row[1] is null ? null : ParseDate(row[1]!), row[2] is null ? null : ParseDate(row[2]!));
        }
        return new RestoreSnapshot(users, vaults, settings, shares, logs);
    }

    /// <summary>Whether a setting holds a secret, whose value is never shown.</summary>
    /// <param name="key">The flattened setting name.</param>
    public static bool IsSecretSetting(string key)
        => key.Contains("password", StringComparison.OrdinalIgnoreCase) || key.Contains("secret", StringComparison.OrdinalIgnoreCase);

    /// <summary>Adds a setting; a JSON object is split into one entry per property, e.g. "email_settings.host".</summary>
    /// <param name="settings">The target.</param>
    /// <param name="key">The app_state key.</param>
    /// <param name="value">The stored value.</param>
    private static void Flatten(Dictionary<string, string?> settings, string key, string? value)
    {
        if (value is not null && value.TrimStart().StartsWith('{'))
        {
            try
            {
                using var document = System.Text.Json.JsonDocument.Parse(value);
                foreach (var property in document.RootElement.EnumerateObject())
                {
                    settings[key + "." + property.Name] = property.Value.ValueKind switch
                    {
                        System.Text.Json.JsonValueKind.Null => null,
                        System.Text.Json.JsonValueKind.String => property.Value.GetString(),
                        _ => property.Value.GetRawText()
                    };
                }
                return;
            }
            catch (System.Text.Json.JsonException)
            {
                // Not JSON after all: kept as one value.
            }
        }
        settings[key] = value;
    }

    /// <summary>Reads key/value pairs and groups the values by key.</summary>
    /// <param name="connection">An open connection.</param>
    /// <param name="sql">A query returning two text columns.</param>
    private static Dictionary<string, HashSet<string>> Group(SqliteConnection connection, string sql)
    {
        var groups = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        foreach (var row in Rows(connection, sql))
        {
            (groups.TryGetValue(row[0]!, out var set) ? set : groups[row[0]!] = new HashSet<string>(StringComparer.OrdinalIgnoreCase)).Add(row[1]!);
        }
        return groups;
    }

    /// <summary>Runs a query and returns every row as text values; a missing table returns no rows.</summary>
    /// <param name="connection">An open connection.</param>
    /// <param name="sql">The query.</param>
    private static List<string?[]> Rows(SqliteConnection connection, string sql)
    {
        var rows = new List<string?[]>();
        try
        {
            using var command = connection.CreateCommand();
            command.CommandText = sql;
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                var row = new string?[reader.FieldCount];
                for (var i = 0; i < row.Length; i++)
                {
                    row[i] = reader.IsDBNull(i) ? null : Convert.ToString(reader.GetValue(i), CultureInfo.InvariantCulture);
                }
                rows.Add(row);
            }
        }
        catch (SqliteException ex) when (ex.SqliteErrorCode == 1)
        {
            // A table or column that an older database does not have yet.
        }
        return rows;
    }

    /// <summary>Parses a stored timestamp.</summary>
    /// <param name="value">The ISO 8601 text.</param>
    private static DateTimeOffset ParseDate(string value) => DateTimeOffset.Parse(value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind);
}
