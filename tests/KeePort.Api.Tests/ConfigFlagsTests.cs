using KeePort.Api.Security;
using Microsoft.Extensions.Configuration;

namespace KeePort.Api.Tests;

public class ConfigFlagsTests
{
    /// <summary>Builds a configuration containing only the cookie setting.</summary>
    /// <param name="value">The raw value of KeePort:CookieSecure, or null to leave it unset.</param>
    private static IConfiguration Config(string? value)
        => new ConfigurationBuilder()
            .AddInMemoryCollection(value is null ? [] : [new KeyValuePair<string, string?>("KeePort:CookieSecure", value)])
            .Build();

    /// <summary>Verifies the accepted on/off spellings, including values typed into .env files on a NAS.</summary>
    [Theory]
    [InlineData("true", true)]
    [InlineData("TRUE", true)]
    [InlineData("yes", true)]
    [InlineData(" on ", true)]
    [InlineData("1", true)]
    [InlineData("false", false)]
    [InlineData("No", false)]
    [InlineData("off", false)]
    [InlineData("0", false)]
    public void Accepts_Common_On_Off_Values(string value, bool expected)
        => Assert.Equal(expected, ConfigFlags.CookieSecure(Config(value)));

    /// <summary>Verifies that a missing or empty value keeps secure cookies on.</summary>
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("  ")]
    public void Missing_Value_Defaults_To_Secure(string? value)
        => Assert.True(ConfigFlags.CookieSecure(Config(value)));

    /// <summary>Verifies that an unknown value names the .env variable instead of failing with a stack trace only.</summary>
    [Fact]
    public void Rejects_Unknown_Value_With_Clear_Message()
    {
        var error = Assert.Throws<InvalidOperationException>(/* Reads an unsupported value. */ () => ConfigFlags.CookieSecure(Config("maybe")));
        Assert.Contains("KEEPORT_COOKIE_SECURE", error.Message);
        Assert.Contains("'maybe'", error.Message);
    }

    /// <summary>Without an admin port KeePort does not start, and the message says how to set one.</summary>
    [Fact]
    public void AdminPortIsRequired()
    {
        var missing = AdminPortCheck.Problem([]);
        Assert.NotNull(missing);
        Assert.Contains("no admin port is set", missing, StringComparison.Ordinal);
        Assert.Contains("KeePort__AdminPorts__0", missing, StringComparison.Ordinal);
        Assert.Contains("not a valid port", AdminPortCheck.Problem([70000]), StringComparison.Ordinal);
        Assert.Null(AdminPortCheck.Problem([8081]));
    }

    /// <summary>Only WebDAV, vault contents and uploads may carry large bodies; everything else gets the small limit.</summary>
    [Theory]
    [InlineData("/webdav/family.kdbx", true)]
    [InlineData("/api/vault/files/abc/content", true)]
    [InlineData("/api/admin/files", true)]
    [InlineData("/api/admin/backups/upload", true)]
    [InlineData("/api/auth/login", false)]
    [InlineData("/api/admin/auth/setup", false)]
    [InlineData("/api/vault/files/abc", false)]
    [InlineData("/api/shares", false)]
    public void Large_Bodies_Only_Where_Files_Are_Uploaded(string path, bool allowed)
    {
        var context = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        context.Request.Path = path;
        Assert.Equal(allowed, RequestBodyLimits.AllowsFile(context.Request));
    }
}
