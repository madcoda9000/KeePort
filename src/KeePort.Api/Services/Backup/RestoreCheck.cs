using System.Text.RegularExpressions;
using System.Xml;
using Microsoft.Data.Sqlite;

namespace KeePort.Api.Services.Backup;

/// <summary>
/// Checks an unpacked backup before anything from it is used. The archive itself is checked file by file, but the
/// database and key files inside are data from the backup: a crafted backup could otherwise name files outside the
/// vault folder, bring SQL triggers that run later, or add foreign data-protection keys.
/// </summary>
public static partial class RestoreCheck
{
    /// <summary>Checks the database and the key files of an unpacked backup.</summary>
    /// <param name="dataDir">The folder the backup was unpacked into.</param>
    /// <exception cref="BackupCorruptException">The backup contains something KeePort never writes.</exception>
    public static void Validate(string dataDir)
    {
        ValidateDatabase(Path.Combine(dataDir, BackupArchive.DatabaseName));
        var keys = Path.Combine(dataDir, "keys");
        if (Directory.Exists(keys))
        {
            foreach (var file in Directory.EnumerateFiles(keys))
            {
                if (!IsSafeKeyFile(file))
                {
                    throw new BackupCorruptException($"The backup contains a key file KeePort did not write: {Path.GetFileName(file)}.");
                }
            }
        }
    }

    /// <summary>
    /// Checks the database: no triggers or views (KeePort creates none), and every vault ID and file name in the form
    /// KeePort uses, so no path built from them can leave the vault folder.
    /// </summary>
    /// <param name="path">The keeport.db of the backup.</param>
    /// <exception cref="BackupCorruptException">The database contains something KeePort never writes.</exception>
    public static void ValidateDatabase(string path)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString());
        connection.Open();
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "SELECT type, name FROM sqlite_master WHERE type IN ('trigger', 'view') LIMIT 1;";
            using var reader = command.ExecuteReader();
            if (reader.Read())
            {
                throw new BackupCorruptException($"The backup's database contains a {reader.GetString(0)} ({reader.GetString(1)}), which KeePort never creates.");
            }
        }
        if (!TableExists(connection, "vault_files"))
        {
            return;
        }
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "SELECT id, stored_name FROM vault_files;";
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                var id = reader.GetString(0);
                if (!IsVaultId(id) || reader.GetString(1) != id + ".kdbx")
                {
                    throw new BackupCorruptException("The backup's database names a vault file in a form KeePort never writes.");
                }
            }
        }
        if (TableExists(connection, "vault_revisions"))
        {
            using var command = connection.CreateCommand();
            command.CommandText = "SELECT file_id FROM vault_revisions;";
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                if (!IsVaultId(reader.GetString(0)))
                {
                    throw new BackupCorruptException("The backup's database names a vault version in a form KeePort never writes.");
                }
            }
        }
    }

    /// <summary>Whether a text is a vault ID as KeePort makes them: 32 lowercase hex digits.</summary>
    /// <param name="id">The text.</param>
    public static bool IsVaultId(string? id) => id is not null && VaultIdPattern().IsMatch(id);

    /// <summary>
    /// Whether a file is a data-protection key as ASP.NET Core writes it: named key-&lt;GUID&gt;.xml, plain XML without a
    /// DTD, and every type it names (deserializer, decryptor) from ASP.NET Core Data Protection itself.
    /// </summary>
    /// <param name="path">The key file.</param>
    public static bool IsSafeKeyFile(string path)
    {
        if (!KeyFilePattern().IsMatch(Path.GetFileName(path)))
        {
            return false;
        }
        try
        {
            using var reader = XmlReader.Create(path, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
            var sawKey = false;
            while (reader.Read())
            {
                if (reader.NodeType != XmlNodeType.Element)
                {
                    continue;
                }
                sawKey |= reader.Depth == 0 && reader.LocalName == "key";
                for (var i = 0; i < reader.AttributeCount; i++)
                {
                    reader.MoveToAttribute(i);
                    if (reader.LocalName.EndsWith("Type", StringComparison.Ordinal)
                        && !reader.Value.StartsWith("Microsoft.AspNetCore.DataProtection.", StringComparison.Ordinal))
                    {
                        return false;
                    }
                }
                reader.MoveToElement();
            }
            return sawKey;
        }
        catch (XmlException)
        {
            return false;
        }
    }

    /// <summary>Whether a table exists in the database.</summary>
    /// <param name="connection">An open connection.</param>
    /// <param name="table">The table name.</param>
    private static bool TableExists(SqliteConnection connection, string table)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = @name;";
        command.Parameters.AddWithValue("@name", table);
        return command.ExecuteScalar() is not null;
    }

    /// <summary>A vault ID: 32 lowercase hex digits (a GUID in the "N" format).</summary>
    [GeneratedRegex("^[0-9a-f]{32}$")]
    private static partial Regex VaultIdPattern();

    /// <summary>The file name ASP.NET Core Data Protection gives a key.</summary>
    [GeneratedRegex("^key-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\.xml$")]
    private static partial Regex KeyFilePattern();
}
