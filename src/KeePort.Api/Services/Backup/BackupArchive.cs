using System.Formats.Tar;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;

namespace KeePort.Api.Services.Backup;

/// <summary>One file in a backup.</summary>
/// <param name="Path">The path inside the backup, with forward slashes, e.g. "vault/abc.kdbx".</param>
/// <param name="Size">The size in bytes.</param>
/// <param name="Sha256">The SHA-256 of the content, lower-case hex.</param>
public sealed record BackupManifestFile(string Path, long Size, string Sha256);

/// <summary>How much of each kind of data a backup holds, for the list and the restore preview.</summary>
/// <param name="Users">Accounts.</param>
/// <param name="Vaults">Vault files, including deleted ones.</param>
/// <param name="Versions">Kept earlier versions of vaults.</param>
/// <param name="AppPasswords">WebDAV app passwords.</param>
/// <param name="AuditEntries">Audit log entries.</param>
/// <param name="WebDavEntries">WebDAV log entries.</param>
/// <param name="EmailEntries">E-mail log entries.</param>
public sealed record BackupCounts(int Users, int Vaults, int Versions, int AppPasswords, int AuditEntries, int WebDavEntries, int EmailEntries);

/// <summary>The table of contents of a backup; the first file in the archive.</summary>
/// <param name="FormatVersion">The backup format version.</param>
/// <param name="CreatedAt">When the backup was made.</param>
/// <param name="KeePortVersion">The KeePort version that made it.</param>
/// <param name="Trigger">What started it: schedule, manual or beforeRestore.</param>
/// <param name="Counts">How much data it holds.</param>
/// <param name="Files">Every file with its size and hash.</param>
public sealed record BackupManifest(
    int FormatVersion,
    DateTimeOffset CreatedAt,
    string KeePortVersion,
    string Trigger,
    BackupCounts Counts,
    IReadOnlyList<BackupManifestFile> Files);

/// <summary>
/// The payload of a backup: a gzip-compressed tar archive whose first file is <c>manifest.json</c>, followed by the
/// files of the data directory. Extracting checks every name and every hash, so a damaged or crafted archive cannot
/// write outside the target folder or slip in files the manifest does not list.
/// </summary>
public static class BackupArchive
{
    /// <summary>The most files a backup may hold; KeePort writes a few per vault and version.</summary>
    public const int MaxFiles = 200_000;

    /// <summary>
    /// Refuses to unpack a backup that has too many files or does not fit on the disk with 512 MiB to spare: unpacking
    /// goes to the data volume, and a full disk would stop the running KeePort. Sizes come from the manifest; each file
    /// is checked against its size while it is written.
    /// </summary>
    /// <param name="manifest">The manifest.</param>
    /// <param name="targetDir">Where the files go.</param>
    /// <exception cref="BackupCorruptException">The backup does not fit.</exception>
    private static void CheckSpace(BackupManifest manifest, string targetDir)
    {
        if (manifest.Files.Count > MaxFiles)
        {
            throw new BackupCorruptException($"The backup lists {manifest.Files.Count} files; at most {MaxFiles} are allowed.");
        }
        long total = 0;
        foreach (var file in manifest.Files)
        {
            if (file.Size < 0)
            {
                throw new BackupCorruptException("The backup lists a file with a negative size.");
            }
            total += file.Size;
            if (total < 0)
            {
                throw new BackupCorruptException("The backup lists more data than any disk holds.");
            }
        }
        long free;
        try
        {
            free = new DriveInfo(Path.GetFullPath(targetDir)).AvailableFreeSpace;
        }
        catch (Exception ex) when (ex is ArgumentException or IOException or UnauthorizedAccessException)
        {
            return;
        }
        const long Reserve = 512L * 1024 * 1024;
        if (total > free - Reserve)
        {
            throw new BackupCorruptException($"The backup needs {total / (1024 * 1024)} MiB, but only {Math.Max(0, free - Reserve) / (1024 * 1024)} MiB are free on the data volume (512 MiB are kept free).");
        }
    }

    /// <summary>The name of the manifest inside the archive.</summary>
    public const string ManifestName = "manifest.json";

    /// <summary>The database file inside the archive.</summary>
    public const string DatabaseName = "keeport.db";

    /// <summary>The folders of the data directory that a backup holds.</summary>
    public static readonly IReadOnlyList<string> Folders = ["vault", "vault-versions", "tls", "keys"];

