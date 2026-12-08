namespace KeePort.Api.Security;

/// <summary>
/// Checks that the admin console has its own port. Without one, the admin console, its sign-in and the first-run
/// setup would answer on the web vault's port, which is usually published through a reverse proxy.
/// </summary>
public static class AdminPortCheck
{
    /// <summary>Describes what is wrong with the admin ports, or returns null when they are fine.</summary>
    /// <param name="adminPorts">The ports from KeePort:AdminPorts (KeePort__AdminPorts__0 …).</param>
    /// <returns>A message for the container log, or null.</returns>
    public static string? Problem(IReadOnlyList<int> adminPorts)
    {
        if (adminPorts.Count == 0)
        {
            return "no admin port is set. The admin console needs its own port, so it is never reachable through the web vault's port. " +
                "docker-compose.yml sets it (KeePort__AdminPorts__0: \"8081\"); check that you use the docker-compose.yml of the release. " +
                "Without it, add -e KeePort__AdminPorts__0=8081 -e ASPNETCORE_URLS=\"http://+:8080;http://+:8081\" and publish port 8081 " +
                "only in your local network (DEPLOYMENT.md, \"Who can reach the admin console?\").";
        }
        foreach (var port in adminPorts)
        {
            // Port 0 is only used by the test server, which has no real ports.
            if (port is < 0 or > 65535)
            {
                return $"the admin port {port} is not a valid port. Set KeePort__AdminPorts__0 to a port between 1 and 65535, e.g. 8081.";
            }
        }
        return null;
    }
}
