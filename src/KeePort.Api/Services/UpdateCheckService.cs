using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using KeePort.Api.Data;
using KeePort.Api.Security;

namespace KeePort.Api.Services;

/// <summary>The answer of the release list: new content with its ETag, or "not modified".</summary>
/// <param name="NotModified">Whether GitHub answered 304 because the list did not change since the given ETag.</param>
/// <param name="Body">The JSON body when the list changed.</param>
/// <param name="ETag">The ETag of the new content.</param>
public sealed record UpdateFeedResponse(bool NotModified, string? Body, string? ETag);

/// <summary>Downloads KeePort's release list; replaced in tests so no request leaves the machine.</summary>
public interface IUpdateFeed
{
    /// <summary>Reads the release list, sending the last ETag so an unchanged list costs nothing.</summary>
    /// <param name="etag">The ETag of the last successful answer, if any.</param>
    /// <param name="cancellationToken">A token that cancels the request.</param>
    /// <exception cref="HttpRequestException">GitHub could not be reached or answered with an error.</exception>
    Task<UpdateFeedResponse> FetchAsync(string? etag, CancellationToken cancellationToken);
}

/// <summary>Reads the release list from GitHub's API without signing in.</summary>
public sealed class GitHubUpdateFeed : IUpdateFeed, IDisposable
{
    /// <summary>The largest answer that is read; the list of 30 releases is far smaller.</summary>
    public const int MaxBytes = 256 * 1024;

    private readonly HttpClient _client;

    /// <summary>Creates the feed with the standard connection handler.</summary>
    public GitHubUpdateFeed()
        : this(new SocketsHttpHandler { UseCookies = false, AllowAutoRedirect = true, MaxAutomaticRedirections = 3 })
    {
    }

    /// <summary>Creates the feed with a custom handler, for tests.</summary>
    /// <param name="handler">The HTTP handler to send requests with.</param>
    public GitHubUpdateFeed(HttpMessageHandler handler)
    {
        _client = new HttpClient(handler, disposeHandler: true) { Timeout = TimeSpan.FromSeconds(10) };
        // No version number: GitHub learns nothing about the installation but its IP address.
        _client.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("KeePort-update-check", "1"));
        _client.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
        _client.DefaultRequestHeaders.Add("X-GitHub-Api-Version", "2022-11-28");
    }

    /// <summary>Reads the release list; answers larger than <see cref="MaxBytes"/> are refused.</summary>
    /// <param name="etag">The ETag of the last successful answer, if any.</param>
    /// <param name="cancellationToken">A token that cancels the request.</param>
    public async Task<UpdateFeedResponse> FetchAsync(string? etag, CancellationToken cancellationToken)
    {
        // HttpClient.Timeout ends at the headers; this limit also covers a slowly sent body.
        using var total = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        total.CancelAfter(TimeSpan.FromSeconds(30));
        try
        {
            return await FetchWithinAsync(etag, total.Token);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new HttpRequestException("GitHub did not answer in time.");
        }
    }

    /// <summary>Reads the release list within the time limit of <see cref="FetchAsync"/>.</summary>
    /// <param name="etag">The ETag of the last successful answer, if any.</param>
    /// <param name="cancellationToken">Ends the request when the time is up.</param>
    private async Task<UpdateFeedResponse> FetchWithinAsync(string? etag, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, ReleaseFeed.ApiUrl);
        if (!string.IsNullOrEmpty(etag) && EntityTagHeaderValue.TryParse(etag, out var tag))
        {
            request.Headers.IfNoneMatch.Add(tag);
        }
        using var response = await _client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        if (response.StatusCode == HttpStatusCode.NotModified)
        {
            return new UpdateFeedResponse(true, null, etag);
        }
        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"GitHub answered {(int)response.StatusCode} {response.ReasonPhrase}.", null, response.StatusCode);
        }
        if (response.Content.Headers.ContentLength > MaxBytes)
        {
            throw new HttpRequestException("The release list is too large.");
        }
        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
        using var buffer = new MemoryStream();
        var chunk = new byte[16 * 1024];
        int read;
        while ((read = await stream.ReadAsync(chunk, cancellationToken)) > 0)
        {
            if (buffer.Length + read > MaxBytes)
            {
                throw new HttpRequestException("The release list is too large.");
            }
            buffer.Write(chunk, 0, read);
        }
        return new UpdateFeedResponse(false, Encoding.UTF8.GetString(buffer.ToArray()), response.Headers.ETag?.ToString());
    }

    /// <summary>Releases the HTTP client.</summary>
    public void Dispose() => _client.Dispose();
}

