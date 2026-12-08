using KeePort.Api.Services;

namespace KeePort.Api.Data;

/// <summary>
/// The data folder was used by a newer KeePort whose database layout this version does not know, for example after
/// going back to an older image. KeePort stops instead of running on data it may damage.
/// </summary>
public sealed class DataTooNewException : Exception
{
    /// <summary>Creates the exception with a message for the container log.</summary>
    /// <param name="dataDir">The data folder.</param>
    /// <param name="storedSchema">The layout version of the data.</param>
    /// <param name="storedVersion">The KeePort version that last started on the data, if known.</param>
    public DataTooNewException(string dataDir, int storedSchema, string? storedVersion)
        : base(BuildMessage(dataDir, storedSchema, storedVersion))
    {
        StoredSchema = storedSchema;
        StoredVersion = storedVersion;
    }

    /// <summary>The layout version of the data.</summary>
    public int StoredSchema { get; }

    /// <summary>The KeePort version that last started on the data, if known.</summary>
    public string? StoredVersion { get; }

    /// <summary>Builds the message: what happened and what to do, without changing anything.</summary>
    /// <param name="dataDir">The data folder.</param>
    /// <param name="storedSchema">The layout version of the data.</param>
    /// <param name="storedVersion">The KeePort version that last started on the data, if known.</param>
    private static string BuildMessage(string dataDir, int storedSchema, string? storedVersion)
    {
        var newer = storedVersion is null ? "a newer KeePort" : $"KeePort {storedVersion}";
        var image = storedVersion is null ? "the newer version" : $"KeePort {storedVersion} or newer";
        return $"The data in {dataDir} was last used by {newer} (database version {storedSchema}); this is KeePort {ServerInfo.CurrentVersion} " +
            $"(database version {KeePortDb.SchemaVersion}). Going back to an older version is not possible. Nothing was changed. " +
            $"Start {image} again (KEEPORT_VERSION in .env), or restore a backup made with this version into an empty data folder.";
    }
}
