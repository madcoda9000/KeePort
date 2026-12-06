using KeePort.Api.Data;
using KeePort.Api.Security;
using KeePort.Api.Services;
using KeePort.Api.Services.Backup;
using Microsoft.AspNetCore.Mvc;

namespace KeePort.Api.Endpoints;

/// <summary>The time of the daily backup and how long backups are kept.</summary>
/// <param name="Time">HH:mm in the server's time zone.</param>
/// <param name="RetentionDays">Days to keep backups (1–3650).</param>
public sealed record BackupSettingsRequest(string Time, int RetentionDays);

/// <summary>Names a backup file from the list.</summary>
/// <param name="Name">The backup's name.</param>
public sealed record BackupNameRequest(string Name);

/// <summary>Prepares a restore.</summary>
/// <param name="Name">The backup's name in the list.</param>
/// <param name="Passphrase">The passphrase, when it is not the configured one.</param>
public sealed record RestorePrepareRequest(string Name, string? Passphrase);

/// <summary>Starts a prepared restore.</summary>
/// <param name="Mode">"full" or "selection".</param>
/// <param name="Selection">What to restore, for "selection".</param>
/// <param name="Password">The administrator's account password, as confirmation.</param>
public sealed record RestoreStartRequest(string Mode, RestoreSelection? Selection, string Password);

/// <summary>The backup and restore routes of the admin console, below /api/admin.</summary>
public static class BackupEndpoints
{
    /// <summary>The largest backup that can be uploaded.</summary>
    public const long MaxUploadBytes = 8L * 1024 * 1024 * 1024;

    /// <summary>
    /// Answers every request with 503 while KeePort restarts to apply a restore, so nothing is written in the last
    /// seconds; the admin console waits and reloads.
    /// </summary>
    /// <param name="app">The application.</param>
    public static IApplicationBuilder UseKeePortMaintenance(this IApplicationBuilder app)
    {
        var backups = app.ApplicationServices.GetRequiredService<BackupService>();
        // Short-circuits requests while a restore restart is pending.
        // <param name="context">The current request.</param>
        // <param name="next">The rest of the pipeline.</param>
        return app.Use(async (context, next) =>
        {
            if (backups.Restarting && !context.Request.Path.StartsWithSegments("/api/health", StringComparison.OrdinalIgnoreCase))
            {
                context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
                context.Response.Headers.RetryAfter = "10";
                await context.Response.WriteAsJsonAsync(new ErrorResponse("restarting", "KeePort is restarting to apply a restore. Try again in a moment."));
                return;
            }
            await next();
        });
    }

    /// <summary>Maps the routes.</summary>
    /// <param name="app">The route builder.</param>
    public static void MapBackupEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/admin");

        // Lists the backups, the latest runs and the state of the backup feature.
        // <param name="context">The current request.</param>
        // <param name="backups">The backup service.</param>
        group.MapGet("/backups", (HttpContext context, BackupService backups) =>
            ApiAuth.RequireAdmin(context) ?? (IResult)Results.Ok(backups.GetOverview(DateTimeOffset.UtcNow)));

        // Changes the time of the daily backup and the retention.
        // <param name="request">The new settings.</param>
        // <param name="context">The current request.</param>
        // <param name="db">The SQLite store.</param>
        // <param name="backups">The backup service, for the retention.</param>
        // <param name="audit">The audit log.</param>
        group.MapPut("/backups/settings", (BackupSettingsRequest request, HttpContext context, KeePortDb db, BackupService backups, AuditLog audit) =>
        {
            if (ApiAuth.RequireAdmin(context) is { } forbidden)
            {
                return forbidden;
            }
            if (!KeePortDb.IsValidBackupTime(request.Time) || request.RetentionDays is < 1 or > 3650)
            {
                return Error("invalid_backup_settings", "Enter a time as HH:mm and keep backups for 1 to 3650 days.");
            }
            var before = db.GetBackupSettings();
            var after = new BackupScheduleSettings(request.Time, request.RetentionDays);
            db.SetBackupSettings(after);
            if (before != after)
            {
                audit.Record(context, AuditActions.BackupSettingsChanged, targetType: "settings", targetName: "Backups",
                    details: $"Daily at {before.Time} → {after.Time}, kept {before.RetentionDays} → {after.RetentionDays} days");
                if (backups.Options.PassphraseState == BackupPassphraseState.Ok)
                {
                    backups.ApplyRetention(DateTimeOffset.UtcNow);
                }
            }
            return Results.Ok(backups.GetOverview(DateTimeOffset.UtcNow));
        });

