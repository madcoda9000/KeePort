using Microsoft.Extensions.Logging.Console;

namespace KeePort.Api.Logging;

/// <summary>Sets up the container log: one line per message and the level from KEEPORT_LOG_LEVEL.</summary>
public static class LogSetup
{
    /// <summary>The configuration key behind KEEPORT_LOG_LEVEL.</summary>
    public const string LevelKey = "KeePort:LogLevel";

    /// <summary>Replaces the default console output with <see cref="KeePortConsoleFormatter"/> and applies the level.</summary>
    /// <param name="builder">The app builder.</param>
    /// <exception cref="InvalidOperationException">KEEPORT_LOG_LEVEL has an unknown value.</exception>
    public static void Configure(WebApplicationBuilder builder)
    {
        var level = ReadLevel(builder.Configuration[LevelKey]);
        builder.Configuration["Logging:LogLevel:Default"] = level.ToString();
        builder.Logging.ClearProviders();
        builder.Logging.AddConsole(/* Selects the KeePort line format. */ options => options.FormatterName = KeePortConsoleFormatter.FormatterName)
            .AddConsoleFormatter<KeePortConsoleFormatter, ConsoleFormatterOptions>();
    }

    /// <summary>Reads the level for KeePort's own messages.</summary>
    /// <param name="value">The value of KEEPORT_LOG_LEVEL: debug, info (default), warning or error.</param>
    /// <returns>The level.</returns>
    /// <exception cref="InvalidOperationException">The value is not one of the known levels.</exception>
    public static LogLevel ReadLevel(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        null or "" or "info" or "information" => LogLevel.Information,
        "debug" => LogLevel.Debug,
        "warning" or "warn" => LogLevel.Warning,
        "error" => LogLevel.Error,
        _ => throw new InvalidOperationException($"KEEPORT_LOG_LEVEL must be debug, info, warning or error, not '{value}'.")
    };
}