/// <summary>What KeePort remembers about the release list between checks and restarts.</summary>
/// <param name="Releases">The releases of the last successful check, newest first.</param>
/// <param name="CheckedAt">When the list was last read successfully.</param>
/// <param name="ETag">The ETag of that answer.</param>
/// <param name="LastError">Why the last check failed, or null when it worked.</param>
/// <param name="LastAttemptAt">When the last check was tried.</param>
public sealed record UpdateCheckState(
    IReadOnlyList<KnownRelease> Releases,
    DateTimeOffset? CheckedAt,
    string? ETag,
    string? LastError,
    DateTimeOffset? LastAttemptAt)
{
    /// <summary>The state before the first check.</summary>
    public static UpdateCheckState Empty { get; } = new([], null, null, null, null);
}

/// <summary>The result of a check started by an administrator.</summary>
public enum UpdateCheckOutcome
{
    /// <summary>The list was read (or was unchanged).</summary>
    Checked,
    /// <summary>GitHub could not be reached or answered with an error; the last good state stays.</summary>
    Failed,
    /// <summary>The check is turned off in the settings or by the server.</summary>
    Disabled,
    /// <summary>The last manual check was less than a minute ago.</summary>
    TooSoon
}

/// <summary>
/// Looks for newer KeePort releases on GitHub two minutes after the start and then every 12 hours, keeps the result in
/// SQLite and e-mails administrators once per new version when e-mail is set up. Turned off by an administrator or with
/// KEEPORT_UPDATE_CHECK=false.
/// </summary>
public sealed class UpdateCheckService(
    KeePortDb db,
    IUpdateFeed feed,
    ServerInfo server,
    EmailSettingsService emailSettings,
    EmailQueue queue,
    IConfiguration configuration,
    ILogger<UpdateCheckService> logger) : BackgroundService
{
    /// <summary>How often the release list is read.</summary>
    public static readonly TimeSpan Interval = TimeSpan.FromHours(12);

    /// <summary>The least time between two checks started by hand.</summary>
    public static readonly TimeSpan ManualInterval = TimeSpan.FromMinutes(1);

    private const string StateKey = "update_state";
    private const string EnabledKey = "update_check_enabled";
    private const string ShowInVaultKey = "update_show_in_vault";
    private const string NotifiedKey = "update_notified_version";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly SemaphoreSlim _gate = new(1, 1);
    private string? _loggedVersion;
    private readonly Lock _manualLock = new();
    private DateTimeOffset _lastManualCheck = DateTimeOffset.MinValue;

    /// <summary>Reads KeePort:UpdateCheck (KEEPORT_UPDATE_CHECK); the check is on by default.</summary>
    /// <param name="configuration">The application configuration.</param>
    /// <exception cref="InvalidOperationException">The value is not a recognized on/off value.</exception>
    public static bool AllowedByServer(IConfiguration configuration)
        => ConfigFlags.Read(configuration, "KeePort:UpdateCheck", "KEEPORT_UPDATE_CHECK", defaultValue: true);

    /// <summary>Whether the server configuration turned the check off for good.</summary>
    public bool LockedByServer => !AllowedByServer(configuration);

    /// <summary>Whether an administrator left the check on (the default).</summary>
    public bool Enabled => db.GetState(EnabledKey) != "0";

    /// <summary>Whether vault users see the notice too (the default).</summary>
    public bool ShowInVault => db.GetState(ShowInVaultKey) != "0";

    /// <summary>Whether checks run: allowed by the server and turned on by an administrator.</summary>
    public bool Active => !LockedByServer && Enabled;

    /// <summary>The running version, or null for a build without a plain release version.</summary>
    public ReleaseVersion? Current => ReleaseVersion.TryParse(server.Version, out var version) ? version : null;

    /// <summary>Reads the stored state, or an empty one when none is stored or it cannot be read.</summary>
    public UpdateCheckState State
    {
        get
        {
            var json = db.GetState(StateKey);
            if (string.IsNullOrEmpty(json))
            {
                return UpdateCheckState.Empty;
            }
            try
            {
                return JsonSerializer.Deserialize<UpdateCheckState>(json, Json) ?? UpdateCheckState.Empty;
            }
            catch (JsonException)
            {
                return UpdateCheckState.Empty;
            }
        }
    }

    /// <summary>The update that is available for the running version, or null when there is none or the check is off.</summary>
    public AvailableUpdate? Available
        => Active && Current is { } current ? ReleaseFeed.Evaluate(State.Releases, current) : null;

    /// <summary>Stores the administrator's choices.</summary>
    /// <param name="enabled">Whether to look for new versions.</param>
    /// <param name="showInVault">Whether vault users see the notice.</param>
    public void SaveSettings(bool enabled, bool showInVault)
    {
        db.SetState(EnabledKey, enabled ? "1" : "0");
        db.SetState(ShowInVaultKey, showInVault ? "1" : "0");
    }

    /// <summary>Checks right away for an administrator, at most once a minute.</summary>
    /// <param name="cancellationToken">A token that cancels the request.</param>
    public async Task<UpdateCheckOutcome> CheckByHandAsync(CancellationToken cancellationToken)
    {
        if (!Active)
        {
            return UpdateCheckOutcome.Disabled;
        }
        var now = DateTimeOffset.UtcNow;
        lock (_manualLock)
        {
            if (now - _lastManualCheck < ManualInterval)
            {
                return UpdateCheckOutcome.TooSoon;
            }
            _lastManualCheck = now;
        }
        return await CheckNowAsync(cancellationToken) ? UpdateCheckOutcome.Checked : UpdateCheckOutcome.Failed;
    }

    /// <summary>Reads the release list once, stores the result and sends the e-mail about a new version if it is due.</summary>
    /// <param name="cancellationToken">A token that cancels the request.</param>
    /// <returns>Whether the list could be read; on failure the last good state stays.</returns>
    public async Task<bool> CheckNowAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var before = State;
            var now = DateTimeOffset.UtcNow;
            try
            {
                var response = await feed.FetchAsync(before.ETag, cancellationToken);
                var releases = response.NotModified || response.Body is null ? before.Releases : ReleaseFeed.Parse(response.Body);
                Store(new UpdateCheckState(releases, now, response.NotModified ? before.ETag : response.ETag, null, now));
            }
            catch (Exception ex) when ((ex is HttpRequestException or JsonException or TaskCanceledException) && !cancellationToken.IsCancellationRequested)
            {
                logger.LogWarning("Could not check for KeePort updates: {Reason}", ex.Message);
                Store(before with { LastError = ex.Message, LastAttemptAt = now });
                return false;
            }
            LogAvailable();
            NotifyAdmins();
            return true;
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Checks two minutes after the start and then every 12 hours while the check is on.</summary>
    /// <param name="stoppingToken">Signals that the app is stopping.</param>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Delay(TimeSpan.FromMinutes(2), stoppingToken);
            using var timer = new PeriodicTimer(Interval);
            do
            {
                try
                {
                    if (Active)
                    {
                        await CheckNowAsync(stoppingToken);
                    }
                }
                catch (Exception ex) when (ex is Microsoft.Data.Sqlite.SqliteException or IOException or InvalidOperationException)
                {
                    logger.LogWarning(ex, "Could not check for KeePort updates.");
                }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException)
        {
            // The app is stopping.
        }
    }

    /// <summary>
    /// E-mails every active administrator with a confirmed address once per new version, when e-mail is set up and the
    /// warning is on. The announced version is remembered, so a restart does not send it again.
    /// </summary>
    private void NotifyAdmins()
    {
        if (Available is not { } update || db.GetState(NotifiedKey) == update.Latest)
        {
            return;
        }
        var settings = emailSettings.Get();
        if (!settings.Configured || !settings.WarnUpdate)
        {
            return;
        }
        var recipients = db.ListUsers().Where(/* Active admins with a confirmed address. */ u =>
            u.Role == UserRole.Admin && !u.Disabled && u.Email is not null && u.EmailVerifiedAt is not null).ToList();
        if (recipients.Count == 0)
        {
            return;
        }
        var values = new Dictionary<string, string>
        {
            ["version"] = update.Latest,
            ["current"] = Current?.ToString() ?? server.Version,
            ["count"] = update.NewerCount.ToString(CultureInfo.InvariantCulture),
            ["url"] = update.ReleaseUrl
        };
        var kind = update.Security ? EmailTemplates.Kinds.WarnUpdateSecurity : EmailTemplates.Kinds.WarnUpdate;
        foreach (var admin in recipients)
        {
            queue.Enqueue(kind, admin.Email!, admin.Language, values);
        }
        db.SetState(NotifiedKey, update.Latest);
    }

    /// <summary>Writes a newer version to the container log, once per version and start.</summary>
    private void LogAvailable()
    {
        if (Available is not { } update || update.Latest == _loggedVersion)
        {
            return;
        }
        _loggedVersion = update.Latest;
        logger.Log(update.Security ? LogLevel.Warning : LogLevel.Information,
            "KeePort {Version} is available{Security}; this server runs {Current}. {Url}",
            LogText.Clean(update.Latest), update.Security ? " with security fixes" : string.Empty, Current?.ToString() ?? server.Version, LogText.Clean(update.ReleaseUrl));
    }

    /// <summary>Saves the state as JSON in app_state.</summary>
    /// <param name="state">The new state.</param>
    private void Store(UpdateCheckState state) => db.SetState(StateKey, JsonSerializer.Serialize(state, Json));
}
