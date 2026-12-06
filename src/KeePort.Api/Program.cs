using Microsoft.AspNetCore.DataProtection;
using System.Globalization;
using System.Threading.RateLimiting;
using KeePort.Api.Data;
using KeePort.Api.Endpoints;
using KeePort.Api.Security;
using KeePort.Api.Services;
using KeePort.Api.Services.Backup;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.FileProviders;

var builder = WebApplication.CreateBuilder(args);

// Sets Kestrel's maximum request body size for uploads.
// <param name="options">The Kestrel server options for request size limits.</param>
builder.WebHost.ConfigureKestrel(options =>
{
    options.Limits.MaxRequestBodySize = 200L * 1024 * 1024;
});

var dataDir = builder.Configuration["KeePort:DataDir"] ?? "/data";
try
{
    Directory.CreateDirectory(dataDir);
    var probe = Path.Combine(dataDir, $".keeport-write-test-{Guid.NewGuid():N}");
    await File.WriteAllTextAsync(probe, "ok");
    File.Delete(probe);
}
catch (Exception ex)
{
    Console.Error.WriteLine($"KeePort cannot write to data directory '{dataDir}'. Check the volume mount and UID/GID permissions. Details: {ex.Message}");
    throw;
}

// "keeport-admin reset-mfa <username>" in the container runs an emergency command instead of the server.
if (AdminCommands.IsCommand(args))
{
    Environment.Exit(AdminCommands.Run(args, builder.Configuration, Console.Out));
}

// A restore started in the admin console is applied now, before the database, keys and certificate are used.
RestoreApplier.ApplyPending(builder.Configuration, dataDir, Console.Out);

// Where /data comes from (host folder, Docker volume or not mounted), detected once at startup.
var dataStorage = DataLocation.DetectCurrent(dataDir);
builder.Services.AddSingleton(dataStorage);
builder.Services.AddSingleton<KeePortDb>();
builder.Services.AddSingleton<PasswordHasher>();
builder.Services.AddSingleton<SessionService>();
builder.Services.AddSingleton<VaultService>();
builder.Services.AddSingleton<WebDavStagingStore>();
builder.Services.AddSingleton<RateLimitSettingsService>();
builder.Services.AddSingleton<AuditLog>();
// Keys for encrypting stored secrets such as the SMTP password; kept in /data so they survive container updates.
builder.Services.AddDataProtection()
    .PersistKeysToFileSystem(new DirectoryInfo(Path.Combine(dataDir, "keys")))
    .SetApplicationName("KeePort");
builder.Services.AddSingleton<EmailSettingsService>();
builder.Services.AddSingleton<EmailQueue>();
builder.Services.AddSingleton<AccountTokens>();
builder.Services.AddSingleton<MfaService>();
builder.Services.AddSingleton<PasskeyService>();
builder.Services.AddSingleton<SecurityNotifier>();
builder.Services.AddHostedService<EmailWorker>();
builder.Services.AddHostedService<AdminWarningService>();
builder.Services.AddHostedService<VersionCleanupService>();
builder.Services.AddSingleton<ShareService>();
builder.Services.AddHostedService<ShareCleanupService>();
builder.Services.AddSingleton<IFaviconFetcher, FaviconFetcher>();
builder.Services.AddSingleton<IUpdateFeed, GitHubUpdateFeed>();
builder.Services.AddSingleton<UpdateCheckService>();
builder.Services.AddHostedService(/* Runs the update check in the background. */ services => services.GetRequiredService<UpdateCheckService>());
builder.Services.AddSingleton<BackupOptions>();
builder.Services.AddSingleton<BackupService>();
builder.Services.AddSingleton<RestoreService>();
builder.Services.AddHostedService<BackupScheduler>();

