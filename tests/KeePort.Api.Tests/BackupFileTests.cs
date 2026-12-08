using System.Buffers.Binary;
using System.Formats.Tar;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using KeePort.Api.Services.Backup;

namespace KeePort.Api.Tests;

/// <summary>Checks the encrypted backup format and the archive inside it.</summary>
public sealed class BackupFileTests : IDisposable
{
    private const string Passphrase = "correct horse battery staple";
    private static readonly (int, int, int) CheapKdf = (1024, 1, 1);
    private readonly string _dir = Path.Combine(Path.GetTempPath(), $"keeport-backup-tests-{Guid.NewGuid():N}");

    /// <summary>Creates a scratch folder.</summary>
    public BackupFileTests() => Directory.CreateDirectory(_dir);

    /// <summary>Removes the scratch folder.</summary>
    public void Dispose()
    {
        try { Directory.Delete(_dir, recursive: true); } catch (IOException) { /* best effort */ }
    }

    /// <summary>Writes a payload with small blocks, so several blocks are involved.</summary>
    /// <param name="payload">The plain payload.</param>
    /// <param name="passphrase">The passphrase.</param>
    private static async Task<byte[]> WriteAsync(byte[] payload, string passphrase = Passphrase)
    {
        using var output = new MemoryStream();
        var key = await BackupFile.WriteAsync(output, passphrase, BackupFile.ComputeKeyId(passphrase, CheapKdf), "0.33.0", DateTimeOffset.UtcNow,
            /* Writes the payload. */ async (stream, token) => await stream.WriteAsync(payload, token), CancellationToken.None, CheapKdf, chunkSize: 100);
        Assert.Equal(32, key.Length);
        return output.ToArray();
    }

    /// <summary>Opens a backup and reads the whole payload.</summary>
    /// <param name="file">The backup bytes.</param>
    /// <param name="passphrase">The passphrase.</param>
    private static byte[] Read(byte[] file, string passphrase = Passphrase)
    {
        using var input = new MemoryStream(file);
        var (header, headerBytes) = BackupFile.ReadHeader(input);
        var key = BackupFile.UnwrapKey(header, passphrase);
        using var payload = BackupFile.OpenPayload(input, headerBytes, header, key);
        using var result = new MemoryStream();
        payload.CopyTo(result);
        return result.ToArray();
    }

