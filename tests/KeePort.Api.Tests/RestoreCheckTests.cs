using KeePort.Api.Services.Backup;
using Microsoft.Data.Sqlite;

namespace KeePort.Api.Tests;

/// <summary>What a backup may contain before a restore uses it: vault names, no triggers, only real key files.</summary>
public sealed class RestoreCheckTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "keeport-restorecheck-" + Guid.NewGuid().ToString("N"));

    /// <summary>Creates the folder with a minimal database.</summary>
    public RestoreCheckTests()
    {
        Directory.CreateDirectory(Path.Combine(_dir, "keys"));
        Execute("""
            CREATE TABLE vault_files (id TEXT PRIMARY KEY, stored_name TEXT NOT NULL);
            CREATE TABLE vault_revisions (file_id TEXT NOT NULL, revision INTEGER NOT NULL);
            INSERT INTO vault_files VALUES ('0123456789abcdef0123456789abcdef', '0123456789abcdef0123456789abcdef.kdbx');
            INSERT INTO vault_revisions VALUES ('0123456789abcdef0123456789abcdef', 1);
            """);
    }

    /// <summary>A backup as KeePort writes it passes.</summary>
    [Fact]
    public void A_Normal_Backup_Passes()
    {
        File.WriteAllText(Path.Combine(_dir, "keys", "key-0f8fad5b-d9cb-469f-a165-70867728950e.xml"), KeyXml("Microsoft.AspNetCore.DataProtection.AuthenticatedEncryption.ConfigurationModel.AuthenticatedEncryptorDescriptorDeserializer, Microsoft.AspNetCore.DataProtection"));
        RestoreCheck.Validate(_dir);
    }

    /// <summary>A vault file name that leaves the vault folder is refused.</summary>
    [Theory]
    [InlineData("/proc/self/environ")]
    [InlineData("../keys/key.xml")]
    [InlineData("other.kdbx")]
    public void Foreign_Vault_File_Names_Are_Refused(string storedName)
    {
        Execute($"UPDATE vault_files SET stored_name = '{storedName}';");
        Assert.Throws<BackupCorruptException>(/* Check. */ () => RestoreCheck.Validate(_dir));
    }

    /// <summary>A vault ID that is not 32 hex digits is refused, in vaults and in versions.</summary>
    [Fact]
    public void Foreign_Vault_Ids_Are_Refused()
    {
        Execute("UPDATE vault_revisions SET file_id = '../x';");
        Assert.Throws<BackupCorruptException>(/* Check. */ () => RestoreCheck.Validate(_dir));
    }

    /// <summary>Triggers and views are refused; KeePort never creates them.</summary>
    [Fact]
    public void Triggers_Are_Refused()
    {
        Execute("CREATE TRIGGER t AFTER INSERT ON vault_files BEGIN DELETE FROM vault_revisions; END;");
        Assert.Throws<BackupCorruptException>(/* Check. */ () => RestoreCheck.Validate(_dir));
    }

    /// <summary>Key files with a foreign type, another name or a DTD are refused.</summary>
    [Fact]
    public void Foreign_Key_Files_Are_Refused()
    {
        var keys = Path.Combine(_dir, "keys");
        File.WriteAllText(Path.Combine(keys, "key-0f8fad5b-d9cb-469f-a165-70867728950e.xml"), KeyXml("Evil.Gadget, Evil"));
        Assert.False(RestoreCheck.IsSafeKeyFile(Path.Combine(keys, "key-0f8fad5b-d9cb-469f-a165-70867728950e.xml")));
        Assert.Throws<BackupCorruptException>(/* Check. */ () => RestoreCheck.Validate(_dir));
        File.WriteAllText(Path.Combine(keys, "other.xml"), KeyXml("Microsoft.AspNetCore.DataProtection.X"));
        Assert.False(RestoreCheck.IsSafeKeyFile(Path.Combine(keys, "other.xml")));
        var dtd = Path.Combine(keys, "key-1f8fad5b-d9cb-469f-a165-70867728950e.xml");
        File.WriteAllText(dtd, "<!DOCTYPE key [<!ENTITY x SYSTEM \"file:///etc/passwd\">]><key>&x;</key>");
        Assert.False(RestoreCheck.IsSafeKeyFile(dtd));
    }

    /// <summary>Removes the folder.</summary>
    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try { Directory.Delete(_dir, recursive: true); } catch { /* best effort test cleanup */ }
    }

    /// <summary>A key file like the ones ASP.NET Core writes, with the given deserializer type.</summary>
    /// <param name="type">The deserializer type.</param>
    private static string KeyXml(string type) => $"""
        <?xml version="1.0" encoding="utf-8"?>
        <key id="0f8fad5b-d9cb-469f-a165-70867728950e" version="1">
          <creationDate>2026-12-01T00:00:00Z</creationDate>
          <descriptor deserializerType="{type}">
            <descriptor><masterKey p4:requiresEncryption="true" xmlns:p4="http://schemas.asp.net/2015/03/dataProtection"><value>AAAA</value></masterKey></descriptor>
          </descriptor>
        </key>
        """;

    /// <summary>Runs SQL on the test database.</summary>
    /// <param name="sql">The statements.</param>
    private void Execute(string sql)
    {
        using var connection = new SqliteConnection($"Data Source={Path.Combine(_dir, "keeport.db")};Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.ExecuteNonQuery();
    }
}

/// <summary>A complete restore that stopped while swapping the data is rolled back at the next start.</summary>
public sealed class RestoreSwapRecoveryTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "keeport-swap-" + Guid.NewGuid().ToString("N"));

    /// <summary>The previous state comes back, the half-restored data goes, and the log says so.</summary>
    [Fact]
    public void Interrupted_Swap_Puts_The_Previous_State_Back()
    {
        var before = Path.Combine(_dir, RestoreApplier.BeforePrefix + "20261208-100000");
        Directory.CreateDirectory(Path.Combine(before, "vault"));
        File.WriteAllText(Path.Combine(before, "keeport.db"), "previous");
        File.WriteAllText(Path.Combine(before, "vault", "a.kdbx"), "previous vault");
        File.WriteAllText(Path.Combine(_dir, "keeport.db"), "half restored");
        Directory.CreateDirectory(Path.Combine(_dir, RestoreApplier.WorkFolder));
        File.WriteAllText(Path.Combine(_dir, RestoreApplier.WorkFolder, RestoreApplier.SwapMarker), Path.GetFileName(before));

        using var log = new StringWriter();
        var configuration = new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build();
        RestoreApplier.ApplyPending(configuration, _dir, log);

        Assert.Equal("previous", File.ReadAllText(Path.Combine(_dir, "keeport.db")));
        Assert.Equal("previous vault", File.ReadAllText(Path.Combine(_dir, "vault", "a.kdbx")));
        Assert.False(File.Exists(Path.Combine(_dir, RestoreApplier.WorkFolder, RestoreApplier.SwapMarker)));
        Assert.Contains("previous state was put back", log.ToString(), StringComparison.Ordinal);
    }

    /// <summary>Removes the folder.</summary>
    public void Dispose()
    {
        try { Directory.Delete(_dir, recursive: true); } catch { /* best effort test cleanup */ }
    }
}
