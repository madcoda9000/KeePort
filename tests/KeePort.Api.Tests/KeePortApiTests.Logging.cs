using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using KeePort.Api.Logging;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace KeePort.Api.Tests;

/// <summary>What KeePort writes to the container log: the start summary, the first-run notice and audit events.</summary>
public partial class KeePortApiTests
{
    /// <summary>
    /// The first start shows the setup notice with the token as the last start message, a wrong token is logged without
    /// the token typed, the completed setup says that the token is no longer valid, and sign-ins appear with user and
    /// IP address. Passwords and session tokens never reach the log.
    /// </summary>
    [Fact]
    public async Task ContainerLogShowsSetupAndSignInsWithoutSecrets()
    {
        var capture = new CapturingLoggerProvider();
        using var factory = WithLogCapture(capture);
        using var client = factory.CreateClient();
        await client.GetAsync("/api/health");
        var token = ReadSetupToken();

        await WaitForAsync(/* The notice follows "ready". */ () => capture.Contains("setup token: " + token));
        Assert.Contains(capture.Messages, /* The summary starts with the version. */ m => m.Category == LogAreas.Start && m.Text.StartsWith("KeePort ", StringComparison.Ordinal) && m.Text.Contains("starting", StringComparison.Ordinal));
        var ready = capture.IndexOf("KeePort is ready.");
        var notice = capture.IndexOf("setup token: " + token);
        Assert.True(ready >= 0 && notice > ready, "the setup notice comes after the start summary");

        using var wrong = await client.PostAsJsonAsync($"{AdminAuthPath}/setup", new { setupToken = "wrong-token-123", username = "admin", password = AdminPassword, email = AdminEmail });
        Assert.Equal(HttpStatusCode.Forbidden, wrong.StatusCode);
        Assert.Contains(capture.Messages, /* The failed attempt, as a warning. */ m => m.Level == LogLevel.Warning && m.Text.StartsWith("SetupFailed: by admin, session Admin console, Wrong setup token", StringComparison.Ordinal));
        Assert.False(capture.Contains("wrong-token-123"), "the typed token is not logged");

        using var setup = await client.PostAsJsonAsync($"{AdminAuthPath}/setup", new { setupToken = token, username = "admin", password = AdminPassword, email = AdminEmail });
        setup.EnsureSuccessStatusCode();
        var csrf = (await setup.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("csrfToken").GetString()!;
        Assert.True(capture.Contains("First administrator admin created; the setup token is no longer valid."));
        Assert.False(StartupReport.WriteSetupNotice(
            factory.Services.GetRequiredService<KeePort.Api.Data.KeePortDb>(),
            factory.Services.GetRequiredService<KeePort.Api.Services.ServerInfo>(),
            Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance), "no notice once the administrator exists");

        using var vault = factory.CreateClient();
        using var failed = await vault.PostAsJsonAsync("/api/auth/login", new { username = "admin", password = "Wrong passphrase 456" });
        Assert.Equal(HttpStatusCode.Unauthorized, failed.StatusCode);
        // The test server has no client address, so the ", from <IP>" at the end is missing here.
        Assert.Contains(capture.Messages, /* fail2ban can match this line. */ m => m.Category == "KeePort.Log.Auth" && m.Level == LogLevel.Warning &&
            m.Text.StartsWith("LoginFailed: by admin, session ", StringComparison.Ordinal));
        using var signIn = await vault.PostAsJsonAsync($"{AdminAuthPath}/login", new { username = "admin", password = AdminPassword });
        signIn.EnsureSuccessStatusCode();
        Assert.Contains(capture.Messages, /* The successful sign-in. */ m => m.Level == LogLevel.Information && m.Text.StartsWith("LoginSucceeded: by admin, session ", StringComparison.Ordinal));

        var cookies = signIn.Headers.TryGetValues("Set-Cookie", out var values) ? values.ToList() : [];
        var all = string.Join("\n", capture.Messages.Select(/* Text. */ m => m.Text));
        Assert.DoesNotContain(AdminPassword, all, StringComparison.Ordinal);
        Assert.DoesNotContain("Wrong passphrase 456", all, StringComparison.Ordinal);
        Assert.DoesNotContain(csrf, all, StringComparison.Ordinal);
        Assert.DoesNotContain(AdminEmail, all, StringComparison.Ordinal);
        foreach (var cookie in cookies)
        {
            var value = cookie.Split(';')[0].Split('=', 2)[1];
            if (value.Length > 8)
            {
                Assert.DoesNotContain(value, all, StringComparison.Ordinal);
            }
        }
    }

    /// <summary>The setup notice repeats while no administrator exists and stops once one does.</summary>
    [Fact]
    public async Task SetupNoticeRepeatsUntilTheAdministratorExists()
    {
        var capture = new CapturingLoggerProvider();
        using var factory = WithLogCapture(capture, reminderSeconds: 1);
        using var client = factory.CreateClient();
        await client.GetAsync("/api/health");
        var token = ReadSetupToken();
        await WaitForAsync(/* Start notice plus at least one reminder. */ () => capture.Count("setup token: " + token) >= 2);

        await SetupAdminAsync(client);
        var after = capture.Count("setup token: " + token);
        await Task.Delay(TimeSpan.FromSeconds(2.5));
        Assert.True(capture.Count("setup token: " + token) <= after + 1, "at most a reminder that was already running");
        var settled = capture.Count("setup token: " + token);
        await Task.Delay(TimeSpan.FromSeconds(1.5));
        Assert.Equal(settled, capture.Count("setup token: " + token));
    }

    /// <summary>The image default in docker-compose.yml is the version of this release, so updates pull the right image.</summary>
    [Fact]
    public void ComposeFileUsesTheReleaseVersion()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "docker-compose.yml")))
        {
            root = root.Parent;
        }
        Assert.NotNull(root);
        var csproj = File.ReadAllText(Path.Combine(root.FullName, "src", "KeePort.Api", "KeePort.Api.csproj"));
        var version = System.Text.RegularExpressions.Regex.Match(csproj, "<Version>([^<]+)</Version>").Groups[1].Value;
        var compose = File.ReadAllText(Path.Combine(root.FullName, "docker-compose.yml"));
        Assert.Contains("${KEEPORT_VERSION:-" + version + "}", compose, StringComparison.Ordinal);
    }

    /// <summary>Starts a second host on the same data folder whose log messages are captured.</summary>
    /// <param name="capture">Receives the messages.</param>
    /// <param name="reminderSeconds">The interval of the setup reminder, or null for the default.</param>
    private WebApplicationFactory<Program> WithLogCapture(CapturingLoggerProvider capture, int? reminderSeconds = null)
        => _factory.WithWebHostBuilder(/* Adds the capturing logger after KeePort set up its own. */ builder =>
        {
            if (reminderSeconds is { } seconds)
            {
                builder.UseSetting("KeePort:SetupReminderSeconds", seconds.ToString(System.Globalization.CultureInfo.InvariantCulture));
            }
            builder.ConfigureTestServices(/* Registers the capturing provider. */ services => services.AddSingleton<ILoggerProvider>(capture));
        });

    /// <summary>Waits up to ten seconds for a condition.</summary>
    /// <param name="condition">The condition.</param>
    private static async Task WaitForAsync(Func<bool> condition)
    {
        for (var i = 0; i < 100 && !condition(); i++)
        {
            await Task.Delay(100);
        }
        Assert.True(condition(), "the expected log message did not appear");
    }

    /// <summary>One captured log message.</summary>
    /// <param name="Category">The logger category.</param>
    /// <param name="Level">The level.</param>
    /// <param name="Text">The formatted message.</param>
    private sealed record CapturedMessage(string Category, LogLevel Level, string Text);

    /// <summary>Collects every log message of a test host.</summary>
    private sealed class CapturingLoggerProvider : ILoggerProvider
    {
        private readonly ConcurrentQueue<CapturedMessage> _messages = new();

        /// <summary>The messages in the order they were written.</summary>
        public IReadOnlyList<CapturedMessage> Messages => _messages.ToArray();

        /// <summary>Whether a message contains a text.</summary>
        /// <param name="text">The text.</param>
        public bool Contains(string text) => Messages.Any(/* Match. */ m => m.Text.Contains(text, StringComparison.Ordinal));

        /// <summary>How many messages contain a text.</summary>
        /// <param name="text">The text.</param>
        public int Count(string text) => Messages.Count(/* Match. */ m => m.Text.Contains(text, StringComparison.Ordinal));

        /// <summary>The position of the first message that contains a text, or -1.</summary>
        /// <param name="text">The text.</param>
        public int IndexOf(string text)
        {
            var messages = Messages;
            for (var i = 0; i < messages.Count; i++)
            {
                if (messages[i].Text.Contains(text, StringComparison.Ordinal))
                {
                    return i;
                }
            }
            return -1;
        }

        /// <summary>Creates a logger that adds to this provider.</summary>
        /// <param name="categoryName">The category.</param>
        public ILogger CreateLogger(string categoryName) => new CapturingLogger(categoryName, _messages);

        /// <summary>Nothing to release.</summary>
        public void Dispose()
        {
        }
    }

    /// <summary>A logger that adds every message to a queue.</summary>
    /// <param name="category">The category.</param>
    /// <param name="messages">The queue.</param>
    private sealed class CapturingLogger(string category, ConcurrentQueue<CapturedMessage> messages) : ILogger
    {
        /// <summary>Scopes are not captured.</summary>
        /// <typeparam name="TState">The scope state type.</typeparam>
        /// <param name="state">The scope state.</param>
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        /// <summary>Every level is captured that the host's filters let through.</summary>
        /// <param name="logLevel">The level.</param>
        public bool IsEnabled(LogLevel logLevel) => true;

        /// <summary>Adds the formatted message.</summary>
        /// <typeparam name="TState">The state type.</typeparam>
        /// <param name="logLevel">The level.</param>
        /// <param name="eventId">The event ID.</param>
        /// <param name="state">The state.</param>
        /// <param name="exception">An exception, if any.</param>
        /// <param name="formatter">Formats the message.</param>
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            => messages.Enqueue(new CapturedMessage(category, logLevel, formatter(state, exception)));
    }
}
