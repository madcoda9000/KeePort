namespace KeePort.Api.Services.Backup;

/// <summary>How an item of the backup relates to the current state.</summary>
public static class RestoreStatus
{
    /// <summary>Only in the backup: it would be added.</summary>
    public const string New = "new";
    /// <summary>In both, but different: the current state would be overwritten.</summary>
    public const string Changed = "changed";
    /// <summary>In both and the same.</summary>
    public const string Unchanged = "unchanged";
    /// <summary>Only in the current state: a complete restore removes it.</summary>
    public const string Removed = "removed";
    /// <summary>The signed-in administrator: always kept as it is.</summary>
    public const string Kept = "kept";
}

/// <summary>One account in the restore preview.</summary>
/// <param name="Key">The ID to select it with: the backup's ID, or the current one for removed and kept accounts.</param>
/// <param name="Username">The username.</param>
/// <param name="Status">See <see cref="RestoreStatus"/>.</param>
/// <param name="Role">The role after the restore (in the backup), or the current one for removed and kept accounts.</param>
/// <param name="Email">The e-mail address in the backup (current for removed and kept).</param>
/// <param name="Mfa">Whether two-factor sign-in is on in the backup.</param>
/// <param name="Passkeys">Number of passkeys in the backup.</param>
/// <param name="AppPasswords">Number of active app passwords in the backup.</param>
/// <param name="Changes">What differs: role, disabled, email, password, mfa, passkeys, appPasswords, permissions, language.</param>
public sealed record RestoreUserDto(string Key, string Username, string Status, string Role, string? Email, bool Mfa, int Passkeys, int AppPasswords, IReadOnlyList<string> Changes);

/// <summary>One vault in the restore preview.</summary>
/// <param name="Key">The ID to select it with: the backup's ID, or the current one for removed vaults.</param>
/// <param name="Name">The name in the backup (current for removed).</param>
/// <param name="Status">See <see cref="RestoreStatus"/>.</param>
/// <param name="CurrentRevision">The current revision, if the vault exists now.</param>
/// <param name="BackupRevision">The revision in the backup.</param>
/// <param name="CurrentUpdatedAt">When it was last changed now.</param>
/// <param name="BackupUpdatedAt">When it was last changed in the backup.</param>
/// <param name="CurrentSize">The current size.</param>
/// <param name="BackupSize">The size in the backup.</param>
/// <param name="NewerNow">The current content is newer than the backup's: restoring loses those changes.</param>
/// <param name="Deleted">In the recycle bin in the backup.</param>
/// <param name="Versions">Earlier versions in the backup.</param>
/// <param name="Changes">What differs: content, name, deleted, permissions.</param>
public sealed record RestoreVaultDto(
    string Key,
    string Name,
    string Status,
    long? CurrentRevision,
    long? BackupRevision,
    DateTimeOffset? CurrentUpdatedAt,
    DateTimeOffset? BackupUpdatedAt,
    long? CurrentSize,
    long? BackupSize,
    bool NewerNow,
    bool Deleted,
    int Versions,
    IReadOnlyList<string> Changes);

/// <summary>One setting in the restore preview. Secrets show no values.</summary>
/// <param name="Key">The setting, e.g. "email_settings.host" or "rate_limits.auth_per_minute".</param>
/// <param name="Status">See <see cref="RestoreStatus"/>.</param>
/// <param name="Current">The current value.</param>
/// <param name="Backup">The value in the backup.</param>
/// <param name="Secret">Whether it is a secret (values hidden).</param>
public sealed record RestoreSettingDto(string Key, string Status, string? Current, string? Backup, bool Secret);

/// <summary>One log in the restore preview.</summary>
/// <param name="Log">"audit", "webdav" or "email".</param>
/// <param name="CurrentCount">Entries now.</param>
/// <param name="BackupCount">Entries in the backup.</param>
/// <param name="BackupFrom">The oldest entry in the backup.</param>
/// <param name="BackupTo">The newest entry in the backup.</param>
/// <param name="CurrentFrom">The oldest entry now.</param>
/// <param name="CurrentTo">The newest entry now.</param>
public sealed record RestoreLogDto(string Log, int CurrentCount, int BackupCount, DateTimeOffset? BackupFrom, DateTimeOffset? BackupTo, DateTimeOffset? CurrentFrom, DateTimeOffset? CurrentTo);