    private const long MaxManifestSize = 64L * 1024 * 1024;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    /// <summary>Lists the files of a staged data folder and computes their hashes, in a fixed order.</summary>
    /// <param name="stagingDir">The folder with keeport.db and the data folders.</param>
    public static List<BackupManifestFile> DescribeFiles(string stagingDir)
    {
        var files = new List<BackupManifestFile>();
        foreach (var path in Directory.EnumerateFiles(stagingDir, "*", SearchOption.AllDirectories))
        {
            var relative = Path.GetRelativePath(stagingDir, path).Replace(Path.DirectorySeparatorChar, '/');
            if (!IsAllowedPath(relative))
            {
                continue;
            }
            using var stream = File.OpenRead(path);
            files.Add(new BackupManifestFile(relative, stream.Length, Convert.ToHexStringLower(SHA256.HashData(stream))));
        }
        files.Sort(/* Orders by path, so the archive does not depend on the file system. */ (a, b) => string.CompareOrdinal(a.Path, b.Path));
        return files;
    }

    /// <summary>Writes the manifest and the listed files of the staging folder as a compressed tar archive.</summary>
    /// <param name="output">The (encrypting) stream to write to; it stays open.</param>
    /// <param name="stagingDir">The folder that holds the files.</param>
    /// <param name="manifest">The manifest; its file list decides what is written.</param>
    /// <param name="cancellationToken">Cancels the write.</param>
    public static async Task WriteAsync(Stream output, string stagingDir, BackupManifest manifest, CancellationToken cancellationToken)
    {
        await using var gzip = new GZipStream(output, CompressionLevel.Optimal, leaveOpen: true);
        await using var tar = new TarWriter(gzip, TarEntryFormat.Pax, leaveOpen: true);
        var manifestBytes = JsonSerializer.SerializeToUtf8Bytes(manifest, Json);
        var manifestEntry = new PaxTarEntry(TarEntryType.RegularFile, ManifestName)
        {
            DataStream = new MemoryStream(manifestBytes),
            ModificationTime = manifest.CreatedAt
        };
        await tar.WriteEntryAsync(manifestEntry, cancellationToken);
        foreach (var file in manifest.Files)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var source = Path.Combine(stagingDir, file.Path.Replace('/', Path.DirectorySeparatorChar));
            await using var data = File.OpenRead(source);
            var entry = new PaxTarEntry(TarEntryType.RegularFile, file.Path)
            {
                DataStream = data,
                ModificationTime = manifest.CreatedAt
            };
            await tar.WriteEntryAsync(entry, cancellationToken);
        }
    }

    /// <summary>
    /// Reads a payload, checks every file against the manifest and, with a target folder, writes the files there.
    /// </summary>
    /// <param name="payload">The decrypted payload stream.</param>
    /// <param name="targetDir">Where to write the files; null only checks them.</param>
    /// <param name="cancellationToken">Cancels the read.</param>
    /// <returns>The manifest.</returns>
    /// <exception cref="BackupCorruptException">A file is missing, unexpected, damaged or has an unsafe name.</exception>
    public static async Task<BackupManifest> ReadAsync(Stream payload, string? targetDir, CancellationToken cancellationToken)
    {
        try
        {
            await using var gzip = new GZipStream(payload, CompressionMode.Decompress, leaveOpen: true);
            await using var tar = new TarReader(gzip, leaveOpen: true);
            var first = await tar.GetNextEntryAsync(copyData: false, cancellationToken);
            if (first is null || first.Name != ManifestName || first.EntryType is not (TarEntryType.RegularFile or TarEntryType.V7RegularFile) ||
                first.Length > MaxManifestSize || first.DataStream is null)
            {
                throw new BackupCorruptException("The backup has no table of contents.");
            }
            BackupManifest? manifest;
            try
            {
                manifest = await JsonSerializer.DeserializeAsync<BackupManifest>(first.DataStream, Json, cancellationToken);
            }
            catch (JsonException ex)
            {
                throw new BackupCorruptException("The table of contents of the backup is damaged.", ex);
            }
            if (manifest?.Files is null || manifest.Counts is null)
            {
                throw new BackupCorruptException("The table of contents of the backup is damaged.");
            }
            if (targetDir is not null)
            {
                CheckSpace(manifest, targetDir);
            }
            var expected = new Dictionary<string, BackupManifestFile>(StringComparer.Ordinal);
            foreach (var file in manifest.Files)
            {
                if (!IsAllowedPath(file.Path) || !expected.TryAdd(file.Path, file))
                {
                    throw new BackupCorruptException($"The backup lists an unexpected file: {file.Path}");
                }
            }

            var seen = new HashSet<string>(StringComparer.Ordinal);
            while (await tar.GetNextEntryAsync(copyData: false, cancellationToken) is { } entry)
            {
                if (entry.EntryType is not (TarEntryType.RegularFile or TarEntryType.V7RegularFile) ||
                    !expected.TryGetValue(entry.Name, out var file) || !seen.Add(entry.Name) || entry.DataStream is null)
                {
                    throw new BackupCorruptException($"The backup contains an unexpected entry: {entry.Name}");
                }
                if (entry.Length != file.Size)
                {
                    throw new BackupCorruptException($"A file in the backup has the wrong size: {entry.Name}");
                }
                var hash = targetDir is null
                    ? await HashAsync(entry.DataStream, cancellationToken)
                    : await ExtractAsync(entry.DataStream, SafeTarget(targetDir, entry.Name), cancellationToken);
                if (!string.Equals(hash, file.Sha256, StringComparison.OrdinalIgnoreCase))
                {
                    throw new BackupCorruptException($"A file in the backup is damaged: {entry.Name}");
                }
            }
            if (seen.Count != expected.Count)
            {
                throw new BackupCorruptException("Files listed in the backup are missing.");
            }
            // Reads to the very end, so the check of the last encrypted block (nothing cut off or appended) always runs.
            await gzip.CopyToAsync(Stream.Null, cancellationToken);
            await payload.CopyToAsync(Stream.Null, cancellationToken);
            return manifest;
        }
        catch (Exception ex) when (ex is InvalidDataException or FormatException or EndOfStreamException)
        {
            throw new BackupCorruptException("The backup file is damaged.", ex);
        }
    }

    /// <summary>Whether a path inside a backup is one KeePort writes: the database or a file below a data folder.</summary>
    /// <param name="path">The path with forward slashes.</param>
    public static bool IsAllowedPath(string path)
    {
        if (string.IsNullOrEmpty(path) || path.Length > 500 || path.Contains('\\') || path.StartsWith('/') || path.Contains('\0') || path.Contains(':'))
        {
            return false;
        }
        var parts = path.Split('/');
        if (parts.Any(/* Rejects empty, current and parent segments. */ p => p.Length == 0 || p == "." || p == ".."))
        {
            return false;
        }
        return path == DatabaseName || (parts.Length >= 2 && Folders.Contains(parts[0]));
    }

    /// <summary>Resolves a checked archive path below the target folder and makes sure it stays there.</summary>
    /// <param name="targetDir">The extraction folder.</param>
    /// <param name="path">The archive path.</param>
    private static string SafeTarget(string targetDir, string path)
    {
        var root = Path.GetFullPath(targetDir);
        var full = Path.GetFullPath(Path.Combine(root, path.Replace('/', Path.DirectorySeparatorChar)));
        if (!full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.Ordinal))
        {
            throw new BackupCorruptException($"The backup contains an unsafe path: {path}");
        }
        return full;
    }

    /// <summary>Writes a stream to a file and returns its SHA-256.</summary>
    /// <param name="data">The content.</param>
    /// <param name="target">The file to create.</param>
    /// <param name="cancellationToken">Cancels the write.</param>
    private static async Task<string> ExtractAsync(Stream data, string target, CancellationToken cancellationToken)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write, Share = FileShare.None };
        if (!OperatingSystem.IsWindows())
        {
            // Everything from a backup is only for KeePort: the TLS key and the data-protection keys most of all.
            options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        }
        await using var output = new FileStream(target, options);
        var buffer = new byte[81920];
        int read;
        while ((read = await data.ReadAsync(buffer, cancellationToken)) > 0)
        {
            hash.AppendData(buffer, 0, read);
            await output.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
        }
        return Convert.ToHexStringLower(hash.GetHashAndReset());
    }

    /// <summary>Computes the SHA-256 of a stream.</summary>
    /// <param name="data">The content.</param>
    /// <param name="cancellationToken">Cancels the read.</param>
    private static async Task<string> HashAsync(Stream data, CancellationToken cancellationToken)
        => Convert.ToHexStringLower(await SHA256.HashDataAsync(data, cancellationToken));
}
