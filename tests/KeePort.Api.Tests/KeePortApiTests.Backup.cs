using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using KeePort.Api.Services.Backup;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;

namespace KeePort.Api.Tests;

/// <summary>Backups and restores through the admin API, with KeePort restarted the way Docker would.</summary>
public partial class KeePortApiTests
{
    private const string BackupPassphrase = "A long backup passphrase for tests";

    /// <summary>Starts a KeePort with backups set up on the given data folder and a shared backup folder.</summary>
    /// <param name="dataDir">The data folder.</param>
    /// <param name="passphrase">The backup passphrase; null for none.</param>
    private WebApplicationFactory<Program> StartWithBackups(string dataDir, string? passphrase = BackupPassphrase)
    {
        Directory.CreateDirectory(dataDir);
        Environment.SetEnvironmentVariable("KeePort__DataDir", dataDir);
        Environment.SetEnvironmentVariable("KeePort__BackupDir", BackupDir);
        Environment.SetEnvironmentVariable("KeePort__BackupPassphrase", passphrase);
        Environment.SetEnvironmentVariable("KeePort__BackupKdfMemoryKiB", "1024");
        var factory = new WebApplicationFactory<Program>();
        // Starts the host now, while the variables point at this folder.
        factory.CreateClient().Dispose();
        Environment.SetEnvironmentVariable("KeePort__DataDir", _dataDir);
        Environment.SetEnvironmentVariable("KeePort__BackupDir", null);
        Environment.SetEnvironmentVariable("KeePort__BackupPassphrase", null);
        Environment.SetEnvironmentVariable("KeePort__BackupKdfMemoryKiB", null);
        return factory;
    }

    /// <summary>The backup folder shared by the instances of a test.</summary>
    private string BackupDir => _dataDir + "-backups";

    /// <summary>Creates the first administrator of the KeePort in a data folder.</summary>
    /// <param name="client">A client of that KeePort.</param>
    /// <param name="dataDir">Its data folder, to read the setup token.</param>
    /// <param name="username">The administrator's name.</param>
    private static async Task<string> SetupAdminInAsync(HttpClient client, string dataDir, string username)
    {
        await client.GetAsync("/api/health");
        string token;
        using (var connection = new SqliteConnection($"Data Source={Path.Combine(dataDir, "keeport.db")};Pooling=False"))
        {
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = "SELECT value FROM app_state WHERE key = 'setup_token';";
            token = (string)command.ExecuteScalar()!;
        }
        var response = await client.PostAsJsonAsync($"{AdminAuthPath}/setup", new { setupToken = token, username, password = AdminPassword, email = $"{username}@example.test" });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("csrfToken").GetString()!;
    }

    /// <summary>Starts a backup by hand and waits until it is finished.</summary>
    /// <param name="client">The administrator's client.</param>
    /// <param name="csrf">Its CSRF token.</param>
    private static async Task<JsonElement> RunBackupAsync(HttpClient client, string csrf)
    {
        var before = (await GetJsonAsync(client, "/api/admin/backups")).GetProperty("runs").GetArrayLength();
        using var start = await SendAsync(client, HttpMethod.Post, "/api/admin/backups/run", csrf: csrf);
        Assert.Equal(HttpStatusCode.Accepted, start.StatusCode);
        for (var i = 0; i < 300; i++)
        {
            var overview = await GetJsonAsync(client, "/api/admin/backups");
            var runs = overview.GetProperty("runs");
            if (runs.GetArrayLength() > before && runs[0].GetProperty("success").ValueKind != JsonValueKind.Null && !overview.GetProperty("status").GetProperty("running").GetBoolean())
            {
                return runs[0];
            }
            await Task.Delay(100);
        }
        throw new TimeoutException("The backup did not finish.");
    }