// Registers the credential and WebDAV limits and their rejection response.
// <param name="options">The middleware settings for limiter policies and rejection handling.</param>
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    // Reads the current credential quota and partitions it by client IP and policy revision.
    // <param name="context">The current HTTP request and response context.</param>
    options.AddPolicy(AuthEndpoints.CredentialRateLimitPolicy, context =>
    {
        var limits = context.RequestServices.GetRequiredService<RateLimitSettingsService>().Current;
        return PerIpLimit(context, limits.Settings.AuthPerMinute, limits.AuthVersion);
    });
    // Limits website icon downloads to 30 per minute and client, so the server cannot be used to scan sites.
    // <param name="context">The current HTTP request and response context.</param>
    options.AddPolicy(VaultEndpoints.FaviconRateLimitPolicy, context => PerIpLimit(context, 30, 0));
    // Limits the public routes of shared secrets to 30 requests per minute and client, against guessing.
    // <param name="context">The current HTTP request and response context.</param>
    options.AddPolicy(ShareEndpoints.PublicRateLimitPolicy, context => PerIpLimit(context, 30, 0));
   // Applies the WebDAV quota only to requests under the WebDAV path.
    // <param name="context">The current HTTP request and response context.</param>
    options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, (string, long)>(context =>
    {
        if (!context.Request.Path.StartsWithSegments("/webdav", StringComparison.OrdinalIgnoreCase))
        {
            return RateLimitPartition.GetNoLimiter(("non-webdav", 0L));
        }
        var limits = context.RequestServices.GetRequiredService<RateLimitSettingsService>().Current;
        return PerIpLimit(context, limits.Settings.WebDavPerMinute, limits.WebDavVersion);
    });
    // Returns a structured rate-limit error with the seconds to wait, in the Retry-After header and in the body (a reverse
    // proxy may drop the header); without the limiter's value it is the length of the window, one minute.
    // <param name="rejection">The rejected request and rate-limit lease used to build the error response.</param>
    // <param name="cancellationToken">A token that cancels the operation when the caller no longer needs it.</param>
    options.OnRejected = async (rejection, cancellationToken) =>
    {
        var seconds = rejection.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter)
            ? (int)Math.Clamp(Math.Ceiling(retryAfter.TotalSeconds), 1, 60)
            : 60;
        rejection.HttpContext.Response.Headers.RetryAfter = seconds.ToString(CultureInfo.InvariantCulture);
        await rejection.HttpContext.Response.WriteAsJsonAsync(
            new ErrorResponse("rate_limited", "Too many requests. Wait and try again.", RetryAfter: seconds), cancellationToken);
    };
});

// The admin console is served over HTTPS with a self-signed certificate by default, so browsers allow
// creating vaults (Web Crypto API) without a reverse proxy. KEEPORT_ADMIN_HTTPS=false keeps plain HTTP.
var adminPorts = builder.Configuration.GetSection("KeePort:AdminPorts").Get<int[]>() ?? [];
bool adminHttps;
try
{
    adminHttps = ConfigFlags.Read(builder.Configuration, "KeePort:AdminHttps", "KEEPORT_ADMIN_HTTPS", defaultValue: true);
}
catch (InvalidOperationException ex)
{
    Console.Error.WriteLine($"KeePort cannot start: {ex.Message}");
    throw;
}

