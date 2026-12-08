namespace KeePort.Api.Services.Backup;

/// <summary>Whether a usable backup passphrase is configured.</summary>
public enum BackupPassphraseState
{
    /// <summary>Set and long enough.</summary>
    Ok,
    /// <summary>Neither KEEPORT_BACKUP_PASSPHRASE nor KEEPORT_BACKUP_PASSPHRASE_FILE is set.</summary>
    Missing,
    /// <summary>Set, but shorter than <see cref="BackupOptions.MinPassphraseLength"/> characters.</summary>
    TooShort,
    /// <summary>KEEPORT_BACKUP_PASSPHRASE_FILE names a file that cannot be read.</summary>
    FileUnreadable
}

/// <summary>
/// The backup settings that come from the environment, not from the admin console: where backups are stored
/// (<c>/backups</c>, mounted from KEEPORT_BACKUP_PATH) and the passphrase (KEEPORT_BACKUP_PASSPHRASE, or a file named by
/// KEEPORT_BACKUP_PASSPHRASE_FILE such as a Docker secret). The passphrase is never logged or shown.
/// </summary>
public sealed class BackupOptions
{
    /// <summary>The shortest passphrase KeePort accepts.</summary>
    public const int MinPassphraseLength = 16;

    private readonly string? _passphrase;
    private readonly Lazy<string?> _keyId;

    /// <summary>Reads the settings once at startup.</summary>
    /// <param name="configuration">The application configuration (KeePort:BackupDir, KeePort:BackupPassphrase, KeePort:BackupPassphraseFile).</param>
    public BackupOptions(IConfiguration configuration)
    {
        Directory = configuration["KeePort:BackupDir"] is { Length: > 0 } dir ? dir : "/backups";
        var kdfMemory = int.TryParse(configuration["KeePort:BackupKdfMemoryKiB"], out var memory) && memory >= 8
            ? Math.Min(memory, BackupFile.MaxKdf.MemoryKiB)
            : BackupFile.DefaultKdf.MemoryKiB;
        Kdf = (kdfMemory, BackupFile.DefaultKdf.Iterations, BackupFile.DefaultKdf.Parallelism);

        var file = configuration["KeePort:BackupPassphraseFile"]?.Trim();
        var value = configuration["KeePort:BackupPassphrase"];
        if (!string.IsNullOrEmpty(file))
        {
            try
            {
                value = File.ReadAllText(file).TrimEnd('\r', '\n');
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                PassphraseState = BackupPassphraseState.FileUnreadable;
                value = null;
            }
        }
        if (PassphraseState != BackupPassphraseState.FileUnreadable)
        {
            PassphraseState = string.IsNullOrEmpty(value)
                ? BackupPassphraseState.Missing
                : value.Length < MinPassphraseLength ? BackupPassphraseState.TooShort : BackupPassphraseState.Ok;
        }
        _passphrase = PassphraseState == BackupPassphraseState.Ok ? value : null;
        _keyId = new Lazy<string?>(/* Derives the key ID on first use; it costs one Argon2id run. */ () =>
            _passphrase is null ? null : BackupFile.ComputeKeyId(_passphrase, Kdf));
    }

    /// <summary>The folder for backups inside the container, normally /backups.</summary>
    public string Directory { get; }

    /// <summary>The folder for uploaded backups; they are deleted 7 days after the upload, not by the retention.</summary>
    public string UploadDirectory => Path.Combine(Directory, "uploaded");

    /// <summary>Whether a passphrase is configured and usable.</summary>
    public BackupPassphraseState PassphraseState { get; }

    /// <summary>The Argon2id cost for new backups (lower only in tests, via KeePort:BackupKdfMemoryKiB).</summary>
    public (int MemoryKiB, int Iterations, int Parallelism) Kdf { get; }

    /// <summary>The passphrase, or null when it is not usable.</summary>
    public string? Passphrase => _passphrase;

    /// <summary>The short ID of the configured passphrase, or null without one.</summary>
    public string? KeyId => _keyId.Value;
}