    /// <summary>Reads the actions of the audit log of a data folder, oldest first.</summary>
    /// <param name="dataDir">The data folder.</param>
    private static List<string> AuditActionsIn(string dataDir)
    {
        using var connection = new SqliteConnection($"Data Source={Path.Combine(dataDir, "keeport.db")};Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT action FROM audit_log ORDER BY occurred_at, id;";
        using var reader = command.ExecuteReader();
        var actions = new List<string>();
        while (reader.Read())
        {
            actions.Add(reader.GetString(0));
        }
        return actions;
    }

    /// <summary>Starts a prepared restore and simulates the restart: the old instance stops, a new one starts on the same folder.</summary>
    /// <param name="factory">The running instance; disposed here.</param>
    /// <param name="client">The administrator's client of it.</param>
    /// <param name="csrf">Its CSRF token.</param>
    /// <param name="token">The prepared restore.</param>
    /// <param name="body">The start request.</param>
    /// <param name="dataDir">The data folder.</param>
    private async Task<WebApplicationFactory<Program>> StartRestoreAndRestartAsync(WebApplicationFactory<Program> factory, HttpClient client, string csrf, string token, object body, string dataDir)
    {
        using var start = await SendAsync(client, HttpMethod.Post, $"/api/admin/restore/{token}/start", json: body, csrf: csrf);
        Assert.Equal(HttpStatusCode.Accepted, start.StatusCode);
        Assert.Equal(RestoreApplier.RestartExitCode, Environment.ExitCode);
        Environment.ExitCode = 0;
        using (var during = await client.GetAsync("/api/admin/backups"))
        {
            Assert.Equal(HttpStatusCode.ServiceUnavailable, during.StatusCode);
        }
        await Task.Delay(1500);
        client.Dispose();
        factory.Dispose();
        SqliteConnection.ClearAllPools();
        Assert.True(File.Exists(Path.Combine(dataDir, RestoreApplier.WorkFolder, RestoreApplier.PendingMarker)));
        return StartWithBackups(dataDir);
    }

    /// <summary>
    /// A backup holds accounts, vaults, app passwords and logs; a fresh KeePort restores it completely with the
    /// administrator created during setup kept, and KeePass apps keep working with their app passwords.
    /// </summary>
    [Fact]
    public async Task Backup_Restores_Completely_Into_A_Fresh_Install()
    {
        var sourceDir = _dataDir + "-source";
        var freshDir = _dataDir + "-fresh";
        try
        {
            using var source = StartWithBackups(sourceDir);
            using var sourceAdmin = source.CreateClient();
            var csrf = await SetupAdminInAsync(sourceAdmin, sourceDir, "admin");
            var alice = await CreateUserAsync(sourceAdmin, csrf, "alice", "user");
            var vault = await UploadVaultAsync(sourceAdmin, csrf, "family.kdbx", "family v1");
            await SetPermissionsAsync(sourceAdmin, csrf, vault.Id, alice.Id, "read-write");
            var webDav = await CreateWebDavCredentialAsync(sourceAdmin, csrf, alice.Id);

            var run = await RunBackupAsync(sourceAdmin, csrf);
            Assert.True(run.GetProperty("success").GetBoolean(), run.ToString());
            var overview = await GetJsonAsync(sourceAdmin, "/api/admin/backups");
            var backup = Assert.Single(overview.GetProperty("backups").EnumerateArray());
            var name = backup.GetProperty("name").GetString()!;
            Assert.True(backup.GetProperty("matchesPassphrase").GetBoolean());
            Assert.True(backup.GetProperty("checkOk").GetBoolean());
            Assert.Equal("ok", overview.GetProperty("status").GetProperty("passphrase").GetString());
            Assert.Contains("BackupCreated", AuditActionsIn(sourceDir));
            // Only encrypted files in the backup folder; the unencrypted copy lived in /data and is gone.
            Assert.All(Directory.EnumerateFileSystemEntries(BackupDir), /* Entry. */ path => Assert.EndsWith(".kpbak", path, StringComparison.Ordinal));
            Assert.Empty(Directory.Exists(Path.Combine(sourceDir, ".backup-staging")) ? Directory.EnumerateFileSystemEntries(Path.Combine(sourceDir, ".backup-staging")) : []);

            // The dashboard knows about it, too.
            var dashboard = await GetJsonAsync(sourceAdmin, "/api/admin/dashboard");
            Assert.True(dashboard.GetProperty("backup").GetProperty("lastSuccess").GetProperty("success").GetBoolean());

            // A fresh install with its own administrator sees what the backup would add.
            var fresh = StartWithBackups(freshDir);
            var freshAdmin = fresh.CreateClient();
            var freshCsrf = await SetupAdminInAsync(freshAdmin, freshDir, "newadmin");
            using (var wrong = await SendAsync(freshAdmin, HttpMethod.Post, "/api/admin/restore/prepare", json: new { name, passphrase = "not the passphrase at all" }, csrf: freshCsrf))
            {
                Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
                Assert.Equal("wrong_passphrase", (await wrong.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
            }
            using var prepare = await SendAsync(freshAdmin, HttpMethod.Post, "/api/admin/restore/prepare", json: new { name }, csrf: freshCsrf);
            Assert.Equal(HttpStatusCode.OK, prepare.StatusCode);
            var preview = await prepare.Content.ReadFromJsonAsync<JsonElement>();
            var users = preview.GetProperty("users").EnumerateArray().ToDictionary(/* By name. */ u => u.GetProperty("username").GetString()!, /* Status. */ u => u.GetProperty("status").GetString());
            Assert.Equal("kept", users["newadmin"]);
            Assert.Equal("new", users["alice"]);
            Assert.Equal("new", users["admin"]);
            Assert.Equal("new", Assert.Single(preview.GetProperty("vaults").EnumerateArray()).GetProperty("status").GetString());
            Assert.Equal("newadmin", preview.GetProperty("keptUser").GetString());
            var token = preview.GetProperty("token").GetString()!;

            using (var noPassword = await SendAsync(freshAdmin, HttpMethod.Post, $"/api/admin/restore/{token}/start", json: new { mode = "full", password = "wrong" }, csrf: freshCsrf))
            {
                Assert.Equal(HttpStatusCode.BadRequest, noPassword.StatusCode);
            }
            using var restored = await StartRestoreAndRestartAsync(fresh, freshAdmin, freshCsrf, token, new { mode = "full", password = AdminPassword }, freshDir);
            using var after = restored.CreateClient();

            // Everything from the backup is there, and the administrator from the setup can still sign in.
            var adminCsrf = await LoginAsync(after, "alice", "User passphrase 123");
            Assert.NotNull(adminCsrf.csrf);
            using var adminLogin = await after.PostAsJsonAsync($"{AdminAuthPath}/login", new { username = "newadmin", password = AdminPassword });
            adminLogin.EnsureSuccessStatusCode();
            using var oldAdminLogin = await restored.CreateClient().PostAsJsonAsync($"{AdminAuthPath}/login", new { username = "admin", password = AdminPassword });
            oldAdminLogin.EnsureSuccessStatusCode();
            using var webDavRead = await SendAsync(after, HttpMethod.Get, "/webdav/family.kdbx", basic: webDav.BasicAuth);
            Assert.Equal(HttpStatusCode.OK, webDavRead.StatusCode);
            Assert.Equal(KdbxBytes("family v1"), await webDavRead.Content.ReadAsByteArrayAsync());

            var actions = AuditActionsIn(freshDir);
            Assert.Contains("VaultUploaded", actions);
            Assert.Contains("RestoreCompleted", actions);
            Assert.True(Directory.EnumerateDirectories(freshDir, RestoreApplier.BeforePrefix + "*").Any());
            // The backup made right before the restore is in the list, too.
            var afterOverview = await GetJsonAsync(after, "/api/admin/backups");
            Assert.Contains(afterOverview.GetProperty("runs").EnumerateArray(), /* The safety backup. */ r => r.GetProperty("trigger").GetString() == "beforeRestore");
            // The run that made the restored backup counts as successful, not as interrupted.
            Assert.Contains(afterOverview.GetProperty("runs").EnumerateArray(), /* The source's run. */ r =>
                r.GetProperty("trigger").GetString() == "manual" && r.GetProperty("success").GetBoolean() && r.GetProperty("fileName").GetString() == name);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            foreach (var dir in new[] { sourceDir, freshDir, BackupDir })
            {
                try { Directory.Delete(dir, recursive: true); } catch { /* best effort test cleanup */ }
            }
        }
    }

    /// <summary>
    /// A partial restore brings back one deleted account and the earlier content of one vault; the current content
    /// stays available as a version, and nothing else changes.
    /// </summary>
    [Fact]
    public async Task Partial_Restore_Brings_Back_Selected_Items_Only()
    {
        var dataDir = _dataDir + "-partial";
        try
        {
            var factory = StartWithBackups(dataDir);
            var admin = factory.CreateClient();
            var csrf = await SetupAdminInAsync(admin, dataDir, "admin");
            var bob = await CreateUserAsync(admin, csrf, "bob", "user");
            var carol = await CreateUserAsync(admin, csrf, "carol", "user");
            var vault = await UploadVaultAsync(admin, csrf, "team.kdbx", "team v1");
            await SetPermissionsAsync(admin, csrf, vault.Id, bob.Id, "read");
            using (var grant = await SendAsync(admin, HttpMethod.Put, $"/api/admin/files/{vault.Id}/permissions",
                json: new { permissions = new[] { new { userId = bob.Id, permission = "read" }, new { userId = carol.Id, permission = "read-write" } } }, csrf: csrf))
            {
                grant.EnsureSuccessStatusCode();
            }
            Assert.True((await RunBackupAsync(admin, csrf)).GetProperty("success").GetBoolean());
            var name = (await GetJsonAsync(admin, "/api/admin/backups")).GetProperty("backups")[0].GetProperty("name").GetString()!;

            // After the backup: bob is deleted and carol saves a new version of the vault.
            using (var delete = await SendAsync(admin, HttpMethod.Delete, $"/api/admin/users/{bob.Id}", csrf: csrf))
            {
                delete.EnsureSuccessStatusCode();
            }
            using (var carolClient = factory.CreateClient())
            {
                var (carolCsrf, _) = await LoginAsync(carolClient, "carol", "User passphrase 123");
                using var write = await SendAsync(carolClient, HttpMethod.Put, $"/api/vault/files/{vault.Id}/content", bytes: KdbxBytes("team v2"), csrf: carolCsrf, etag: vault.ETag);
                Assert.True(write.IsSuccessStatusCode, await write.Content.ReadAsStringAsync());
            }

            using var prepare = await SendAsync(admin, HttpMethod.Post, "/api/admin/restore/prepare", json: new { name }, csrf: csrf);
            Assert.Equal(HttpStatusCode.OK, prepare.StatusCode);
            var preview = await prepare.Content.ReadFromJsonAsync<JsonElement>();
            var bobPreview = preview.GetProperty("users").EnumerateArray().Single(/* bob. */ u => u.GetProperty("username").GetString() == "bob");
            Assert.Equal("new", bobPreview.GetProperty("status").GetString());
            var vaultPreview = Assert.Single(preview.GetProperty("vaults").EnumerateArray());
            Assert.Equal("changed", vaultPreview.GetProperty("status").GetString());
            Assert.True(vaultPreview.GetProperty("newerNow").GetBoolean());
            Assert.Contains("content", vaultPreview.GetProperty("changes").EnumerateArray().Select(/* Change. */ c => c.GetString()));

            var body = new
            {
                mode = "selection",
                password = AdminPassword,
                selection = new
                {
                    users = new[] { bobPreview.GetProperty("key").GetString() },
                    vaults = new[] { new { key = vaultPreview.GetProperty("key").GetString(), mode = "overwrite" } },
                    settings = false,
                    shares = false,
                    auditLog = "merge",
                    webDavLog = "keep",
                    emailLog = "keep"
                }
            };
            var token = preview.GetProperty("token").GetString()!;
            using var restarted = await StartRestoreAndRestartAsync(factory, admin, csrf, token, body, dataDir);
            using var after = restarted.CreateClient();
            var adminCsrf = await LoginAdminAsync(after);

            var users = await GetJsonAsync(after, "/api/admin/users");
            Assert.Contains(users.EnumerateArray(), /* bob is back. */ u => u.GetProperty("username").GetString() == "bob");
            Assert.Contains(users.EnumerateArray(), /* carol stayed. */ u => u.GetProperty("username").GetString() == "carol");
            using var content = await SendAsync(after, HttpMethod.Get, $"/api/admin/files/{vault.Id}/content");
            Assert.Equal(KdbxBytes("team v1"), await content.Content.ReadAsByteArrayAsync());
            var versions = await GetJsonAsync(after, $"/api/admin/files/{vault.Id}/versions");
            Assert.Equal(3, versions.GetProperty("current").GetProperty("revision").GetInt64());
            Assert.Contains(versions.GetProperty("versions").EnumerateArray(), /* v2 kept. */ v => v.GetProperty("revision").GetInt64() == 2);
            var permissions = await GetJsonAsync(after, $"/api/admin/files/{vault.Id}/permissions");
            Assert.Contains("bob", permissions.ToString());
            using var bobClient = restarted.CreateClient();
            await LoginAsync(bobClient, "bob", "User passphrase 123");
            Assert.Contains("RestoreCompleted", AuditActionsIn(dataDir));
            Assert.NotEmpty(adminCsrf);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            foreach (var dir in new[] { dataDir, BackupDir })
            {
                try { Directory.Delete(dir, recursive: true); } catch { /* best effort test cleanup */ }
            }
        }
    }

    /// <summary>Without a passphrase no backup runs; uploads must be KeePort backups; settings are checked.</summary>
    [Fact]
    public async Task Backups_Need_A_Passphrase_And_Valid_Input()
    {
        var dataDir = _dataDir + "-nopass";
        try
        {
            using var factory = StartWithBackups(dataDir, passphrase: "too short");
            using var admin = factory.CreateClient();
            var csrf = await SetupAdminInAsync(admin, dataDir, "admin");
            var overview = await GetJsonAsync(admin, "/api/admin/backups");
            Assert.Equal("tooShort", overview.GetProperty("status").GetProperty("passphrase").GetString());
            Assert.Equal("21:00", overview.GetProperty("status").GetProperty("time").GetString());
            Assert.Equal(90, overview.GetProperty("status").GetProperty("retentionDays").GetInt32());
            using (var run = await SendAsync(admin, HttpMethod.Post, "/api/admin/backups/run", csrf: csrf))
            {
                Assert.Equal(HttpStatusCode.BadRequest, run.StatusCode);
            }
            using (var upload = await SendAsync(admin, HttpMethod.Post, "/api/admin/backups/upload?name=evil.kpbak", bytes: "not a backup"u8.ToArray(), csrf: csrf))
            {
                Assert.Equal(HttpStatusCode.BadRequest, upload.StatusCode);
            }
            using (var invalid = await SendAsync(admin, HttpMethod.Put, "/api/admin/backups/settings", json: new { time = "25:00", retentionDays = 90 }, csrf: csrf))
            {
                Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
            }
            using (var saved = await SendAsync(admin, HttpMethod.Put, "/api/admin/backups/settings", json: new { time = "03:15", retentionDays = 30 }, csrf: csrf))
            {
                Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
            }
            Assert.Equal("03:15", (await GetJsonAsync(admin, "/api/admin/backups")).GetProperty("status").GetProperty("time").GetString());
            using (var unknown = await SendAsync(admin, HttpMethod.Post, "/api/admin/restore/prepare", json: new { name = "../keeport.db" }, csrf: csrf))
            {
                Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
            }

            // A backup of a newer KeePort is refused before the passphrase is even needed.
            Directory.CreateDirectory(BackupDir);
            await using (var future = File.Create(Path.Combine(BackupDir, "keeport-backup-future.kpbak")))
            {
                var key = await BackupFile.WriteAsync(future, BackupPassphrase, "0000000000000000", "99.0.0", DateTimeOffset.UtcNow,
                    /* An empty payload; the version is checked first. */ (_, _) => Task.CompletedTask, CancellationToken.None, kdf: (1024, 1, 1));
                Array.Clear(key);
            }
            using (var newer = await SendAsync(admin, HttpMethod.Post, "/api/admin/restore/prepare", json: new { name = "keeport-backup-future.kpbak" }, csrf: csrf))
            {
                Assert.Equal(HttpStatusCode.BadRequest, newer.StatusCode);
                var error = await newer.Content.ReadFromJsonAsync<JsonElement>();
                Assert.Equal("newer_version", error.GetProperty("error").GetString());
                Assert.StartsWith("The backup was made with KeePort 99.0.0; this server runs ", error.GetProperty("message").GetString(), StringComparison.Ordinal);
            }
            using var anonymous = factory.CreateClient();
            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/api/admin/backups")).StatusCode);
            Assert.Contains("BackupSettingsChanged", AuditActionsIn(dataDir));
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            foreach (var dir in new[] { dataDir, BackupDir })
            {
                try { Directory.Delete(dir, recursive: true); } catch { /* best effort test cleanup */ }
            }
        }
    }
}