    /// <summary>The payload comes back unchanged, also when it is an exact multiple of the block size or empty.</summary>
    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(100)]
    [InlineData(250)]
    [InlineData(1000)]
    public async Task Payload_Round_Trips(int length)
    {
        var payload = Enumerable.Range(0, length).Select(/* Some bytes. */ i => (byte)(i * 7)).ToArray();
        Assert.Equal(payload, Read(await WriteAsync(payload)));
    }

    /// <summary>The header names version and key ID but nothing about the content.</summary>
    [Fact]
    public async Task Header_Reveals_Only_Format_Version_And_Key_Id()
    {
        var file = await WriteAsync(Encoding.UTF8.GetBytes("alice family.kdbx"));
        using var input = new MemoryStream(file);
        var (header, headerBytes) = BackupFile.ReadHeader(input);
        Assert.Equal("0.33.0", header.KeePortVersion);
        Assert.Equal(BackupFile.ComputeKeyId(Passphrase, CheapKdf), header.KeyId);
        Assert.DoesNotContain("alice", Encoding.UTF8.GetString(file));
        Assert.DoesNotContain("family", Encoding.UTF8.GetString(headerBytes));
    }

    /// <summary>A wrong passphrase is reported as such.</summary>
    [Fact]
    public async Task Wrong_Passphrase_Is_Rejected()
    {
        var file = await WriteAsync([1, 2, 3]);
        Assert.Throws<BackupPassphraseException>(/* Opens with another passphrase. */ () => Read(file, "another long passphrase"));
    }

    /// <summary>Any changed byte after the header is detected.</summary>
    [Fact]
    public async Task Changed_Byte_Is_Detected()
    {
        var file = await WriteAsync(new byte[300]);
        file[^20] ^= 0x01;
        Assert.Throws<BackupCorruptException>(/* Reads the damaged file. */ () => Read(file));
    }

    /// <summary>A file cut off at a block boundary is detected, because the last block is marked.</summary>
    [Fact]
    public async Task Cut_Off_File_Is_Detected()
    {
        var file = await WriteAsync(new byte[300]);
        var blockSize = 4 + 100 + 16;
        Assert.Throws<BackupCorruptException>(/* Reads the shortened file. */ () => Read(file[..^(4 + 16)]));
        Assert.Throws<BackupCorruptException>(/* Drops the last full block too. */ () => Read(file[..^(blockSize + 4 + 16)]));
    }

    /// <summary>Data appended after the last block is detected.</summary>
    [Fact]
    public async Task Appended_Data_Is_Detected()
    {
        var file = await WriteAsync(new byte[150]);
        Assert.Throws<BackupCorruptException>(/* Reads the extended file. */ () => Read([.. file, 0x00]));
    }

    /// <summary>Swapping two blocks is detected, because each block's nonce is its number.</summary>
    [Fact]
    public async Task Swapped_Blocks_Are_Detected()
    {
        var file = await WriteAsync(Enumerable.Range(0, 300).Select(/* Distinct bytes. */ i => (byte)i).ToArray());
        var headerLength = 8 + 2 + 4 + BinaryPrimitives.ReadInt32BigEndian(file.AsSpan(10));
        var blockSize = 4 + 100 + 16;
        var swapped = file.ToArray();
        file.AsSpan(headerLength, blockSize).CopyTo(swapped.AsSpan(headerLength + blockSize));
        file.AsSpan(headerLength + blockSize, blockSize).CopyTo(swapped.AsSpan(headerLength));
        Assert.Throws<BackupCorruptException>(/* Reads the reordered file. */ () => Read(swapped));
    }

    /// <summary>A crafted header with an excessive Argon2 cost is rejected before any work.</summary>
    [Fact]
    public async Task Excessive_Key_Cost_Is_Rejected()
    {
        var file = await WriteAsync([1]);
        using var input = new MemoryStream(file);
        var (header, _) = BackupFile.ReadHeader(input);
        var crafted = header with { Kdf = header.Kdf with { MemoryKiB = 64 * 1024 * 1024 } };
        Assert.Throws<BackupCorruptException>(/* Unwraps with the crafted cost. */ () => BackupFile.UnwrapKey(crafted, Passphrase));
        // Since 0.35.3 the limit is 256 MiB and 10 passes: 1 GiB or 20 passes would stall a small NAS for minutes.
        Assert.Throws<BackupCorruptException>(/* 1 GiB. */ () => BackupFile.UnwrapKey(header with { Kdf = header.Kdf with { MemoryKiB = 1024 * 1024 } }, Passphrase));
        Assert.Throws<BackupCorruptException>(/* 20 passes. */ () => BackupFile.UnwrapKey(header with { Kdf = header.Kdf with { Iterations = 20 } }, Passphrase));
    }

    /// <summary>Other files are not taken for backups.</summary>
    [Fact]
    public void Other_Files_Are_Not_Backups()
    {
        using var input = new MemoryStream(Encoding.UTF8.GetBytes("PK\u0003\u0004 something else entirely"));
        Assert.Throws<BackupCorruptException>(/* Reads a non-backup. */ () => BackupFile.ReadHeader(input));
    }

    /// <summary>Only the database and files below the known data folders are allowed in an archive.</summary>
    [Theory]
    [InlineData("keeport.db", true)]
    [InlineData("vault/abc.kdbx", true)]
    [InlineData("vault-versions/abc/3.kdbx", true)]
    [InlineData("keys/key-1.xml", true)]
    [InlineData("tls/admin.pfx", true)]
    [InlineData("../etc/passwd", false)]
    [InlineData("vault/../../x", false)]
    [InlineData("/vault/abc.kdbx", false)]
    [InlineData("vault\\abc.kdbx", false)]
    [InlineData("other/file", false)]
    [InlineData("vault", false)]
    [InlineData("vault//abc", false)]
    [InlineData("C:/vault/abc", false)]
    public void Archive_Paths_Are_Checked(string path, bool allowed) => Assert.Equal(allowed, BackupArchive.IsAllowedPath(path));

    /// <summary>A staged folder is packed and unpacked with identical files.</summary>
    [Fact]
    public async Task Archive_Round_Trips_With_Hashes()
    {
        var staging = Path.Combine(_dir, "staging");
        Directory.CreateDirectory(Path.Combine(staging, "vault"));
        Directory.CreateDirectory(Path.Combine(staging, "keys"));
        await File.WriteAllTextAsync(Path.Combine(staging, "keeport.db"), "db");
        await File.WriteAllTextAsync(Path.Combine(staging, "vault", "a.kdbx"), "vault a");
        await File.WriteAllTextAsync(Path.Combine(staging, "keys", "key-1.xml"), "<key/>");
        await File.WriteAllTextAsync(Path.Combine(staging, "stray.txt"), "not listed");
        var manifest = new BackupManifest(1, DateTimeOffset.UtcNow, "0.33.0", "manual", new BackupCounts(1, 1, 0, 0, 0, 0, 0), BackupArchive.DescribeFiles(staging));
        Assert.Equal(["keeport.db", "keys/key-1.xml", "vault/a.kdbx"], manifest.Files.Select(/* Path. */ f => f.Path));

        using var packed = new MemoryStream();
        await BackupArchive.WriteAsync(packed, staging, manifest, CancellationToken.None);
        packed.Position = 0;
        var target = Path.Combine(_dir, "target");
        var read = await BackupArchive.ReadAsync(packed, target, CancellationToken.None);
        Assert.Equal(3, read.Files.Count);
        Assert.Equal("vault a", await File.ReadAllTextAsync(Path.Combine(target, "vault", "a.kdbx")));
        Assert.False(File.Exists(Path.Combine(target, "stray.txt")));
    }

    /// <summary>An archive entry that the manifest does not list, or with a different hash, is rejected.</summary>
    [Fact]
    public async Task Archive_Rejects_Unlisted_And_Changed_Files()
    {
        var manifest = new BackupManifest(1, DateTimeOffset.UtcNow, "0.33.0", "manual", new BackupCounts(0, 0, 0, 0, 0, 0, 0),
            [new BackupManifestFile("keeport.db", 2, new string('0', 64))]);
        await Assert.ThrowsAsync<BackupCorruptException>(/* Changed content. */ () => BackupArchive.ReadAsync(Pack(manifest, ("keeport.db", "db")), null, CancellationToken.None));
        var good = manifest with { Files = [new BackupManifestFile("keeport.db", 2, Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData("db"u8)))] };
        await Assert.ThrowsAsync<BackupCorruptException>(/* Extra entry. */ () => BackupArchive.ReadAsync(Pack(good, ("keeport.db", "db"), ("vault/x.kdbx", "x")), null, CancellationToken.None));
        await Assert.ThrowsAsync<BackupCorruptException>(/* Missing entry. */ () => BackupArchive.ReadAsync(Pack(good), null, CancellationToken.None));
        await BackupArchive.ReadAsync(Pack(good, ("keeport.db", "db")), null, CancellationToken.None);
    }

    /// <summary>Builds an archive by hand, with any entries.</summary>
    /// <param name="manifest">The manifest to put first.</param>
    /// <param name="entries">Name and text of the following entries.</param>
    private static MemoryStream Pack(BackupManifest manifest, params (string Name, string Text)[] entries)
    {
        var output = new MemoryStream();
        using (var gzip = new GZipStream(output, CompressionLevel.Fastest, leaveOpen: true))
        using (var tar = new TarWriter(gzip, TarEntryFormat.Pax, leaveOpen: true))
        {
            tar.WriteEntry(new PaxTarEntry(TarEntryType.RegularFile, "manifest.json")
            {
                DataStream = new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(manifest, new JsonSerializerOptions(JsonSerializerDefaults.Web)))
            });
            foreach (var (name, text) in entries)
            {
                tar.WriteEntry(new PaxTarEntry(TarEntryType.RegularFile, name) { DataStream = new MemoryStream(Encoding.UTF8.GetBytes(text)) });
            }
        }
        output.Position = 0;
        return output;
    }

    /// <summary>The daily time follows the time zone, also across the change to summer and winter time.</summary>
    [Fact]
    public void Schedule_Follows_The_Time_Zone()
    {
        var berlin = TimeZoneInfo.FindSystemTimeZoneById("Europe/Berlin");
        // Winter: 21:00 in Berlin is 20:00 UTC.
        var winter = BackupSchedule.NextRun(new DateTimeOffset(2026, 12, 6, 12, 0, 0, TimeSpan.Zero), "21:00", berlin);
        Assert.Equal(new DateTimeOffset(2026, 12, 6, 20, 0, 0, TimeSpan.Zero), winter.ToUniversalTime());
        // Summer: 21:00 in Berlin is 19:00 UTC.
        var summer = BackupSchedule.NextRun(new DateTimeOffset(2026, 7, 1, 20, 0, 0, TimeSpan.Zero), "21:00", berlin);
        Assert.Equal(new DateTimeOffset(2026, 7, 2, 19, 0, 0, TimeSpan.Zero), summer.ToUniversalTime());
        // 02:30 does not exist on 2027-03-28 in Berlin; the backup runs at 03:00 summer time instead.
        var skipped = BackupSchedule.NextRun(new DateTimeOffset(2027, 3, 27, 12, 0, 0, TimeSpan.Zero), "02:30", berlin);
        Assert.Equal(new DateTimeOffset(2027, 3, 28, 1, 0, 0, TimeSpan.Zero), skipped.ToUniversalTime());
        // The last slot before 20:30 UTC on a winter day is the same day's 21:00 Berlin = 20:00 UTC.
        Assert.Equal(new DateTimeOffset(2026, 12, 6, 20, 0, 0, TimeSpan.Zero),
            BackupSchedule.LastSlot(new DateTimeOffset(2026, 12, 6, 20, 30, 0, TimeSpan.Zero), "21:00", berlin).ToUniversalTime());
        Assert.Equal(new DateTimeOffset(2026, 12, 5, 20, 0, 0, TimeSpan.Zero),
            BackupSchedule.LastSlot(new DateTimeOffset(2026, 12, 6, 19, 59, 0, TimeSpan.Zero), "21:00", berlin).ToUniversalTime());
    }
}