/// <summary>Secret links in the restore preview.</summary>
/// <param name="New">Only in the backup.</param>
/// <param name="Unchanged">In both.</param>
/// <param name="Removed">Only now; a complete restore removes them.</param>
public sealed record RestoreSharesDto(int New, int Unchanged, int Removed);

/// <summary>
/// The "what if" of a restore: for every account, vault, setting, the secret links and the logs, whether restoring the
/// backup adds, overwrites, removes or keeps it. Nothing has been changed when it is shown.
/// </summary>
/// <param name="Token">Identifies the prepared backup for the actual restore.</param>
/// <param name="FileName">The backup file.</param>
/// <param name="CreatedAt">When the backup was made.</param>
/// <param name="KeePortVersion">The KeePort version that made it.</param>
/// <param name="Trigger">What started it.</param>
/// <param name="Counts">How much data the backup holds.</param>
/// <param name="KeptUser">The signed-in administrator, who is never overwritten.</param>
/// <param name="Users">Accounts.</param>
/// <param name="Vaults">Vaults.</param>
/// <param name="Settings">Settings that differ, are new or are removed.</param>
/// <param name="UnchangedSettings">How many settings are the same.</param>
/// <param name="Shares">Secret links.</param>
/// <param name="Logs">Logs.</param>
public sealed record RestorePreviewDto(
    string Token,
    string FileName,
    DateTimeOffset CreatedAt,
    string KeePortVersion,
    string Trigger,
    BackupCounts Counts,
    string KeptUser,
    IReadOnlyList<RestoreUserDto> Users,
    IReadOnlyList<RestoreVaultDto> Vaults,
    IReadOnlyList<RestoreSettingDto> Settings,
    int UnchangedSettings,
    RestoreSharesDto Shares,
    IReadOnlyList<RestoreLogDto> Logs);

/// <summary>
/// Matches the backup's accounts and vaults to the current ones and describes the differences. Accounts match by
/// username, vaults by ID and then by name; the signed-in administrator always stays.
/// </summary>
/// <param name="Current">The current state.</param>
/// <param name="Backup">The state in the backup.</param>
/// <param name="KeptUserId">The signed-in administrator's ID.</param>
public sealed class RestorePlanner(RestoreSnapshot Current, RestoreSnapshot Backup, string KeptUserId)
{
    /// <summary>The current account with the same username as a backup account, or null for a new one.</summary>
    /// <param name="backupUser">The backup account.</param>
    public RestoreUser? MatchUser(RestoreUser backupUser)
        => Current.Users.Values.FirstOrDefault(/* Same username, ignoring case. */ u => string.Equals(u.Username, backupUser.Username, StringComparison.OrdinalIgnoreCase));

    /// <summary>Whether a backup account is the signed-in administrator's (same username), which is never imported.</summary>
    /// <param name="backupUser">The backup account.</param>
    public bool IsKept(RestoreUser backupUser) => MatchUser(backupUser)?.Id == KeptUserId;

    /// <summary>The current vault for a backup vault: same ID, else same name; null for a new one.</summary>
    /// <param name="backupVault">The backup vault.</param>
    public RestoreVault? MatchVault(RestoreVault backupVault)
    {
        if (Current.Vaults.TryGetValue(backupVault.Id, out var byId))
        {
            return byId;
        }
        return Current.Vaults.Values.FirstOrDefault(/* Same name, ignoring case, not matched by ID to another backup vault. */ v =>
            string.Equals(v.Name, backupVault.Name, StringComparison.OrdinalIgnoreCase) && !Backup.Vaults.ContainsKey(v.Id));
    }