        // Starts a backup in the background; the page follows it through the list.
        // <param name="context">The current request.</param>
        // <param name="backups">The backup service.</param>
        // <param name="lifetime">Stops the backup when KeePort stops.</param>
        group.MapPost("/backups/run", (HttpContext context, BackupService backups, IHostApplicationLifetime lifetime) =>
        {
            if (ApiAuth.RequireAdmin(context) is { } forbidden)
            {
                return forbidden;
            }
            if (backups.Options.PassphraseState != BackupPassphraseState.Ok)
            {
                return Error("no_passphrase", "Set KEEPORT_BACKUP_PASSPHRASE (at least 16 characters) in .env and recreate the container first.");
            }
            if (backups.Running)
            {
                return Busy();
            }
            var actor = ApiAuth.GetUser(context)!;
            _ = Task.Run(/* Runs the backup after answering. */ async () =>
            {
                try
                {
                    await backups.CreateAsync("manual", actor, lifetime.ApplicationStopping);
                }
                catch (Exception ex) when (ex is BackupBusyException or OperationCanceledException)
                {
                    // Another job won the race, or KeePort stops.
                }
            });
            return Results.Accepted();
        });

        // Checks a backup completely in the background.
        // <param name="request">The backup.</param>
        // <param name="context">The current request.</param>
        // <param name="backups">The backup service.</param>
        // <param name="lifetime">Stops the check when KeePort stops.</param>
        group.MapPost("/backups/verify", (BackupNameRequest request, HttpContext context, BackupService backups, IHostApplicationLifetime lifetime) =>
        {
            if (ApiAuth.RequireAdmin(context) is { } forbidden)
            {
                return forbidden;
            }
            if (backups.ResolvePath(request.Name) is null)
            {
                return Results.NotFound();
            }
            if (backups.Running)
            {
                return Busy();
            }
            var actor = ApiAuth.GetUser(context)!;
            _ = Task.Run(/* Runs the check after answering. */ async () =>
            {
                try
                {
                    await backups.VerifyAsync(request.Name, "manual", actor, lifetime.ApplicationStopping);
                }
                catch (Exception ex) when (ex is BackupBusyException or OperationCanceledException)
                {
                    // Another job won the race, or KeePort stops.
                }
            });
            return Results.Accepted();
        });

        // Sends a backup file; it stays encrypted, so it is useless without the passphrase.
        // <param name="name">The backup's name.</param>
        // <param name="context">The current request.</param>
        // <param name="backups">The backup service.</param>
        group.MapGet("/backups/download", (string name, HttpContext context, BackupService backups) =>
        {
            if (ApiAuth.RequireAdmin(context) is { } forbidden)
            {
                return forbidden;
            }
            if (backups.ResolvePath(name) is not { } path)
            {
                return Results.NotFound();
            }
            backups.RecordDownload(name, context);
            context.Response.Headers.CacheControl = "no-store";
            return Results.File(path, "application/octet-stream", Path.GetFileName(path), enableRangeProcessing: true);
        });

        // Deletes a backup file.
        // <param name="name">The backup's name.</param>
        // <param name="context">The current request.</param>
        // <param name="backups">The backup service.</param>
        group.MapDelete("/backups", (string name, HttpContext context, BackupService backups) =>
        {
            if (ApiAuth.RequireAdmin(context) is { } forbidden)
            {
                return forbidden;
            }
            return backups.Delete(name, ApiAuth.GetUser(context)!) ? Results.NoContent() : Results.NotFound();
        });

        // Receives a backup file as the raw request body (application/octet-stream) and keeps it in the upload folder.
        // <param name="name">The original file name.</param>
        // <param name="context">The current request.</param>
        // <param name="backups">The backup service.</param>
        // <param name="cancellationToken">Cancels the upload.</param>
        group.MapPost("/backups/upload", async (string? name, HttpContext context, BackupService backups, CancellationToken cancellationToken) =>
        {
            if (ApiAuth.RequireAdmin(context) is { } forbidden)
            {
                return forbidden;
            }
            try
            {
                var stored = await backups.StoreUploadAsync(context.Request.Body, name, ApiAuth.GetUser(context)!, cancellationToken);
                return Results.Ok(new BackupNameRequest(stored));
            }
            catch (BackupCorruptException ex)
            {
                return Error("not_a_backup", ex.Message);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                return Error("upload_failed", $"The file could not be stored in the backup folder: {ex.Message}");
            }
        }).WithMetadata(new RequestSizeLimitAttribute(MaxUploadBytes));

