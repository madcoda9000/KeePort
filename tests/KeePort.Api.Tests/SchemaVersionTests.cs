using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using KeePort.Api.Data;
using KeePort.Api.Services;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;

namespace KeePort.Api.Tests;

/// <summary>The database layout version: recorded at every start, raised with every layout change, and no way back.</summary>
public sealed class SchemaVersionTests : IDisposable
{
    /// <summary>
    /// The fingerprint of a fresh database for each layout version. When a change to tables, columns or indexes makes
    /// <see cref="DatabaseLayoutMatchesTheSchemaVersion"/> fail, raise <see cref="KeePortDb.SchemaVersion"/> by one and add
    /// the new fingerprint here; the old entries stay.
    /// </summary>
    private static readonly Dictionary<int, string> LayoutFingerprints = new()
    {
        [1] = "187260569c1a988d5e2f42b1114e7801dc5712c1b389f14659532290637f7c34",
        // 0.35.1: mfa_failures (wrong second-factor codes per account).
        [2] = "7dc7e3f38d057bf777d682b44019ddbdb4a360c620d4f778d2c75abd352584b2",
        // 0.35.2: unique index on active vault names, link proof of secret links.
        [3] = "67c6fae3bae067ef2cec318fe2a0e5b95b3f4f9654e1b685734c1d790fdcbea8"
    };

    private readonly string _dir = Path.Combine(Path.GetTempPath(), "keeport-schema-" + Guid.NewGuid().ToString("N"));

    /// <summary>A fresh database records the layout version and the KeePort version.</summary>
    [Fact]
    public void FreshDatabaseRecordsTheVersions()
    {
        using var db = Create();
        db.Initialize();
        Assert.Equal(KeePortDb.SchemaVersion.ToString(CultureInfo.InvariantCulture), ReadState("schema_version"));
        Assert.Equal(ServerInfo.CurrentVersion, ReadState("keeport_version"));
    }

    /// <summary>Data from before 0.35.0 has no layout version; it counts as version 1 and gets the current one.</summary>
    [Fact]
    public void DataWithoutAVersionIsBroughtUpToDate()
    {
        Directory.CreateDirectory(_dir);
        Execute("CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO app_state VALUES ('login_stats_since', '2026-11-24T00:00:00Z');");
        using var db = Create();
        db.Initialize();
        Assert.Equal(KeePortDb.SchemaVersion.ToString(CultureInfo.InvariantCulture), ReadState("schema_version"));
        Assert.Equal("2026-11-24T00:00:00Z", ReadState("login_stats_since"));
    }

    /// <summary>Data from before 0.35.2 with two active vaults of the same name gets unique names.</summary>
    [Fact]
    public void DuplicateActiveVaultNamesAreRenamed()
    {
        using (var db = Create())
        {
            db.Initialize();
        }
        Execute("""
            DROP INDEX idx_vault_files_active_name;
            UPDATE app_state SET value = '2' WHERE key = 'schema_version';
            INSERT INTO vault_files (id, name, stored_name, size, sha256, revision, etag, created_at, updated_at)
            VALUES ('a', 'Family.kdbx', 'a.kdbx', 1, 'x', 1, '"1"', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
                   ('b', 'family.kdbx', 'b.kdbx', 1, 'x', 1, '"1"', '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z'),
                   ('c', 'FAMILY.kdbx', 'c.kdbx', 1, 'x', 1, '"1"', '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z');
            """);
        using var again = Create();
        again.Initialize();
        Assert.Equal("Family.kdbx", again.GetVaultFile("a")!.Name);
        Assert.Equal("family (2).kdbx", again.GetVaultFile("b")!.Name);
        Assert.Equal("FAMILY (3).kdbx", again.GetVaultFile("c")!.Name);
    }

    /// <summary>Data of a newer layout stops the start with a clear message and stays as it was.</summary>
    [Fact]
    public void DataOfANewerLayoutIsRefusedWithoutChanges()
    {
        using (var db = Create())
        {
            db.Initialize();
        }
        var newer = (KeePortDb.SchemaVersion + 1).ToString(CultureInfo.InvariantCulture);
        Execute($"UPDATE app_state SET value = '{newer}' WHERE key = 'schema_version'; UPDATE app_state SET value = '9.9.0' WHERE key = 'keeport_version';");

        using var again = Create();
        var error = Assert.Throws<DataTooNewException>(/* Starts on the newer data. */ () => again.Initialize());
        Assert.Equal(KeePortDb.SchemaVersion + 1, error.StoredSchema);
        Assert.Contains("last used by KeePort 9.9.0", error.Message, StringComparison.Ordinal);
        Assert.Contains("Nothing was changed", error.Message, StringComparison.Ordinal);
        Assert.Equal(newer, ReadState("schema_version"));
        Assert.Equal("9.9.0", ReadState("keeport_version"));

        using var output = new StringWriter();
        Assert.Equal(1, AdminCommands.Run(["reset-mfa", "admin"], Configuration(), output));
        Assert.Contains("last used by KeePort 9.9.0", output.ToString(), StringComparison.Ordinal);
    }

    /// <summary>The layout of a fresh database matches the fingerprint of <see cref="KeePortDb.SchemaVersion"/>.</summary>
    [Fact]
    public void DatabaseLayoutMatchesTheSchemaVersion()
    {
        using (var db = Create())
        {
            db.Initialize();
        }
        var layout = new StringBuilder();
        using (var connection = Connect())
        {
            using var command = connection.CreateCommand();
            command.CommandText = "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name;";
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                layout.Append(reader.GetString(0)).Append('|').Append(reader.GetString(1)).Append('|').Append(reader.GetString(2)).Append('|')
                    .Append(reader.IsDBNull(3) ? "" : reader.GetString(3).ReplaceLineEndings("\n")).Append('\n');
            }
        }
        var fingerprint = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(layout.ToString())));
        Assert.True(LayoutFingerprints.TryGetValue(KeePortDb.SchemaVersion, out var expected) && expected == fingerprint,
            $"The database layout changed (fingerprint {fingerprint}). Raise KeePortDb.SchemaVersion by one and add the fingerprint to LayoutFingerprints.");
    }

    /// <summary>Removes the test folder.</summary>
    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try { Directory.Delete(_dir, recursive: true); } catch { /* best effort test cleanup */ }
    }

    /// <summary>The configuration that points KeePort at the test folder.</summary>
    private IConfiguration Configuration()
        => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["KeePort:DataDir"] = _dir }).Build();

    /// <summary>A database in the test folder.</summary>
    private KeePortDb Create() => new(Configuration());

    /// <summary>Opens the test database directly.</summary>
    private SqliteConnection Connect()
    {
        var connection = new SqliteConnection($"Data Source={Path.Combine(_dir, "keeport.db")};Pooling=False");
        connection.Open();
        return connection;
    }

    /// <summary>Runs SQL on the test database.</summary>
    /// <param name="sql">The statements.</param>
    private void Execute(string sql)
    {
        using var connection = Connect();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.ExecuteNonQuery();
    }

    /// <summary>Reads a value from app_state.</summary>
    /// <param name="key">The key.</param>
    private string? ReadState(string key)
    {
        using var connection = Connect();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT value FROM app_state WHERE key = @key;";
        command.Parameters.AddWithValue("@key", key);
        return command.ExecuteScalar() as string;
    }
}
