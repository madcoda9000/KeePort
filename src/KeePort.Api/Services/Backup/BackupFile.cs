using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Konscious.Security.Cryptography;

namespace KeePort.Api.Services.Backup;

/// <summary>The Argon2id parameters that turn the backup passphrase into a key.</summary>
/// <param name="MemoryKiB">Memory in KiB.</param>
/// <param name="Iterations">Number of passes.</param>
/// <param name="Parallelism">Number of lanes.</param>
/// <param name="Salt">The random salt, Base64.</param>
public sealed record BackupKdf(int MemoryKiB, int Iterations, int Parallelism, string Salt);

/// <summary>
/// The plain-text header of a backup file. It names no users, vaults or paths: only the format, when and by which KeePort
/// version the backup was made, which passphrase it needs (as a short key ID) and how the data key is wrapped.
/// </summary>
/// <param name="Format">Always "keeport-backup".</param>
/// <param name="FormatVersion">The version of this file format.</param>
/// <param name="CreatedAt">When the backup was made.</param>
/// <param name="KeePortVersion">The KeePort version that made it.</param>
/// <param name="KeyId">A short ID of the passphrase, to tell which backups the current passphrase opens.</param>
/// <param name="Kdf">How the passphrase is turned into the key that wraps the data key.</param>
/// <param name="WrappedKeyNonce">The AES-GCM nonce of the wrapped data key, Base64.</param>
/// <param name="WrappedKey">The data key encrypted with the passphrase key, with its tag, Base64.</param>
/// <param name="ChunkSize">The plain-text size of each encrypted block.</param>
public sealed record BackupHeader(
    string Format,
    int FormatVersion,
    DateTimeOffset CreatedAt,
    string KeePortVersion,
    string KeyId,
    BackupKdf Kdf,
    string WrappedKeyNonce,
    string WrappedKey,
    int ChunkSize);

/// <summary>The backup cannot be opened with the given passphrase.</summary>
/// <param name="message">What went wrong.</param>
public sealed class BackupPassphraseException(string message) : Exception(message);

/// <summary>The backup file is damaged, cut off, changed or not a KeePort backup.</summary>
/// <param name="message">What went wrong.</param>
/// <param name="inner">The underlying error, if any.</param>
public sealed class BackupCorruptException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>
/// Reads and writes the KeePort backup format (<c>.kpbak</c>):
/// <list type="number">
/// <item>8 bytes "KPBACKUP", 2 bytes format version, 4 bytes header length, the header as UTF-8 JSON.</item>
/// <item>The payload in blocks: 4 bytes plain-text length (the high bit marks the last block), then the AES-256-GCM
/// ciphertext and its 16-byte tag. The nonce is the block number plus the last-block flag, the associated data is the
/// SHA-256 of the header, so blocks cannot be removed, reordered, cut off or moved to another file.</item>
/// </list>
/// The data key is random per backup and wrapped with a key derived from the passphrase with Argon2id.
/// </summary>
public static class BackupFile
{
    /// <summary>The file name extension of backups.</summary>
    public const string Extension = ".kpbak";

    /// <summary>The format version written by this KeePort.</summary>
    public const int CurrentFormatVersion = 1;

    /// <summary>Default plain-text size of a block.</summary>
    public const int DefaultChunkSize = 1024 * 1024;

    private const string FormatName = "keeport-backup";
    private const int MaxHeaderLength = 64 * 1024;
    private const int MaxChunkSize = 16 * 1024 * 1024;
    private const uint LastChunkFlag = 0x8000_0000;
    private const int TagSize = 16;
    private const int NonceSize = 12;
    private static readonly byte[] Magic = "KPBACKUP"u8.ToArray();
    private static readonly byte[] KeyIdSalt = "KeePort backup key id v1"u8.ToArray();
    private static readonly byte[] WrapAssociatedData = "KeePort backup data key v1"u8.ToArray();