        // Decrypts and unpacks a backup and returns what a restore would change.
        // <param name="request">The backup and, if needed, its passphrase.</param>
        // <param name="context">The current request.</param>
        // <param name="restore">The restore service.</param>
        // <param name="cancellationToken">Cancels the preparation.</param>
        group.MapPost("/restore/prepare", async (RestorePrepareRequest request, HttpContext context, RestoreService restore, CancellationToken cancellationToken) =>
        {
            if (ApiAuth.RequireAdmin(context) is { } forbidden)
            {
                return forbidden;
            }
            try
            {
                return Results.Ok(await restore.PrepareAsync(request.Name, request.Passphrase, ApiAuth.GetUser(context)!, cancellationToken));
            }
            catch (RestoreException ex)
            {
                return Error(ex.Code, ex.Message);
            }
            catch (BackupBusyException ex)
            {
                return Busy(ex.Message);
            }
        }).RequireRateLimiting(AuthEndpoints.CredentialRateLimitPolicy);

        // Returns the "what if" of a prepared restore again.
        // <param name="token">The prepared backup.</param>
        // <param name="context">The current request.</param>
        // <param name="restore">The restore service.</param>
        group.MapGet("/restore/{token}", (string token, HttpContext context, RestoreService restore) =>
        {
            if (ApiAuth.RequireAdmin(context) is { } forbidden)
            {
                return forbidden;
            }
            try
            {
                return Results.Ok(restore.GetPreview(token, ApiAuth.GetUser(context)!));
            }
            catch (RestoreException ex)
            {
                return Error(ex.Code, ex.Message);
            }
        });

        // Discards a prepared restore.
        // <param name="token">The prepared backup.</param>
        // <param name="context">The current request.</param>
        // <param name="restore">The restore service.</param>
        group.MapDelete("/restore/{token}", (string token, HttpContext context, RestoreService restore) =>
        {
            if (ApiAuth.RequireAdmin(context) is { } forbidden)
            {
                return forbidden;
            }
            restore.Discard(token, ApiAuth.GetUser(context)!);
            return Results.NoContent();
        });

        // Starts a prepared restore after checking the administrator's password; KeePort restarts to apply it.
        // <param name="token">The prepared backup.</param>
        // <param name="request">Complete or partial, the selection and the password.</param>
        // <param name="context">The current request.</param>
        // <param name="restore">The restore service.</param>
        // <param name="hasher">Checks the password.</param>
        // <param name="audit">The audit log.</param>
        // <param name="cancellationToken">Cancels the backup of the current state.</param>
        group.MapPost("/restore/{token}/start", async (string token, RestoreStartRequest request, HttpContext context, RestoreService restore,
            PasswordHasher hasher, AuditLog audit, CancellationToken cancellationToken) =>
        {
            if (ApiAuth.RequireAdmin(context) is { } forbidden)
            {
                return forbidden;
            }
            var user = ApiAuth.GetUser(context)!;
            if (string.IsNullOrEmpty(request.Password) || !hasher.Verify(request.Password, user.PasswordHash))
            {
                audit.Record(context, AuditActions.RestoreStarted, success: false, targetType: "backup", details: "Wrong account password");
                return Error("wrong_password", "The account password is wrong.");
            }
            try
            {
                var plan = await restore.StartAsync(token, request.Mode, request.Selection, user, cancellationToken);
                return Results.Accepted(value: new { restarting = true, plan.Mode });
            }
            catch (RestoreException ex)
            {
                return Error(ex.Code, ex.Message);
            }
            catch (BackupBusyException ex)
            {
                return Busy(ex.Message);
            }
        }).RequireRateLimiting(AuthEndpoints.CredentialRateLimitPolicy);
    }

    /// <summary>A 400 answer with a code and a message.</summary>
    /// <param name="code">The code.</param>
    /// <param name="message">The message.</param>
    private static IResult Error(string code, string message) => Results.Json(new ErrorResponse(code, message), statusCode: StatusCodes.Status400BadRequest);

    /// <summary>A 409 answer while another backup job runs.</summary>
    /// <param name="message">The message.</param>
    private static IResult Busy(string? message = null)
        => Results.Json(new ErrorResponse("busy", message ?? new BackupBusyException().Message), statusCode: StatusCodes.Status409Conflict);
}
