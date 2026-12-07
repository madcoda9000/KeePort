using System.Security.Cryptography;
using KeePort.Api.Data;
using KeePort.Api.Endpoints;
using KeePort.Api.Security;

namespace KeePort.Api.Logging;

/// <summary>
/// Catches errors that no endpoint handled, writes them with a short error ID to the container log and answers with the
/// same ID, so a message in the browser can be found in the log.
/// </summary>
public static class ErrorLogging
{
    /// <summary>The error code of the answer.</summary>
    public const string Code = "server_error";

    /// <summary>The English message of the answer; the frontends translate it by its pattern.</summary>
    /// <param name="id">The error ID.</param>
    /// <returns>The message.</returns>
    public static string Message(string id) => $"Something went wrong on the server. Error ID {id} is in the container log.";

    /// <summary>Adds the middleware; it belongs before everything that can fail.</summary>
    /// <param name="app">The app.</param>
    /// <returns>The app, for chaining.</returns>
    public static IApplicationBuilder UseKeePortErrorLog(this IApplicationBuilder app)
    {
        var logger = app.ApplicationServices.GetRequiredService<ILoggerFactory>().CreateLogger(LogAreas.Error);
        // Runs the request and turns an unhandled error into a logged error with an ID.
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="next">The next middleware in the request pipeline.</param>
        return app.Use(async (context, next) =>
        {
            try
            {
                await next();
            }
            catch (Exception ex) when (!context.RequestAborted.IsCancellationRequested)
            {
                var id = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(4));
                logger.LogError(ex, "Error {ErrorId} in {Method} {Path}", id, LogText.Clean(context.Request.Method), PathForLog(context.Request.Path.Value));
                if (context.Response.HasStarted)
                {
                    throw;
                }
                context.Response.Clear();
                context.Response.StatusCode = StatusCodes.Status500InternalServerError;
                await context.Response.WriteAsJsonAsync(new ErrorResponse(Code, Message(id)));
            }
        });
    }

    /// <summary>
    /// The request path for the log, without the query string. The IDs of secret links are left out, since whoever has
    /// one can open the secret.
    /// </summary>
    /// <param name="path">The request path.</param>
    /// <returns>The path as it may appear in the log.</returns>
    public static string PathForLog(string? path)
    {
        var value = path ?? "/";
        if (value.StartsWith("/s/", StringComparison.OrdinalIgnoreCase))
        {
            return "/s/…";
        }
        if (value.StartsWith(ShareEndpoints.PublicApiPath + "/", StringComparison.OrdinalIgnoreCase))
        {
            return ShareEndpoints.PublicApiPath + "/…";
        }
        return LogText.Clean(value)!;
    }
}