    /// <summary>Builds the preview.</summary>
    /// <param name="token">The prepared backup's token.</param>
    /// <param name="fileName">The backup file name.</param>
    /// <param name="manifest">The backup's manifest.</param>
    public RestorePreviewDto Preview(string token, string fileName, BackupManifest manifest)
    {
        var kept = Current.Users[KeptUserId];
        return new RestorePreviewDto(token, fileName, manifest.CreatedAt, manifest.KeePortVersion, manifest.Trigger, manifest.Counts,
            kept.Username, Users(), Vaults(), Settings(out var unchanged), unchanged, Shares(), Logs());
    }

    /// <summary>Compares the accounts.</summary>
    private List<RestoreUserDto> Users()
    {
        var result = new List<RestoreUserDto>();
        var matched = new HashSet<string>(StringComparer.Ordinal);
        foreach (var user in Backup.Users.Values.OrderBy(/* By name. */ u => u.Username, StringComparer.OrdinalIgnoreCase))
        {
            var current = MatchUser(user);
            if (current is not null)
            {
                matched.Add(current.Id);
            }
            if (current?.Id == KeptUserId)
            {
                continue;
            }
            var changes = current is null ? [] : UserChanges(current, user);
            var status = current is null ? RestoreStatus.New : changes.Count > 0 ? RestoreStatus.Changed : RestoreStatus.Unchanged;
            result.Add(new RestoreUserDto(user.Id, user.Username, status, user.Role, user.Email, user.MfaTotpSecret is not null || user.MfaEmail,
                user.Passkeys.Count, user.AppPasswords.Count, changes));
        }
        var kept = Current.Users[KeptUserId];
        result.Insert(0, new RestoreUserDto(kept.Id, kept.Username, RestoreStatus.Kept, kept.Role, kept.Email, kept.MfaTotpSecret is not null || kept.MfaEmail,
            kept.Passkeys.Count, kept.AppPasswords.Count, []));
        foreach (var user in Current.Users.Values.Where(/* Not in the backup. */ u => !matched.Contains(u.Id) && u.Id != KeptUserId)
            .OrderBy(/* By name. */ u => u.Username, StringComparer.OrdinalIgnoreCase))
        {
            result.Add(new RestoreUserDto(user.Id, user.Username, RestoreStatus.Removed, user.Role, user.Email, user.MfaTotpSecret is not null || user.MfaEmail,
                user.Passkeys.Count, user.AppPasswords.Count, []));
        }
        return result;
    }

    /// <summary>Lists what differs between the current account and the backup's.</summary>
    /// <param name="current">The current account.</param>
    /// <param name="backup">The backup account.</param>
    private List<string> UserChanges(RestoreUser current, RestoreUser backup)
    {
        var changes = new List<string>();
        if (current.Role != backup.Role) changes.Add("role");
        if (current.Disabled != backup.Disabled) changes.Add("disabled");
        if (!string.Equals(current.Email, backup.Email, StringComparison.OrdinalIgnoreCase)) changes.Add("email");
        if (current.PasswordHash != backup.PasswordHash) changes.Add("password");
        if (current.MfaTotpSecret != backup.MfaTotpSecret || current.MfaEmail != backup.MfaEmail) changes.Add("mfa");
        if (!current.Passkeys.SetEquals(backup.Passkeys)) changes.Add("passkeys");
        if (!current.AppPasswords.SetEquals(backup.AppPasswords)) changes.Add("appPasswords");
        if (!string.Equals(current.Language, backup.Language, StringComparison.Ordinal)) changes.Add("language");
        if (!SamePermissions(PermissionsOf(Current, current.Username), PermissionsOf(Backup, backup.Username))) changes.Add("permissions");
        return changes;
    }