System.Security.Cryptography.X509Certificates.X509Certificate2? adminCertificate = null;
var adminCertificateCreated = false;
var listenerUrls = builder.Configuration["urls"];
if (adminHttps && adminPorts.Length > 0 && !string.IsNullOrWhiteSpace(listenerUrls))
{
    var tlsHosts = (builder.Configuration["KeePort:AdminTlsHosts"] ?? string.Empty)
        .Split([',', ';', ' '], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    (adminCertificate, adminCertificateCreated) = AdminTls.LoadOrCreate(dataDir, tlsHosts, DateTimeOffset.UtcNow);
    builder.WebHost.UseUrls(AdminTls.RewriteUrls(listenerUrls, adminPorts));
    var certificate = adminCertificate;
    // Uses the self-signed admin certificate for every HTTPS listener.
    // <param name="options">The Kestrel server options.</param>
    builder.WebHost.ConfigureKestrel(options => options.ConfigureHttpsDefaults(
        // Assigns the admin certificate to HTTPS endpoints.
        // <param name="https">The HTTPS connection adapter options.</param>
        https => https.ServerCertificate = certificate));
}

TrustedProxyList trustedProxies;
try
{
    trustedProxies = TrustedProxyList.Parse(builder.Configuration["KeePort:TrustedProxies"]);
}
catch (TrustedProxyConfigurationException ex)
{
    Console.Error.WriteLine($"KeePort cannot start: invalid KEEPORT_TRUSTED_PROXIES (KeePort:TrustedProxies). {ex.Message}");
    throw;
}

builder.Services.AddSingleton(new ServerInfo(
    DateTimeOffset.UtcNow,
    inDocker: File.Exists("/.dockerenv"),
    listenerUrls,
    adminPorts,
    adminHttps: adminCertificate is not null,
    adminCertificate is null ? null : AdminTls.Fingerprint(adminCertificate),
    adminCertificate is null ? null : new DateTimeOffset(adminCertificate.NotAfter.ToUniversalTime(), TimeSpan.Zero),
    trustedProxies.Describe()));

try
{
    _ = ConfigFlags.CookieSecure(builder.Configuration);
    _ = VaultEndpoints.FaviconDownloadEnabled(builder.Configuration);
    _ = UpdateCheckService.AllowedByServer(builder.Configuration);
}
catch (InvalidOperationException ex)
{
    Console.Error.WriteLine($"KeePort cannot start: {ex.Message}");
    throw;
}

var corsOrigins = builder.Configuration.GetSection("KeePort:CorsOrigins").Get<string[]>() ?? [];
// Registers the KeePort CORS policy.
// <param name="options">The CORS options on which to register KeePort's named policy.</param>
builder.Services.AddCors(options =>
{
    // Allows credentialed requests only from explicitly configured origins.
    // <param name="policy">The CORS policy builder for the configured origins.</param>
    options.AddPolicy("KeePortCors", policy =>
    {
        if (corsOrigins.Length > 0)
        {
            policy.WithOrigins(corsOrigins).AllowAnyHeader().AllowAnyMethod().AllowCredentials();
        }
    });
});

var app = builder.Build();
var db = app.Services.GetRequiredService<KeePortDb>();
var sessions = app.Services.GetRequiredService<SessionService>();
var hasher = app.Services.GetRequiredService<PasswordHasher>();
var secureCookies = ConfigFlags.CookieSecure(app.Configuration);

try
{
    db.Initialize();
    _ = app.Services.GetRequiredService<RateLimitSettingsService>();
}
catch (Exception ex)
{
    app.Logger.LogCritical(ex, "KeePort failed to initialize the database in {DataDir}. Check the volume mount and UID/GID permissions.", dataDir);
    throw;
}

// Reports a restore applied at this start in the (restored) audit log and by e-mail.
app.Services.GetRequiredService<RestoreService>().ReportAppliedRestore();

if (!db.HasAdmin() && db.GetSetupToken() is { } setupToken)
{
    app.Logger.LogWarning("KeePort first-run setup required. Open the admin UI and enter this one-time setup token: {SetupToken}", setupToken);
}

var forwardedHeaders = new ForwardedHeadersOptions
{
    ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
    ForwardLimit = 1
};
trustedProxies.ApplyTo(forwardedHeaders);
app.Logger.LogInformation("Accepting X-Forwarded-For/-Proto from: {TrustedProxies}", trustedProxies.Describe());
app.UseForwardedHeaders(forwardedHeaders);
app.UseForwardedHeaderDiagnostics();

// Sets security headers and chooses a content policy for the API or the frontend.
// <param name="context">The current HTTP request and response context.</param>
// <param name="next">The next middleware in the request pipeline.</param>
app.Use(async (context, next) =>
{
    var path = context.Request.Path.Value ?? string.Empty;
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["X-Frame-Options"] = "DENY";
    context.Response.Headers["Referrer-Policy"] = "no-referrer";
    context.Response.Headers.ContentSecurityPolicy = ContentSecurity.For(path);
    if (ContentSecurity.IsSharePage(path) || path.StartsWith(ShareEndpoints.PublicApiPath + "/", StringComparison.OrdinalIgnoreCase))
    {
        // Shared secrets must not be cached, indexed or linked to from search results.
        context.Response.Headers.CacheControl = "no-store";
        context.Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
    }
    await next();
});

switch (dataStorage.Kind)
{
    case DataStorageKind.HostFolder:
        app.Logger.LogInformation("Data directory {DataDir} is the host folder {Source} (on a NAS possibly relative to its storage volume).", dataStorage.DataDir, dataStorage.Source);
        break;
    case DataStorageKind.DockerVolume:
        app.Logger.LogWarning(
            "Data is stored in the Docker volume {Volume}. NAS backup tools such as Hyper Backup or Hybrid Backup Sync don't include it, and File Station doesn't show it. Set KEEPORT_DATA to a folder to back it up with them (DEPLOYMENT.md, \"Move data from the Docker volume to a folder\").",
            dataStorage.VolumeName);
        break;
    case DataStorageKind.NotMounted:
        app.Logger.LogWarning("Data directory {DataDir} is not mounted: all data is lost when the container is recreated. Mount a folder or volume to {DataDir} (KEEPORT_DATA).", dataStorage.DataDir, dataStorage.DataDir);
        break;
}

if (adminCertificate is not null)
{
    app.Logger.LogInformation(
        "Admin console uses HTTPS on port(s) {AdminPorts} with a {State} self-signed certificate (SHA-256 fingerprint {Fingerprint}, valid until {NotAfter:yyyy-MM-dd}). Open it with https://; your browser asks once to accept the certificate.",
        string.Join(", ", adminPorts), adminCertificateCreated ? "new" : "stored", AdminTls.Fingerprint(adminCertificate), adminCertificate.NotAfter);
}
else if (adminPorts.Length > 0 && !adminHttps)
{
    app.Logger.LogWarning("Admin console uses plain HTTP (KEEPORT_ADMIN_HTTPS=false). Creating vaults needs HTTPS or localhost; use a reverse proxy with HTTPS or an SSH tunnel.");
}

if (adminPorts.Length > 0)
{
    // Restricts access to admin routes to the configured listener ports.
    // <param name="context">The current HTTP request and response context.</param>
    // <param name="next">The next middleware in the request pipeline.</param>
    app.Use(async (context, next) =>
    {
        var path = context.Request.Path.Value ?? string.Empty;
        var isAdminPath = path.Equals("/admin", StringComparison.OrdinalIgnoreCase) ||
                           path.StartsWith("/admin/", StringComparison.OrdinalIgnoreCase) ||
                           path.Equals("/api/admin", StringComparison.OrdinalIgnoreCase) ||
                           path.StartsWith("/api/admin/", StringComparison.OrdinalIgnoreCase);
        if (isAdminPath && !adminPorts.Contains(context.Connection.LocalPort))
        {
            context.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }
        await next();
    });
}

app.UseKeePortMaintenance();
app.UseRateLimiter();
app.UseCors("KeePortCors");
app.UseKeePortSession(sessions, secureCookies);
app.UseKeePortCsrf(sessions);
app.UseKeePortMfaSetup();
app.UseWebDavAuthentication(db, hasher);

// Reports process health with the current UTC time.
app.MapGet("/api/health", () => Results.Ok(new { status = "ok", time = DateTimeOffset.UtcNow }))
    .WithName("Health");
app.MapAuthEndpoints();
app.MapVaultEndpoints();
app.MapAdminEndpoints();
app.MapEmailEndpoints();
app.MapMfaEndpoints();
app.MapPasskeyEndpoints();
app.MapShareEndpoints();
app.MapBackupEndpoints();
app.MapWebDavEndpoints();

app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    // Revalidates index.html on every load so a new release shows up right after an update; hashed assets are immutable.
    // <param name="file">The static file response being prepared.</param>
    OnPrepareResponse = file => StaticFileCaching.Apply(file.Context)
});
// Serves the appropriate frontend entry point for eligible unmatched routes.
// <param name="context">The current HTTP request and response context.</param>
// <param name="next">The next middleware in the request pipeline.</param>
app.Use(async (context, next) =>
{
    await next();
    var path = context.Request.Path.Value ?? string.Empty;
    if (context.Response.StatusCode != StatusCodes.Status404NotFound || context.Response.HasStarted ||
        path.StartsWith("/api", StringComparison.OrdinalIgnoreCase) ||
        path.StartsWith("/webdav", StringComparison.OrdinalIgnoreCase))
    {
        return;
    }

    var isAdmin = path.Equals("/admin", StringComparison.OrdinalIgnoreCase) || path.StartsWith("/admin/", StringComparison.OrdinalIgnoreCase);
    var isShare = ContentSecurity.IsSharePage(path);
    var indexPath = isAdmin
        ? Path.Combine(app.Environment.ContentRootPath, "wwwroot", "admin", "index.html")
        : isShare
        ? Path.Combine(app.Environment.ContentRootPath, "wwwroot", "share.html")
        : Path.Combine(app.Environment.ContentRootPath, "wwwroot", "index.html");
    if (!File.Exists(indexPath))
    {
        return;
    }

    context.Response.StatusCode = StatusCodes.Status200OK;
    context.Response.ContentType = "text/html; charset=utf-8";
    context.Response.Headers.CacheControl = isShare ? "no-store" : StaticFileCaching.Revalidate;
    context.Response.ContentLength = new FileInfo(indexPath).Length;
    await context.Response.SendFileAsync(indexPath, context.RequestAborted);
});

app.Run();

// Creates a one-minute quota for each client address and settings revision.
// <param name="context">The current HTTP request and response context.</param>
// <param name="limit">The requests allowed per client IP in a one-minute window.</param>
// <param name="version">The policy revision used to separate old and new quota partitions.</param>
static RateLimitPartition<(string, long)> PerIpLimit(HttpContext context, int limit, long version)
    => RateLimitPartition.GetFixedWindowLimiter(
        (ClientIp.Format(context.Connection.RemoteIpAddress) ?? "unknown", version),
        // Configures the one-minute partition to reject requests instead of queueing them.
        // <param name="_">The partition key, unused because quota settings are already captured.</param>
        _ => new FixedWindowRateLimiterOptions { PermitLimit = limit, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 });

public partial class Program;
