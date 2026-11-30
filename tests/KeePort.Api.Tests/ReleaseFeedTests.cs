using System.Net;
using System.Text;
using KeePort.Api.Services;

namespace KeePort.Api.Tests;

public class ReleaseFeedTests
{
    /// <summary>A hand-written release list in the shape of GitHub's API: releases, a draft, a pre-release and other tags.</summary>
    internal const string SampleJson = """
        [
          { "tag_name": "v99.1.0", "draft": true, "prerelease": false, "body": "### Security\n- draft", "published_at": "2099-01-05T10:00:00Z" },
          { "tag_name": "v99.0.0-rc.1", "draft": false, "prerelease": true, "body": "", "published_at": "2099-01-04T10:00:00Z" },
          { "tag_name": "nightly", "draft": false, "prerelease": false, "body": "", "published_at": "2099-01-03T10:00:00Z" },
          { "tag_name": "v98.10.0", "draft": false, "prerelease": false, "body": "### Fixed\n\n- something", "published_at": "2099-01-02T10:00:00Z" },
          { "tag_name": "v98.9.0", "draft": false, "prerelease": false, "body": "## Changes\r\n\r\n### Security\r\n\r\n- a fix", "published_at": "2099-01-01T10:00:00Z" },
          { "tag_name": "v0.1.0", "draft": false, "prerelease": false, "body": null, "published_at": null }
        ]
        """;

    /// <summary>Verifies that versions compare part by part as numbers, so 0.28.10 is newer than 0.28.9.</summary>
    [Fact]
    public void Versions_Compare_As_Numbers()
    {
        Assert.True(ReleaseVersion.TryParse("v0.28.10", out var ten));
        Assert.True(ReleaseVersion.TryParse("0.28.9", out var nine));
        Assert.True(ten!.CompareTo(nine) > 0);
        Assert.True(new ReleaseVersion(1, 0, 0).CompareTo(new ReleaseVersion(0, 99, 99)) > 0);
        Assert.Equal("0.28.10", ten.ToString());
        Assert.False(ReleaseVersion.TryParse("0.29.0-beta", out _));
        Assert.False(ReleaseVersion.TryParse("1.2", out _));
        Assert.False(ReleaseVersion.TryParse(null, out _));
    }

    /// <summary>Verifies that drafts, pre-releases and other tags are ignored and the Security heading is recognized.</summary>
    [Fact]
    public void Parse_Keeps_Only_Releases_And_Their_Security_Flag()
    {
        var releases = ReleaseFeed.Parse(SampleJson);
        Assert.Equal(new[] { "98.10.0", "98.9.0", "0.1.0" }, releases.Select(/* The version. */ r => r.Version));
        Assert.False(releases[0].Security);
        Assert.True(releases[1].Security);
        Assert.Equal(new DateTimeOffset(2099, 1, 2, 10, 0, 0, TimeSpan.Zero), releases[0].PublishedAt);
        Assert.Null(releases[2].PublishedAt);
        Assert.Throws<System.Text.Json.JsonException>(/* An object instead of a list. */ () => ReleaseFeed.Parse("{}"));
    }

    /// <summary>Verifies the newest version, the count of newer releases, the security flag and the fixed release address.</summary>
    [Fact]
    public void Evaluate_Reports_The_Newest_Release_And_Security_Fixes_In_Between()
    {
        var releases = ReleaseFeed.Parse(SampleJson);
        var update = ReleaseFeed.Evaluate(releases, new ReleaseVersion(0, 28, 1));
        Assert.NotNull(update);
        Assert.Equal("98.10.0", update.Latest);
        Assert.Equal(2, update.NewerCount);
        Assert.True(update.Security);
        Assert.Equal("https://github.com/madcoda9000/KeePort/releases/tag/v98.10.0", update.ReleaseUrl);

        var onlyNewest = ReleaseFeed.Evaluate(releases, new ReleaseVersion(98, 9, 0));
        Assert.NotNull(onlyNewest);
        Assert.Equal(1, onlyNewest.NewerCount);
        Assert.False(onlyNewest.Security);

        Assert.Null(ReleaseFeed.Evaluate(releases, new ReleaseVersion(98, 10, 0)));
        Assert.Null(ReleaseFeed.Evaluate(releases, new ReleaseVersion(100, 0, 0)));
    }

    /// <summary>Verifies the request: no version in the User-Agent, the ETag is sent, 304 and oversized answers are handled.</summary>
    [Fact]
    public async Task GitHub_Feed_Sends_The_ETag_And_Limits_The_Answer()
    {
        var handler = new RecordingHandler(/* Answers 304 when the ETag matches, else the sample list. */ request =>
            request.Headers.IfNoneMatch.ToString() == "\"abc\""
                ? new HttpResponseMessage(HttpStatusCode.NotModified)
                : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(SampleJson), Headers = { ETag = new("\"abc\"") } });
        using var feed = new GitHubUpdateFeed(handler);

        var first = await feed.FetchAsync(null, CancellationToken.None);
        Assert.False(first.NotModified);
        Assert.Equal("\"abc\"", first.ETag);
        Assert.Equal(SampleJson, first.Body);
        Assert.Equal(ReleaseFeed.ApiUrl, handler.Requests[0].RequestUri!.ToString());
        Assert.Equal("KeePort-update-check/1", handler.Requests[0].Headers.UserAgent.ToString());

        var second = await feed.FetchAsync("\"abc\"", CancellationToken.None);
        Assert.True(second.NotModified);

        using var bigFeed = new GitHubUpdateFeed(new RecordingHandler(/* An answer over the size limit. */ _ =>
            new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(new string('x', GitHubUpdateFeed.MaxBytes + 1), Encoding.UTF8) }));
        await Assert.ThrowsAsync<HttpRequestException>(/* Refused. */ () => bigFeed.FetchAsync(null, CancellationToken.None));

        using var errorFeed = new GitHubUpdateFeed(new RecordingHandler(/* GitHub's rate limit. */ _ => new HttpResponseMessage(HttpStatusCode.Forbidden)));
        await Assert.ThrowsAsync<HttpRequestException>(/* Reported as an error. */ () => errorFeed.FetchAsync(null, CancellationToken.None));
    }

    /// <summary>A handler that records requests and answers with a given function.</summary>
    /// <param name="answer">Builds the answer for a request.</param>
    private sealed class RecordingHandler(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler
    {
        /// <summary>The requests sent so far.</summary>
        public List<HttpRequestMessage> Requests { get; } = [];

        /// <summary>Records the request and returns the prepared answer.</summary>
        /// <param name="request">The request.</param>
        /// <param name="cancellationToken">A token that cancels the request.</param>
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            return Task.FromResult(answer(request));
        }
    }
}
