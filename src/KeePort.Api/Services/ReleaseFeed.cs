using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace KeePort.Api.Services;

/// <summary>A KeePort release version such as 0.28.1, compared numerically part by part.</summary>
/// <param name="Major">The major version.</param>
/// <param name="Minor">The minor version.</param>
/// <param name="Patch">The patch version.</param>
public sealed partial record ReleaseVersion(int Major, int Minor, int Patch) : IComparable<ReleaseVersion>
{
    /// <summary>Reads "0.28.1" or a release tag "v0.28.1"; anything else, including pre-release suffixes, is rejected.</summary>
    /// <param name="text">The version or tag.</param>
    /// <param name="version">The parsed version, or null.</param>
    /// <returns>Whether the text is a plain release version.</returns>
    public static bool TryParse(string? text, out ReleaseVersion? version)
    {
        version = null;
        if (text is null)
        {
            return false;
        }
        var match = VersionPattern().Match(text);
        if (!match.Success
            || !int.TryParse(match.Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var major)
            || !int.TryParse(match.Groups[2].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var minor)
            || !int.TryParse(match.Groups[3].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var patch))
        {
            return false;
        }
        version = new ReleaseVersion(major, minor, patch);
        return true;
    }

    /// <summary>Orders versions by major, then minor, then patch.</summary>
    /// <param name="other">The version to compare with.</param>
    public int CompareTo(ReleaseVersion? other)
    {
        if (other is null)
        {
            return 1;
        }
        var major = Major.CompareTo(other.Major);
        if (major != 0)
        {
            return major;
        }
        var minor = Minor.CompareTo(other.Minor);
        return minor != 0 ? minor : Patch.CompareTo(other.Patch);
    }

    /// <summary>Formats the version as "0.28.1".</summary>
    public override string ToString() => string.Create(CultureInfo.InvariantCulture, $"{Major}.{Minor}.{Patch}");

    /// <summary>Matches "1.2.3" or "v1.2.3" with at most five digits per part.</summary>
    [GeneratedRegex(@"^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})$", RegexOptions.CultureInvariant)]
    private static partial Regex VersionPattern();
}

/// <summary>One published release as KeePort keeps it: version, whether it fixes security problems, and when it appeared.</summary>
/// <param name="Version">The release version, e.g. "0.29.0".</param>
/// <param name="Security">Whether the release notes have a "### Security" section.</param>
/// <param name="PublishedAt">When the release was published, if GitHub said so.</param>
public sealed record KnownRelease(string Version, bool Security, DateTimeOffset? PublishedAt);

/// <summary>What is newer than the running version.</summary>
/// <param name="Latest">The newest release version.</param>
/// <param name="NewerCount">How many releases are newer than the running version.</param>
/// <param name="Security">Whether at least one of the newer releases fixes security problems.</param>
/// <param name="PublishedAt">When the newest release was published.</param>
/// <param name="ReleaseUrl">The release page of the newest version, built from a fixed base address.</param>
public sealed record AvailableUpdate(string Latest, int NewerCount, bool Security, DateTimeOffset? PublishedAt, string ReleaseUrl);

/// <summary>
/// Reads the release list of GitHub's API and decides whether a newer KeePort version exists. Only plain release tags
/// count (no drafts, pre-releases or other tags), and nothing from the release notes is kept except whether they have a
/// Security section, so no outside text reaches the user interface.
/// </summary>
public static class ReleaseFeed
{
    /// <summary>The repository whose releases are checked.</summary>
    public const string Repository = "madcoda9000/KeePort";

    /// <summary>The GitHub API address of the release list.</summary>
    public const string ApiUrl = "https://api.github.com/repos/" + Repository + "/releases?per_page=30";

    /// <summary>Builds the release page of a version; the address never comes from the API response.</summary>
    /// <param name="version">The release version.</param>
    public static string ReleaseUrl(ReleaseVersion version) => $"https://github.com/{Repository}/releases/tag/v{version}";

    /// <summary>Reads the releases from a GitHub API response, newest first; drafts, pre-releases and other tags are left out.</summary>
    /// <param name="json">The response body, a JSON array of releases.</param>
    /// <exception cref="JsonException">The body is not the expected JSON array.</exception>
    public static List<KnownRelease> Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        if (document.RootElement.ValueKind != JsonValueKind.Array)
        {
            throw new JsonException("The release list is not a JSON array.");
        }
        var releases = new List<(ReleaseVersion Version, KnownRelease Release)>();
        foreach (var item in document.RootElement.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object
                || IsTrue(item, "draft") || IsTrue(item, "prerelease")
                || !item.TryGetProperty("tag_name", out var tag) || tag.ValueKind != JsonValueKind.String
                || !tag.GetString()!.StartsWith('v')
                || !ReleaseVersion.TryParse(tag.GetString(), out var version))
            {
                continue;
            }
            var body = item.TryGetProperty("body", out var text) && text.ValueKind == JsonValueKind.String ? text.GetString() : null;
            DateTimeOffset? published = item.TryGetProperty("published_at", out var date) && date.ValueKind == JsonValueKind.String
                && DateTimeOffset.TryParse(date.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsed)
                ? parsed
                : null;
            releases.Add((version!, new KnownRelease(version!.ToString(), HasSecuritySection(body), published)));
        }
        return releases
            .GroupBy(/* One entry per version. */ r => r.Version)
            .Select(/* Keeps the first entry of a version. */ g => g.First())
            .OrderByDescending(/* Newest first. */ r => r.Version)
            .Select(/* Drops the parsed version. */ r => r.Release)
            .ToList();
    }

    /// <summary>Works out which update is available for the running version, or null when it is up to date.</summary>
    /// <param name="releases">The known releases.</param>
    /// <param name="current">The running version.</param>
    public static AvailableUpdate? Evaluate(IEnumerable<KnownRelease> releases, ReleaseVersion current)
    {
        var newer = releases
            .Select(/* Pairs each release with its parsed version. */ r => (Release: r, Version: ReleaseVersion.TryParse(r.Version, out var v) ? v : null))
            .Where(/* Only valid versions above the running one. */ r => r.Version is not null && r.Version.CompareTo(current) > 0)
            .OrderByDescending(/* Newest first. */ r => r.Version)
            .ToList();
        if (newer.Count == 0)
        {
            return null;
        }
        var latest = newer[0];
        return new AvailableUpdate(latest.Version!.ToString(), newer.Count, newer.Any(/* Any security fix. */ r => r.Release.Security),
            latest.Release.PublishedAt, ReleaseUrl(latest.Version));
    }

    /// <summary>Tells whether release notes contain a "### Security" heading, as the changelog uses for security fixes.</summary>
    /// <param name="body">The release notes in Markdown.</param>
    public static bool HasSecuritySection(string? body)
        => body is not null && body.Split('\n').Any(/* A Security heading line. */ line => line.TrimEnd('\r').Trim().Equals("### Security", StringComparison.OrdinalIgnoreCase));

    /// <summary>Reads a boolean property that is true only when present and true.</summary>
    /// <param name="item">The JSON object.</param>
    /// <param name="name">The property name.</param>
    private static bool IsTrue(JsonElement item, string name)
        => item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.True;
}