    /// <summary>The Argon2id cost used for new backups: 64 MiB, 3 passes, 4 lanes.</summary>
    public static readonly (int MemoryKiB, int Iterations, int Parallelism) DefaultKdf = (64 * 1024, 3, 4);

    /// <summary>
    /// Upper limits for the cost read from a file, so a crafted file cannot exhaust the server: 256 MiB, 10 passes and 8
    /// lanes, four times what KeePort writes. A small NAS stays responsive while a foreign upload is checked.
    /// </summary>
    public static readonly (int MemoryKiB, int Iterations, int Parallelism) MaxKdf = (256 * 1024, 10, 8);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.Never
    };

    /// <summary>
    /// Derives the short key ID of a passphrase: Argon2id with a fixed salt, hashed and cut to 8 bytes. It tells which
    /// backups a passphrase opens without trying each file; guessing the passphrase from it costs as much as from the
    /// wrapped key.
    /// </summary>
    /// <param name="passphrase">The backup passphrase.</param>
    /// <param name="kdf">The Argon2id cost; null for the default.</param>
    public static string ComputeKeyId(string passphrase, (int MemoryKiB, int Iterations, int Parallelism)? kdf = null)
    {
        var cost = kdf ?? DefaultKdf;
        var derived = DeriveKey(passphrase, KeyIdSalt, cost.MemoryKiB, cost.Iterations, cost.Parallelism);
        var id = Convert.ToHexStringLower(SHA256.HashData(derived).AsSpan(0, 8));
        CryptographicOperations.ZeroMemory(derived);
        return id;
    }

    /// <summary>
    /// Writes a backup: the header, then everything <paramref name="writePayload"/> writes, encrypted in blocks.
    /// </summary>
    /// <param name="output">The file to write to.</param>
    /// <param name="passphrase">The backup passphrase.</param>
    /// <param name="keyId">The passphrase's key ID (<see cref="ComputeKeyId"/>).</param>
    /// <param name="keePortVersion">The running KeePort version.</param>
    /// <param name="createdAt">When the backup is made.</param>
    /// <param name="writePayload">Writes the plain payload into the given stream.</param>
    /// <param name="cancellationToken">Cancels the write.</param>
    /// <param name="kdf">The Argon2id cost; null for the default.</param>
    /// <param name="chunkSize">The block size; 0 for the default.</param>
    /// <returns>The data key, so the caller can check the written file without deriving it again; zero it after use.</returns>
    public static async Task<byte[]> WriteAsync(
        Stream output,
        string passphrase,
        string keyId,
        string keePortVersion,
        DateTimeOffset createdAt,
        Func<Stream, CancellationToken, Task> writePayload,
        CancellationToken cancellationToken,
        (int MemoryKiB, int Iterations, int Parallelism)? kdf = null,
        int chunkSize = 0)
    {
        var cost = kdf ?? DefaultKdf;
        chunkSize = chunkSize > 0 ? chunkSize : DefaultChunkSize;
        var salt = RandomNumberGenerator.GetBytes(16);
        var dataKey = RandomNumberGenerator.GetBytes(32);
        var wrapKey = DeriveKey(passphrase, salt, cost.MemoryKiB, cost.Iterations, cost.Parallelism);
        var wrapNonce = RandomNumberGenerator.GetBytes(NonceSize);
        var wrapped = new byte[dataKey.Length + TagSize];
        using (var aes = new AesGcm(wrapKey, TagSize))
        {
            aes.Encrypt(wrapNonce, dataKey, wrapped.AsSpan(0, dataKey.Length), wrapped.AsSpan(dataKey.Length), WrapAssociatedData);
        }
        CryptographicOperations.ZeroMemory(wrapKey);

        var header = new BackupHeader(FormatName, CurrentFormatVersion, createdAt, keePortVersion, keyId,
            new BackupKdf(cost.MemoryKiB, cost.Iterations, cost.Parallelism, Convert.ToBase64String(salt)),
            Convert.ToBase64String(wrapNonce), Convert.ToBase64String(wrapped), chunkSize);
        var headerBytes = JsonSerializer.SerializeToUtf8Bytes(header, Json);

        var prefix = new byte[Magic.Length + 2 + 4];
        Magic.CopyTo(prefix, 0);
        BinaryPrimitives.WriteUInt16BigEndian(prefix.AsSpan(Magic.Length), CurrentFormatVersion);
        BinaryPrimitives.WriteInt32BigEndian(prefix.AsSpan(Magic.Length + 2), headerBytes.Length);
        await output.WriteAsync(prefix, cancellationToken);
        await output.WriteAsync(headerBytes, cancellationToken);

        await using (var encrypting = new EncryptingStream(output, dataKey, SHA256.HashData(headerBytes), chunkSize))
        {
            await writePayload(encrypting, cancellationToken);
            await encrypting.FinishAsync(cancellationToken);
        }
        await output.FlushAsync(cancellationToken);
        return dataKey;
    }

    /// <summary>Reads the header of a backup without the passphrase.</summary>
    /// <param name="input">The backup file, positioned at its start; afterwards it is positioned at the payload.</param>
    /// <returns>The header and its raw bytes (needed to open the payload).</returns>
    /// <exception cref="BackupCorruptException">The file is not a KeePort backup or its header is damaged.</exception>
    public static (BackupHeader Header, byte[] HeaderBytes) ReadHeader(Stream input)
    {
        var prefix = new byte[Magic.Length + 2 + 4];
        if (!TryReadExactly(input, prefix))
        {
            throw new BackupCorruptException("This is not a KeePort backup file.");
        }
        if (!prefix.AsSpan(0, Magic.Length).SequenceEqual(Magic))
        {
            throw new BackupCorruptException("This is not a KeePort backup file.");
        }
        var formatVersion = BinaryPrimitives.ReadUInt16BigEndian(prefix.AsSpan(Magic.Length));
        if (formatVersion != CurrentFormatVersion)
        {
            throw new BackupCorruptException($"The backup uses format version {formatVersion}, which this KeePort cannot read. Update KeePort first.");
        }
        var length = BinaryPrimitives.ReadInt32BigEndian(prefix.AsSpan(Magic.Length + 2));
        if (length is <= 0 or > MaxHeaderLength)
        {
            throw new BackupCorruptException("The backup header is damaged.");
        }
        var headerBytes = new byte[length];
        if (!TryReadExactly(input, headerBytes))
        {
            throw new BackupCorruptException("The backup file is cut off.");
        }
        BackupHeader? header;
        try
        {
            header = JsonSerializer.Deserialize<BackupHeader>(headerBytes, Json);
        }
        catch (JsonException ex)
        {
            throw new BackupCorruptException("The backup header is damaged.", ex);
        }
        if (header is null || header.Format != FormatName || header.FormatVersion != formatVersion || header.Kdf is null ||
            header.ChunkSize is <= 0 or > MaxChunkSize || string.IsNullOrEmpty(header.KeePortVersion) || header.KeyId is null)
        {
            throw new BackupCorruptException("The backup header is damaged.");
        }
        return (header, headerBytes);
    }

    /// <summary>Reads only the header of a backup file on disk; null when it is not a readable backup.</summary>
    /// <param name="path">The file.</param>
    public static BackupHeader? TryReadHeader(string path)
    {
        try
        {
            using var stream = File.OpenRead(path);
            return ReadHeader(stream).Header;
        }
        catch (Exception ex) when (ex is BackupCorruptException or IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    /// <summary>Unwraps the data key of a backup with the passphrase.</summary>
    /// <param name="header">The backup header.</param>
    /// <param name="passphrase">The passphrase to try.</param>
    /// <exception cref="BackupPassphraseException">The passphrase does not open this backup.</exception>
    /// <exception cref="BackupCorruptException">The header's key parameters are invalid or too costly.</exception>
    public static byte[] UnwrapKey(BackupHeader header, string passphrase)
    {
        var kdf = header.Kdf;
        if (kdf.MemoryKiB < 8 || kdf.MemoryKiB > MaxKdf.MemoryKiB || kdf.Iterations < 1 || kdf.Iterations > MaxKdf.Iterations ||
            kdf.Parallelism < 1 || kdf.Parallelism > MaxKdf.Parallelism)
        {
            throw new BackupCorruptException("The key parameters in the backup header are invalid.");
        }
        byte[] salt, nonce, wrapped;
        try
        {
            salt = Convert.FromBase64String(kdf.Salt);
            nonce = Convert.FromBase64String(header.WrappedKeyNonce);
            wrapped = Convert.FromBase64String(header.WrappedKey);
        }
        catch (FormatException ex)
        {
            throw new BackupCorruptException("The backup header is damaged.", ex);
        }
        if (salt.Length < 8 || nonce.Length != NonceSize || wrapped.Length != 32 + TagSize)
        {
            throw new BackupCorruptException("The backup header is damaged.");
        }
        var wrapKey = DeriveKey(passphrase, salt, kdf.MemoryKiB, kdf.Iterations, kdf.Parallelism);
        var dataKey = new byte[32];
        try
        {
            using var aes = new AesGcm(wrapKey, TagSize);
            aes.Decrypt(nonce, wrapped.AsSpan(0, 32), wrapped.AsSpan(32), dataKey, WrapAssociatedData);
            return dataKey;
        }
        catch (AuthenticationTagMismatchException)
        {
            throw new BackupPassphraseException("The passphrase does not open this backup.");
        }
        finally
        {
            CryptographicOperations.ZeroMemory(wrapKey);
        }
    }

    /// <summary>Opens the decrypted payload of a backup.</summary>
    /// <param name="input">The backup file, positioned right after the header.</param>
    /// <param name="headerBytes">The raw header bytes from <see cref="ReadHeader"/>.</param>
    /// <param name="header">The parsed header.</param>
    /// <param name="dataKey">The data key (<see cref="UnwrapKey"/>).</param>
    /// <returns>A read-only stream that throws <see cref="BackupCorruptException"/> on any damage.</returns>
    public static Stream OpenPayload(Stream input, byte[] headerBytes, BackupHeader header, byte[] dataKey)
        => new DecryptingStream(input, dataKey, SHA256.HashData(headerBytes), header.ChunkSize);

    /// <summary>Derives a 32-byte key with Argon2id.</summary>
    /// <param name="passphrase">The passphrase.</param>
    /// <param name="salt">The salt.</param>
    /// <param name="memoryKiB">Memory in KiB.</param>
    /// <param name="iterations">Passes.</param>
    /// <param name="parallelism">Lanes.</param>
    private static byte[] DeriveKey(string passphrase, byte[] salt, int memoryKiB, int iterations, int parallelism)
    {
        var bytes = Encoding.UTF8.GetBytes(passphrase);
        try
        {
            using var argon = new Argon2id(bytes)
            {
                Salt = salt,
                MemorySize = memoryKiB,
                Iterations = iterations,
                DegreeOfParallelism = parallelism
            };
            return argon.GetBytes(32);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(bytes);
        }
    }

    /// <summary>Reads exactly the buffer's length; false when the stream ends first.</summary>
    /// <param name="input">The stream.</param>
    /// <param name="buffer">The buffer to fill.</param>
    private static bool TryReadExactly(Stream input, Span<byte> buffer)
    {
        try
        {
            input.ReadExactly(buffer);
            return true;
        }
        catch (EndOfStreamException)
        {
            return false;
        }
    }

    /// <summary>Builds the nonce of a block: the block number and the last-block flag.</summary>
    /// <param name="nonce">The 12-byte target.</param>
    /// <param name="index">The block number.</param>
    /// <param name="last">Whether it is the last block.</param>
    private static void BuildNonce(Span<byte> nonce, long index, bool last)
    {
        nonce.Clear();
        BinaryPrimitives.WriteInt64BigEndian(nonce, index);
        nonce[NonceSize - 1] = last ? (byte)1 : (byte)0;
    }

    /// <summary>A write-only stream that encrypts everything written to it in blocks.</summary>
    private sealed class EncryptingStream : Stream
    {
        private readonly Stream _output;
        private readonly AesGcm _aes;
        private readonly byte[] _associatedData;
        private readonly byte[] _buffer;
        private int _filled;
        private long _index;
        private bool _finished;

        /// <summary>Creates the stream.</summary>
        /// <param name="output">Where the encrypted blocks go.</param>
        /// <param name="key">The data key.</param>
        /// <param name="associatedData">The header hash bound to every block.</param>
        /// <param name="chunkSize">The plain-text size of a block.</param>
        public EncryptingStream(Stream output, byte[] key, byte[] associatedData, int chunkSize)
        {
            _output = output;
            _aes = new AesGcm(key, TagSize);
            _associatedData = associatedData;
            _buffer = new byte[chunkSize];
        }

        /// <inheritdoc />
        public override bool CanRead => false;
        /// <inheritdoc />
        public override bool CanSeek => false;
        /// <inheritdoc />
        public override bool CanWrite => true;
        /// <inheritdoc />
        public override long Length => throw new NotSupportedException();
        /// <inheritdoc />
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }

        /// <inheritdoc />
        public override void Write(byte[] buffer, int offset, int count) => Write(buffer.AsSpan(offset, count));

        /// <summary>Buffers the bytes and writes every full block except the newest (it may turn out to be the last).</summary>
        /// <param name="buffer">The plain bytes.</param>
        public override void Write(ReadOnlySpan<byte> buffer)
        {
            while (!buffer.IsEmpty)
            {
                if (_filled == _buffer.Length)
                {
                    WriteBlock(last: false);
                }
                var take = Math.Min(buffer.Length, _buffer.Length - _filled);
                buffer[..take].CopyTo(_buffer.AsSpan(_filled));
                _filled += take;
                buffer = buffer[take..];
            }
        }

        /// <inheritdoc />
        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
        {
            Write(buffer.AsSpan(offset, count));
            return Task.CompletedTask;
        }

        /// <inheritdoc />
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            Write(buffer.Span);
            return ValueTask.CompletedTask;
        }

        /// <summary>Writes the buffered bytes as the last block.</summary>
        /// <param name="cancellationToken">Cancels the flush of the output.</param>
        public async Task FinishAsync(CancellationToken cancellationToken)
        {
            if (_finished)
            {
                return;
            }
            WriteBlock(last: true);
            _finished = true;
            await _output.FlushAsync(cancellationToken);
        }

        /// <summary>Encrypts the buffer as one block and writes it.</summary>
        /// <param name="last">Whether it is the last block.</param>
        private void WriteBlock(bool last)
        {
            Span<byte> nonce = stackalloc byte[NonceSize];
            BuildNonce(nonce, _index, last);
            var block = new byte[4 + _filled + TagSize];
            BinaryPrimitives.WriteUInt32BigEndian(block, (uint)_filled | (last ? LastChunkFlag : 0));
            _aes.Encrypt(nonce, _buffer.AsSpan(0, _filled), block.AsSpan(4, _filled), block.AsSpan(4 + _filled, TagSize), _associatedData);
            _output.Write(block);
            _index++;
            _filled = 0;
        }

        /// <inheritdoc />
        public override void Flush()
        {
        }

        /// <inheritdoc />
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        /// <inheritdoc />
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        /// <inheritdoc />
        public override void SetLength(long value) => throw new NotSupportedException();

        /// <summary>Releases the cipher; an unfinished stream stays unfinished, so a reader sees a cut-off file.</summary>
        /// <param name="disposing">Whether managed resources are released.</param>
        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _aes.Dispose();
                CryptographicOperations.ZeroMemory(_buffer);
            }
            base.Dispose(disposing);
        }
    }

    /// <summary>A read-only stream that decrypts and checks the blocks of a backup.</summary>
    private sealed class DecryptingStream : Stream
    {
        private readonly Stream _input;
        private readonly AesGcm _aes;
        private readonly byte[] _associatedData;
        private readonly int _chunkSize;
        private byte[] _plain = [];
        private int _position;
        private long _index;
        private bool _sawLast;

        /// <summary>Creates the stream.</summary>
        /// <param name="input">The encrypted blocks.</param>
        /// <param name="key">The data key.</param>
        /// <param name="associatedData">The header hash bound to every block.</param>
        /// <param name="chunkSize">The largest plain-text size of a block.</param>
        public DecryptingStream(Stream input, byte[] key, byte[] associatedData, int chunkSize)
        {
            _input = input;
            _aes = new AesGcm(key, TagSize);
            _associatedData = associatedData;
            _chunkSize = chunkSize;
        }

        /// <inheritdoc />
        public override bool CanRead => true;
        /// <inheritdoc />
        public override bool CanSeek => false;
        /// <inheritdoc />
        public override bool CanWrite => false;
        /// <inheritdoc />
        public override long Length => throw new NotSupportedException();
        /// <inheritdoc />
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }

        /// <inheritdoc />
        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

        /// <summary>Returns decrypted bytes, reading and checking the next block when needed.</summary>
        /// <param name="buffer">The target.</param>
        public override int Read(Span<byte> buffer)
        {
            while (_position == _plain.Length)
            {
                if (_sawLast)
                {
                    return 0;
                }
                ReadBlock();
            }
            var take = Math.Min(buffer.Length, _plain.Length - _position);
            _plain.AsSpan(_position, take).CopyTo(buffer);
            _position += take;
            return take;
        }

        /// <inheritdoc />
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
            => Task.FromResult(Read(buffer.AsSpan(offset, count)));

        /// <inheritdoc />
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
            => ValueTask.FromResult(Read(buffer.Span));

        /// <summary>Reads, decrypts and checks the next block; after the last one, checks that nothing follows.</summary>
        private void ReadBlock()
        {
            Span<byte> lengthBytes = stackalloc byte[4];
            if (!TryReadExactly(_input, lengthBytes))
            {
                throw new BackupCorruptException("The backup file is cut off.");
            }
            var raw = BinaryPrimitives.ReadUInt32BigEndian(lengthBytes);
            var last = (raw & LastChunkFlag) != 0;
            var length = (int)(raw & ~LastChunkFlag);
            if (length > _chunkSize)
            {
                throw new BackupCorruptException("The backup file is damaged.");
            }
            var cipher = new byte[length + TagSize];
            if (!TryReadExactly(_input, cipher))
            {
                throw new BackupCorruptException("The backup file is cut off.");
            }
            Span<byte> nonce = stackalloc byte[NonceSize];
            BuildNonce(nonce, _index, last);
            var plain = new byte[length];
            try
            {
                _aes.Decrypt(nonce, cipher.AsSpan(0, length), cipher.AsSpan(length), plain, _associatedData);
            }
            catch (AuthenticationTagMismatchException ex)
            {
                throw new BackupCorruptException("The backup file is damaged or was changed.", ex);
            }
            _index++;
            _plain = plain;
            _position = 0;
            if (last)
            {
                _sawLast = true;
                if (_input.ReadByte() != -1)
                {
                    throw new BackupCorruptException("The backup file has unexpected data at its end.");
                }
            }
        }

        /// <inheritdoc />
        public override void Flush()
        {
        }

        /// <inheritdoc />
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        /// <inheritdoc />
        public override void SetLength(long value) => throw new NotSupportedException();
        /// <inheritdoc />
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        /// <summary>Releases the cipher.</summary>
        /// <param name="disposing">Whether managed resources are released.</param>
        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _aes.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
