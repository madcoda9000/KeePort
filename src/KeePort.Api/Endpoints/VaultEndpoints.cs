using System.Globalization;
using KeePort.Api.Data;
using KeePort.Api.Security;
using KeePort.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;

namespace KeePort.Api.Endpoints;

public static class VaultEndpoints
{
    /// <summary>The rate-limit policy for website icon downloads.</summary>
    public const string FaviconRateLimitPolicy = "favicon";

    /// <summary>Reads whether website icon downloads are allowed (KEEPORT_FAVICON_DOWNLOAD, default true).</summary>
    /// <param name="configuration">The application configuration.</param>
    public static bool FaviconDownloadEnabled(IConfiguration configuration)
        => ConfigFlags.Read(configuration, "KeePort:FaviconDownload", "KEEPORT_FAVICON_DOWNLOAD", defaultValue: true);

    /// <summary>Registers vault listing, content download, and content update endpoints.</summary>
    /// <param name="app">The endpoint route builder on which to register the routes.</param>
    public static void MapVaultEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/vault");

        // Tells a signed-in user about a newer KeePort version, unless there is none or an administrator turned the notice
        // off for the web vault; then the answer is 204 No Content.
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="updates">The update check.</param>
        group.MapGet("/update", (HttpContext context, UpdateCheckService updates) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            if (!updates.ShowInVault || updates.Available is not { } update || updates.Current is not { } current)
            {
                return Results.NoContent();
            }
            return Results.Ok(new VaultUpdateDto(current.ToString(), update.Latest, update.NewerCount, update.Security, update.PublishedAt, update.ReleaseUrl));
        });

        // Downloads a website's icon for a signed-in user who wants to store it in a vault entry. Only the host name is
        // sent; the fetcher reaches public HTTPS sites only. Turned off with KEEPORT_FAVICON_DOWNLOAD=false.
        // <param name="host">The host name of the entry's website, e.g. github.com.</param>
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="fetcher">The icon downloader.</param>
        // <param name="configuration">The configuration with the on/off switch.</param>
        group.MapGet("/favicon", async (string? host, HttpContext context, IFaviconFetcher fetcher, IConfiguration configuration) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            if (!FaviconDownloadEnabled(configuration))
            {
                return Results.Json(new ErrorResponse("favicon_disabled", "Downloading website icons is turned off on this server."), statusCode: StatusCodes.Status404NotFound);
            }
            if (!FaviconFetcher.IsValidHost(host))
            {
                return Results.Json(new ErrorResponse("invalid_host", "Website icons can only be downloaded for public host names such as example.com."), statusCode: StatusCodes.Status400BadRequest);
            }
            var icon = await fetcher.FetchAsync(host!.Trim().TrimEnd('.').ToLowerInvariant(), context.RequestAborted);
            if (icon is null)
            {
                return Results.Json(new ErrorResponse("favicon_not_found", "The website has no icon KeePort could download, or it cannot be reached from the server."), statusCode: StatusCodes.Status404NotFound);
            }
            context.Response.Headers.CacheControl = "no-store";
            // The image comes from another site; opened on its own it is a download, never a page of this origin.
            context.Response.Headers.ContentDisposition = "attachment";
            return Results.File(icon.Data, icon.ContentType);
        }).RequireRateLimiting(FaviconRateLimitPolicy);

        // Lists the active vaults the signed-in user can access.
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="vault">The service for checking vault access and reading or writing encrypted files.</param>
        group.MapGet("/files", (HttpContext context, VaultService vault) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            var user = ApiAuth.GetUser(context)!;
            return Results.Ok(vault.ListForUser(user).Select(ToDto).ToArray());
        });

        // Checks read permission before serving the encrypted vault with its current ETag.
        // <param name="id">The vault file ID.</param>
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="vault">The service for checking vault access and reading or writing encrypted files.</param>
        group.MapGet("/files/{id}/content", (string id, HttpContext context, VaultService vault) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            var user = ApiAuth.GetUser(context)!;
            var file = vault.Get(id);
            if (file is null)
            {
                return Results.NotFound(new ErrorResponse("not_found", "Vault file not found."));
            }
            if (!vault.CanRead(user, file))
            {
                return Results.Json(new ErrorResponse("forbidden", "You do not have read access to this vault."), statusCode: StatusCodes.Status403Forbidden);
            }

            var path = vault.GetContentPath(file);
            if (!File.Exists(path))
            {
                return Results.NotFound(new ErrorResponse("content_missing", "Vault content is missing on the server."));
            }

            context.Response.Headers.ETag = file.ETag;
            context.Response.Headers["Last-Modified"] = file.UpdatedAt.UtcDateTime.ToString("R", CultureInfo.InvariantCulture);
            context.Response.Headers["X-KeePort-Revision"] = file.Revision.ToString(CultureInfo.InvariantCulture);
            return Results.File(path, "application/octet-stream", file.Name, enableRangeProcessing: false);
        });

        // Checks write access and the ETag precondition before accepting encrypted vault content.
        // <param name="id">The vault file ID.</param>
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="vault">The service for checking vault access and reading or writing encrypted files.</param>
        // <param name="cancellationToken">A token that cancels the operation when the caller no longer needs it.</param>
        group.MapPut("/files/{id}/content", async (string id, HttpContext context, VaultService vault, CancellationToken cancellationToken) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            var user = ApiAuth.GetUser(context)!;
            var file = vault.Get(id);
            if (file is null)
            {
                return Results.NotFound(new ErrorResponse("not_found", "Vault file not found."));
            }
            if (!vault.CanWrite(user, file))
            {
                return Results.Json(new ErrorResponse("forbidden", "You do not have write access to this vault."), statusCode: StatusCodes.Status403Forbidden);
            }

            var expectedETag = context.Request.Headers["X-Expected-ETag"].FirstOrDefault()
                ?? context.Request.Headers.IfMatch.FirstOrDefault();
            if (string.IsNullOrWhiteSpace(expectedETag))
            {
                return Results.Json(new ErrorResponse("precondition_required", "Send If-Match or X-Expected-ETag with the current ETag."), statusCode: StatusCodes.Status428PreconditionRequired);
            }

            byte[] content;
            await using (var memory = new MemoryStream())
            {
                await context.Request.Body.CopyToAsync(memory, cancellationToken);
                content = memory.ToArray();
            }

            VaultWriteResult result;
            try
            {
                result = await vault.WriteContentAsync(file.Id, content, expectedETag, user, "rest", cancellationToken, "Web vault");
            }
            catch (VaultValidationException ex)
            {
                return Results.Json(new ErrorResponse("invalid_vault", ex.Message), statusCode: StatusCodes.Status400BadRequest);
            }
            catch (VaultVersionException ex)
            {
                return VersionFailed(context, ex);
            }

            RecordSave(context, result, file, user, "Web vault");
            return result.Status switch
            {
                // The stored record does not know the caller's access level; return the real one so clients keep write access.
                VaultWriteStatus.Success => SuccessResult(context, result.File! with { Permission = vault.GetEffectivePermission(user, result.File!) }),
                VaultWriteStatus.PreconditionRequired => Results.Json(
                    new ErrorResponse("precondition_required", "Expected ETag is required.", result.CurrentETag),
                    statusCode: StatusCodes.Status428PreconditionRequired),
                VaultWriteStatus.NotFound => Results.NotFound(new ErrorResponse("not_found", "Vault file not found.")),
                VaultWriteStatus.Forbidden => Results.Json(new ErrorResponse("forbidden", "You do not have write access to this vault."), statusCode: StatusCodes.Status403Forbidden),
                VaultWriteStatus.Conflict => Results.Json(
                    new ErrorResponse("conflict", VaultService.ConflictMessage(result), result.CurrentETag),
                    statusCode: StatusCodes.Status409Conflict),
                _ => throw new InvalidOperationException("Unexpected vault write status.")
            };
        });
    }

    /// <summary>Answers 507 when the previous version could not be kept, and notes the cause in the container log.</summary>
    /// <param name="context">The request that tried to save.</param>
    /// <param name="ex">The failure.</param>
    internal static IResult VersionFailed(HttpContext context, VaultVersionException ex)
    {
        context.RequestServices.GetService<ILoggerFactory>()?.CreateLogger("KeePort.Api").LogError(ex.InnerException, "Could not keep the previous vault version; the save was refused.");
        return Results.Json(new ErrorResponse("version_failed", ex.Message), statusCode: StatusCodes.Status507InsufficientStorage);
    }

    /// <summary>Records a saved revision or a conflict copy in the audit log; other outcomes are not logged.</summary>
    /// <param name="context">The request that saved the vault.</param>
    /// <param name="result">The outcome of the write.</param>
    /// <param name="file">The vault as it was before the write.</param>
    /// <param name="user">The account that saved.</param>
    /// <param name="client">Where the save came from, e.g. "Web vault" or "WebDAV · Pixel 8".</param>
    internal static void RecordSave(HttpContext context, VaultWriteResult result, VaultFileRecord file, UserRecord user, string client)
    {
        var audit = context.RequestServices.GetService<AuditLog>();
        if (audit is null)
        {
            return;
        }
        if (result.Status == VaultWriteStatus.Success)
        {
            audit.Record(context, AuditActions.VaultSaved, actor: user, targetType: "vault", targetId: file.Id, targetName: file.Name,
                details: $"{client} · revision {result.File!.Revision}");
        }
        else if (result.Status == VaultWriteStatus.Conflict)
        {
            audit.Record(context, AuditActions.VaultConflictCopy, success: false, actor: user, targetType: "vault", targetId: file.Id, targetName: file.Name,
                details: result.CopyKept ? $"{client} · saved as a conflict copy, the vault changed in between"
                    : $"{client} · not kept, the vault changed in between and has {VaultService.MaxConflictCopies} conflict copies");
        }
    }

    /// <summary>Returns the saved file metadata with the matching ETag header.</summary>
    /// <param name="context">The current HTTP request and response context.</param>
    /// <param name="file">The metadata of the vault file to operate on.</param>
    private static IResult SuccessResult(HttpContext context, VaultFileRecord file)
    {
        context.Response.Headers.ETag = file.ETag;
        context.Response.Headers["X-KeePort-Revision"] = file.Revision.ToString(CultureInfo.InvariantCulture);
        return Results.Ok(ToDto(file));
    }

    /// <summary>Converts a vault record into the metadata returned by the Vault API.</summary>
    /// <param name="file">The metadata of the vault file to operate on.</param>
    internal static VaultFileDto ToDto(VaultFileRecord file)
    {
        return new VaultFileDto(file.Id, file.Name, file.Size, file.Revision, file.ETag, file.CreatedAt, file.UpdatedAt, file.Permission, file.DeletedAt);
    }
}
