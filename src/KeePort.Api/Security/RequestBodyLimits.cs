using Microsoft.AspNetCore.Http.Features;

namespace KeePort.Api.Security;

/// <summary>
/// Keeps request bodies small except where files are uploaded. Kestrel allows 200 MB for vault files; without this, the
/// sign-in and other JSON routes would accept 200 MB from anyone, too.
/// </summary>
public static class RequestBodyLimits
{
    /// <summary>The largest body of a request that carries no file, e.g. JSON: 1 MiB (a secret link is at most 256 KiB).</summary>
    public const long SmallBody = 1024 * 1024;

    /// <summary>Whether a request may carry a file: WebDAV, vault uploads and contents, and backup uploads.</summary>
    /// <param name="request">The request.</param>
    public static bool AllowsFile(HttpRequest request)
    {
        var path = request.Path;
        return path.StartsWithSegments("/webdav", StringComparison.OrdinalIgnoreCase)
            || (path.StartsWithSegments("/api/vault/files", StringComparison.OrdinalIgnoreCase) && path.Value!.EndsWith("/content", StringComparison.OrdinalIgnoreCase))
            || path.Equals("/api/admin/files", StringComparison.OrdinalIgnoreCase)
            || path.Equals("/api/admin/backups/upload", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Applies the small limit to every request that does not carry a file.</summary>
    /// <param name="app">The application.</param>
    public static IApplicationBuilder UseKeePortBodyLimits(this IApplicationBuilder app)
        => app.Use(/* Lowers the limit before anything reads the body.
            * <param name="context">The current request.</param>
            * <param name="next">The rest of the pipeline.</param>
            */ async (context, next) =>
        {
            if (!AllowsFile(context.Request) && context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
            {
                limit.MaxRequestBodySize = SmallBody;
            }
            await next();
        });
}