    /// <summary>The vault permissions of a username, as vault name → permission.</summary>
    /// <param name="snapshot">The state to read.</param>
    /// <param name="username">The username.</param>
    private static Dictionary<string, string> PermissionsOf(RestoreSnapshot snapshot, string username)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var vault in snapshot.Vaults.Values)
        {
            if (vault.Permissions.TryGetValue(username, out var permission))
            {
                result[vault.Name] = permission;
            }
        }
        return result;
    }

    /// <summary>Whether two permission maps are equal.</summary>
    /// <param name="a">One map.</param>
    /// <param name="b">The other map.</param>
    private static bool SamePermissions(IReadOnlyDictionary<string, string> a, IReadOnlyDictionary<string, string> b)
        => a.Count == b.Count && a.All(/* Same entry on both sides. */ pair => b.TryGetValue(pair.Key, out var other) && other == pair.Value);

    /// <summary>Compares the vaults.</summary>
    private List<RestoreVaultDto> Vaults()
    {
        var result = new List<RestoreVaultDto>();
        var matched = new HashSet<string>(StringComparer.Ordinal);
        foreach (var vault in Backup.Vaults.Values.OrderBy(/* By name. */ v => v.Name, StringComparer.OrdinalIgnoreCase))
        {
            var current = MatchVault(vault);
            if (current is not null)
            {
                matched.Add(current.Id);
            }
            var changes = new List<string>();
            if (current is not null)
            {
                if (current.Sha256 != vault.Sha256) changes.Add("content");
                if (!string.Equals(current.Name, vault.Name, StringComparison.Ordinal)) changes.Add("name");
                if (current.Deleted != vault.Deleted) changes.Add("deleted");
                if (!SamePermissions(current.Permissions, vault.Permissions)) changes.Add("permissions");
            }
            var status = current is null ? RestoreStatus.New : changes.Count > 0 ? RestoreStatus.Changed : RestoreStatus.Unchanged;
            var newerNow = current is not null && current.Sha256 != vault.Sha256 && current.UpdatedAt > vault.UpdatedAt;
            result.Add(new RestoreVaultDto(vault.Id, vault.Name, status, current?.Revision, vault.Revision, current?.UpdatedAt, vault.UpdatedAt,
                current?.Size, vault.Size, newerNow, vault.Deleted, vault.Versions, changes));
        }
        foreach (var vault in Current.Vaults.Values.Where(/* Not in the backup. */ v => !matched.Contains(v.Id))
            .OrderBy(/* By name. */ v => v.Name, StringComparer.OrdinalIgnoreCase))
        {
            result.Add(new RestoreVaultDto(vault.Id, vault.Name, RestoreStatus.Removed, vault.Revision, null, vault.UpdatedAt, null,
                vault.Size, null, false, vault.Deleted, vault.Versions, []));
        }
        return result;
    }

    /// <summary>Compares the settings and returns those that differ.</summary>
    /// <param name="unchanged">How many are the same.</param>
    private List<RestoreSettingDto> Settings(out int unchanged)
    {
        var result = new List<RestoreSettingDto>();
        unchanged = 0;
        foreach (var key in Backup.Settings.Keys.Union(Current.Settings.Keys).Order(StringComparer.Ordinal))
        {
            var inBackup = Backup.Settings.TryGetValue(key, out var backupValue);
            var inCurrent = Current.Settings.TryGetValue(key, out var currentValue);
            if (inBackup && inCurrent && currentValue == backupValue)
            {
                unchanged++;
                continue;
            }
            var secret = RestoreSnapshot.IsSecretSetting(key);
            var status = !inCurrent ? RestoreStatus.New : !inBackup ? RestoreStatus.Removed : RestoreStatus.Changed;
            result.Add(new RestoreSettingDto(key, status, secret ? null : currentValue, secret ? null : backupValue, secret));
        }
        return result;
    }

    /// <summary>Compares the secret links.</summary>
    private RestoreSharesDto Shares()
        => new(Backup.ShareIds.Count(/* Only in the backup. */ id => !Current.ShareIds.Contains(id)),
            Backup.ShareIds.Count(/* In both. */ id => Current.ShareIds.Contains(id)),
            Current.ShareIds.Count(/* Only now. */ id => !Backup.ShareIds.Contains(id)));

    /// <summary>Compares the logs.</summary>
    private List<RestoreLogDto> Logs()
        => RestoreSnapshot.LogTables.Keys.Select(/* One log. */ log =>
        {
            var current = Current.Logs.GetValueOrDefault(log) ?? new RestoreLogStats(0, null, null);
            var backup = Backup.Logs.GetValueOrDefault(log) ?? new RestoreLogStats(0, null, null);
            return new RestoreLogDto(log, current.Count, backup.Count, backup.From, backup.To, current.From, current.To);
        }).ToList();
}
