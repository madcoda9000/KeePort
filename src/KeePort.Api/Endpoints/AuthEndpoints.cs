using KeePort.Api.Data;
using KeePort.Api.Logging;
using KeePort.Api.Security;
using KeePort.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

namespace KeePort.Api.Endpoints;

public static class AuthEndpoints
{
    public const string CredentialRateLimitPolicy = "auth-credentials";

    /// <summary>How many of their own sign-in attempts a user sees in the profile.</summary>
    public const int SignInListLimit = 20;

    /// <summary>Registers separate admin and vault authentication routes, plus setup and user preferences.</summary>
    /// <param name="app">The endpoint route builder on which to register the routes.</param>
    public static void MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var admin = app.MapGroup(SessionService.AdminApiPath + "/auth");
        var vault = app.MapGroup("/api/auth");
        MapAccountEndpoints(admin, UserRole.Admin);
        MapAccountEndpoints(vault, UserRole.User);

        // Reports whether initial admin setup is still needed and whether any users exist.
        // <param name="db">The SQLite store for KeePort metadata.</param>
        admin.MapGet("/setup-status", (KeePortDb db) =>
        {
            var hasAdmin = db.HasAdmin();
            var hasUsers = db.ListUsers().Count > 0;
            var setupToken = db.GetSetupToken();
            return Results.Ok(new SetupStatusResponse(RequiresSetup: !hasAdmin && setupToken is not null, HasUsers: hasUsers));
        });

        // Validates the one-time setup token and creates the first administrator account.
        // <param name="request">The one-time token and first administrator's account details.</param>
        // <param name="db">The SQLite store for KeePort metadata.</param>
        // <param name="hasher">The service for hashing and verifying passwords.</param>
        // <param name="sessions">The service for managing sessions, cookies, and CSRF tokens.</param>
        // <param name="configuration">The configuration used to select the session cookie security options.</param>
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="audit">The audit log that records the completed setup and wrong tokens.</param>
        // <param name="loggers">Creates the setup logger for the container log.</param>
        admin.MapPost("/setup", (SetupRequest request, KeePortDb db, PasswordHasher hasher, SessionService sessions, IConfiguration configuration, HttpContext context, AuditLog audit, ILoggerFactory loggers) =>
        {
            if (db.HasAdmin())
            {
                return Results.Json(new ErrorResponse("setup_closed", "Initial setup has already been completed."), statusCode: StatusCodes.Status409Conflict);
            }

            var expectedToken = db.GetSetupToken();
            if (string.IsNullOrEmpty(expectedToken) || !FixedTimeEquals(expectedToken, request.SetupToken))
            {
                audit.Record(context, AuditActions.SetupFailed, success: false, actorName: request.Username, targetType: "session", targetName: "Admin console", details: "Wrong setup token");
                return Results.Json(new ErrorResponse("invalid_setup_token", "Setup token is invalid."), statusCode: StatusCodes.Status403Forbidden);
            }

            var usernameError = PasswordPolicy.ValidateUsername(request.Username);
            if (usernameError is not null)
            {
                return Results.Json(new ErrorResponse("invalid_username", usernameError), statusCode: StatusCodes.Status400BadRequest);
            }
            var passwordError = PasswordPolicy.Validate(request.Password, request.Username);
            if (passwordError is not null)
            {
                return Results.Json(new ErrorResponse("invalid_password", passwordError), statusCode: StatusCodes.Status400BadRequest);
            }
            var email = EmailAddress.Normalize(request.Email);
            if (email is null)
            {
                return Results.Json(new ErrorResponse("invalid_email", "Enter a valid email address."), statusCode: StatusCodes.Status400BadRequest);
            }
            if (db.GetUserByUsername(request.Username.Trim()) is not null)
            {
                return Results.Json(new ErrorResponse("username_taken", "Username is already in use."), statusCode: StatusCodes.Status409Conflict);
            }

            var now = DateTimeOffset.UtcNow;
            var user = new UserRecord
            {
                Id = Guid.NewGuid().ToString("N"),
                Username = request.Username.Trim(),
                Email = email,
                PasswordHash = hasher.Hash(request.Password),
                Role = UserRole.Admin,
                Disabled = false,
                CreatedAt = now
            };
            db.CreateUser(user);
            db.ClearSetupToken();
            audit.Record(context, AuditActions.SetupCompleted, actor: user, targetType: "user", targetId: user.Id, targetName: user.Username);
            loggers.CreateLogger(LogAreas.Setup).LogWarning("First administrator {Username} created; the setup token is no longer valid.", LogText.Clean(user.Username));

            var (_, token, csrfToken) = sessions.CreateSession(user, context);
            sessions.SetSessionCookie(context, token, UserRole.Admin, ConfigFlags.CookieSecure(configuration) || context.Request.IsHttps);
            return Results.Ok(new AuthResponse(ToDto(user), csrfToken));
        }).RequireRateLimiting(CredentialRateLimitPolicy);

        // Updates the signed-in vault user's preferences; fields left out stay unchanged.
        // <param name="request">The update containing the auto-lock, website icon, clipboard and breach check preferences.</param>
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="db">The SQLite store for KeePort metadata.</param>
        // <param name="audit">The audit log that records which settings changed.</param>
        vault.MapPut("/settings", (UpdateSettingsRequest request, HttpContext context, KeePortDb db, AuditLog audit) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            var user = ApiAuth.GetUser(context)!;
            if (request.AutoLockMinutes is < 1 or > 1440)
            {
                return Results.Json(new ErrorResponse("invalid_settings", "Auto-lock minutes must be between 1 and 1440."), statusCode: StatusCodes.Status400BadRequest);
            }
            if (request.ExpiryWarningDays is < 0 or > 365)
            {
                return Results.Json(new ErrorResponse("invalid_settings", "The expiry reminder must be between 0 (off) and 365 days."), statusCode: StatusCodes.Status400BadRequest);
            }
            if (request.ClipboardClearSeconds is < 0 or > 600)
            {
                return Results.Json(new ErrorResponse("invalid_settings", "Clipboard clearing must be between 0 (off) and 600 seconds."), statusCode: StatusCodes.Status400BadRequest);
            }
            if (request.AutoLockMinutes is { } minutes)
            {
                db.UpdateUserAutoLockMinutes(user.Id, minutes);
            }
            if (request.ShowFavicons is { } showFavicons)
            {
                db.UpdateUserShowFavicons(user.Id, showFavicons);
            }
            if (request.ClipboardClearSeconds is { } seconds)
            {
                db.UpdateUserClipboardClearSeconds(user.Id, seconds);
            }
            if (request.CheckBreaches is { } checkBreaches)
            {
                db.UpdateUserCheckBreaches(user.Id, checkBreaches);
            }
            if (request.ExpiryWarningDays is { } expiryDays)
            {
                db.UpdateUserExpiryWarningDays(user.Id, expiryDays);
            }
            var changed = ChangedSettings(user, request);
            if (changed.Count > 0)
            {
                audit.Record(context, AuditActions.SettingsChanged, targetType: "user", targetId: user.Id, targetName: user.Username, details: string.Join(", ", changed));
            }
            return Results.Ok(ToDto(db.GetUserById(user.Id)!));
        });
    }

    /// <summary>Maps sign-in and self-service endpoints for one account role.</summary>
    /// <param name="group">The route group for the account type.</param>
    /// <param name="role">The user role handled by this group.</param>
    private static void MapAccountEndpoints(RouteGroupBuilder group, UserRole role)
    {
        // Checks credentials for the required role. Without a second factor it issues that application's session cookie;
        // with one it answers with a challenge and the session follows after the code (POST login/mfa).
        // <param name="request">The username and password submitted for sign-in.</param>
        // <param name="db">The SQLite store for KeePort metadata.</param>
        // <param name="hasher">The service for hashing and verifying passwords.</param>
        // <param name="mfa">Two-factor sign-in.</param>
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="audit">The audit log that records the sign-in attempt.</param>
        group.MapPost("/login", (LoginRequest request, KeePortDb db, PasswordHasher hasher, MfaService mfa, HttpContext context, AuditLog audit) =>
        {
            var user = db.GetUserByUsername(request.Username ?? string.Empty);
            var password = request.Password ?? string.Empty;
            // The password is checked for every account, real or not, so the response time does not reveal usernames.
            var passwordOk = user is not null && user.Role == role && !user.Disabled
                ? hasher.Verify(password, user.PasswordHash)
                : hasher.VerifyNothing(password);
            if (user is null || !passwordOk)
            {
                var reason = user is null ? "Unknown username"
                    : user.Role != role ? (role == UserRole.Admin ? "Not an administrator account" : "Administrator account")
                    : user.Disabled ? "Account disabled"
                    : "Wrong password";
                RecordFailedLogin(context, db, audit, role, user, request.Username, reason);
                return Results.Json(new ErrorResponse("invalid_credentials", "Invalid username or password."), statusCode: StatusCodes.Status401Unauthorized);
            }

            var methods = mfa.Methods(user);
            if (methods.Count > 0)
            {
                var hint = methods.Contains(MfaMethods.Email) ? MfaService.MaskEmail(user.Email!) : null;
                return Results.Ok(new MfaChallengeResponse(true, mfa.CreatePending(user, role), methods, hint));
            }
            return CompleteSignIn(context, user, role, details: null);
        }).RequireRateLimiting(CredentialRateLimitPolicy);

        // Removes the current session and clears the cookie for the selected role.
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="db">The SQLite store for KeePort metadata.</param>
        // <param name="sessions">The service for managing sessions, cookies, and CSRF tokens.</param>
        // <param name="configuration">The configuration used to select the session cookie security options.</param>
        // <param name="audit">The audit log that records the sign-out.</param>
        group.MapPost("/logout", (HttpContext context, KeePortDb db, SessionService sessions, IConfiguration configuration, AuditLog audit) =>
        {
            if (ApiAuth.GetSession(context) is { } session)
            {
                audit.Record(context, AuditActions.Logout, targetType: "session", targetName: role == UserRole.Admin ? "Admin console" : "Web vault");
                db.DeleteSessionByTokenHash(session.TokenHash);
            }
            sessions.ClearSessionCookie(context, role, ConfigFlags.CookieSecure(configuration) || context.Request.IsHttps);
            return Results.NoContent();
        });

        // Returns the signed-in user's account details.
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="mfa">Adds the two-factor state.</param>
        group.MapGet("/me", (HttpContext context, MfaService mfa) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            var user = ApiAuth.GetUser(context)!;
            return Results.Ok(mfa.Describe(ToDto(user), user));
        });

        // Returns the CSRF token for the current session.
        // <param name="context">The current HTTP request and response context.</param>
        group.MapGet("/csrf", (HttpContext context) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            var session = ApiAuth.GetSession(context)!;
            return Results.Ok(new { csrfToken = session.CsrfToken });
        });

        // Verifies the current password and stores a hash of the validated replacement.
        // <param name="request">The current password and the replacement password.</param>
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="db">The SQLite store for KeePort metadata.</param>
        // <param name="hasher">The service for hashing and verifying passwords.</param>
        // <param name="audit">The audit log that records the change or the rejected attempt.</param>
        // <param name="notifier">Sends the "password changed" notification.</param>
        group.MapPost("/change-password", (ChangePasswordRequest request, HttpContext context, KeePortDb db, PasswordHasher hasher, AuditLog audit, SecurityNotifier notifier) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            var user = ApiAuth.GetUser(context)!;
            if (string.IsNullOrEmpty(request.CurrentPassword) || !hasher.Verify(request.CurrentPassword, user.PasswordHash))
            {
                audit.Record(context, AuditActions.PasswordChanged, success: false, targetType: "user", targetId: user.Id, targetName: user.Username, details: "Current password incorrect");
                return Results.Json(new ErrorResponse("invalid_password", "Current password is incorrect."), statusCode: StatusCodes.Status403Forbidden);
            }
            var passwordError = PasswordPolicy.Validate(request.NewPassword, user.Username);
            if (passwordError is not null)
            {
                return Results.Json(new ErrorResponse("invalid_password", passwordError), statusCode: StatusCodes.Status400BadRequest);
            }
            db.UpdateUserPassword(user.Id, hasher.Hash(request.NewPassword));
            // Other browsers are signed out, so a session someone else has stops working; this one stays.
            db.DeleteSessionsForUser(user.Id, ApiAuth.GetSession(context)?.Id);
            audit.Record(context, AuditActions.PasswordChanged, targetType: "user", targetId: user.Id, targetName: user.Username,
                details: "Other sessions signed out");
            notifier.PasswordChanged(user, EmailTemplates.Kinds.PasswordChangedSelf);
            return Results.NoContent();
        });

        group.MapPut("/email", UpdateEmail);

        // Changes the interface language of the signed-in account; null follows the browser.
        // <param name="request">The new language.</param>
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="db">The SQLite store for KeePort metadata.</param>
        // <param name="audit">The audit log that records the change.</param>
        group.MapPut("/language", (UpdateLanguageRequest request, HttpContext context, KeePortDb db, AuditLog audit) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            var language = string.IsNullOrWhiteSpace(request.Language) ? null : request.Language.Trim().ToLowerInvariant();
            if (language is not null and not ("de" or "en" or "fr"))
            {
                return Results.Json(new ErrorResponse("invalid_language", "Language must be de, en or fr, or empty to follow the browser."), statusCode: StatusCodes.Status400BadRequest);
            }
            var user = ApiAuth.GetUser(context)!;
            db.UpdateUserLanguage(user.Id, language);
            if (!string.Equals(user.Language, language, StringComparison.Ordinal))
            {
                audit.Record(context, AuditActions.SettingsChanged, targetType: "user", targetId: user.Id, targetName: user.Username,
                    details: $"Language {user.Language ?? "automatic"} → {language ?? "automatic"}");
            }
            return Results.Ok(ToDto(db.GetUserById(user.Id)!));
        });

        // Turns the keyboard shortcuts of the signed-in account on or off.
        // <param name="request">Whether the shortcuts are on.</param>
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="db">The SQLite store for KeePort metadata.</param>
        // <param name="audit">The audit log that records the change.</param>
        group.MapPut("/shortcuts", (UpdateShortcutsRequest request, HttpContext context, KeePortDb db, AuditLog audit) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            var user = ApiAuth.GetUser(context)!;
            db.UpdateUserKeyboardShortcuts(user.Id, request.Enabled);
            if (user.KeyboardShortcuts != request.Enabled)
            {
                audit.Record(context, AuditActions.SettingsChanged, targetType: "user", targetId: user.Id, targetName: user.Username,
                    details: $"Keyboard shortcuts {(request.Enabled ? "on" : "off")}");
            }
            return Results.Ok(ToDto(db.GetUserById(user.Id)!));
        });

        // Lists the latest sign-in attempts on the signed-in account, so its owner can spot sign-ins that were not theirs.
        // <param name="context">The current HTTP request and response context.</param>
        // <param name="db">The SQLite store for KeePort metadata.</param>
        group.MapGet("/sign-ins", (HttpContext context, KeePortDb db) =>
        {
            if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
            {
                return unauthorized;
            }
            var user = ApiAuth.GetUser(context)!;
            var signIns = db.ListSignIns(user.Id, SignInListLimit).Select(/* Converts one audit entry. */ entry =>
                new SignInDto(entry.OccurredAt, entry.Success, entry.TargetName, entry.RemoteIp, entry.UserAgent));
            return Results.Ok(signIns);
        });
    }

    /// <summary>
    /// Finishes a successful sign-in: counts it, notifies about a new browser, writes the audit log and issues the
    /// session cookie. Used after the password alone or after password and second factor.
    /// </summary>
    /// <param name="context">The sign-in request.</param>
    /// <param name="user">The account.</param>
    /// <param name="role">The area of the sign-in.</param>
    /// <param name="details">Audit details, e.g. which second factor was used.</param>
    internal static IResult CompleteSignIn(HttpContext context, UserRecord user, UserRole role, string? details)
    {
        var services = context.RequestServices;
        var db = services.GetRequiredService<KeePortDb>();
        var sessions = services.GetRequiredService<SessionService>();
        var configuration = services.GetRequiredService<IConfiguration>();
        CountLogin(db, context, role, success: true);
        services.GetRequiredService<SecurityNotifier>().SignedIn(user, context);
        services.GetRequiredService<AuditLog>().Record(context, AuditActions.LoginSucceeded, actor: user, targetType: "session", targetName: ChannelName(role), details: details);
        db.UpdateLastLogin(user.Id, DateTimeOffset.UtcNow);
        var (_, token, csrfToken) = sessions.CreateSession(user, context);
        sessions.SetSessionCookie(context, token, role, ConfigFlags.CookieSecure(configuration) || context.Request.IsHttps);
        return Results.Ok(new AuthResponse(services.GetRequiredService<MfaService>().Describe(ToDto(user), user), csrfToken));
    }

    /// <summary>Counts and records a failed sign-in (wrong password or wrong second factor).</summary>
    /// <param name="context">The sign-in request.</param>
    /// <param name="db">The SQLite store for KeePort metadata.</param>
    /// <param name="audit">The audit log.</param>
    /// <param name="role">The area of the sign-in.</param>
    /// <param name="user">The account, if the username exists.</param>
    /// <param name="username">The entered username.</param>
    /// <param name="reason">Why the sign-in failed.</param>
    internal static void RecordFailedLogin(HttpContext context, KeePortDb db, AuditLog audit, UserRole role, UserRecord? user, string? username, string reason)
    {
        CountLogin(db, context, role, success: false);
        audit.Record(context, AuditActions.LoginFailed, success: false, actor: user, actorName: username ?? user?.Username,
            targetType: "session", targetName: ChannelName(role), details: reason);
    }

    /// <summary>Names the area of a sign-in for the audit log.</summary>
    /// <param name="role">The area's role.</param>
    internal static string ChannelName(UserRole role) => role == UserRole.Admin ? "Admin console" : "Web vault";

    /// <summary>Validates and changes the authenticated account's contact email.</summary>
    /// <param name="request">The update containing the replacement contact email.</param>
    /// <param name="context">The current HTTP request and response context.</param>
    /// <param name="db">The SQLite store for KeePort metadata.</param>
    /// <param name="audit">The audit log that records the change.</param>
    /// <param name="notifier">Tells the previous address about the change.</param>
    /// <param name="hasher">Checks the current password, which a new address needs: otherwise a session alone could move
    /// the account to another mailbox and take it over with a password reset.</param>
    private static IResult UpdateEmail(UpdateEmailRequest request, HttpContext context, KeePortDb db, AuditLog audit, SecurityNotifier notifier, PasswordHasher hasher)
    {
        if (ApiAuth.RequireAuthenticated(context) is { } unauthorized)
        {
            return unauthorized;
        }
        var email = EmailAddress.Normalize(request.Email);
        if (email is null)
        {
            return Results.Json(new ErrorResponse("invalid_email", "Enter a valid email address."), statusCode: StatusCodes.Status400BadRequest);
        }
        var user = ApiAuth.GetUser(context)!;
        if (user.MfaEmailEnabledAt is not null && !string.Equals(user.Email, email, StringComparison.OrdinalIgnoreCase))
        {
            // Otherwise anyone with a session could move the second factor to their own mailbox without the password.
            return Results.Json(new ErrorResponse("email_mfa_on", "Turn off sign-in codes by e-mail before you change your e-mail address."), statusCode: StatusCodes.Status409Conflict);
        }
        var changed = !string.Equals(user.Email, email, StringComparison.OrdinalIgnoreCase);
        if (changed && (string.IsNullOrEmpty(request.CurrentPassword) || !hasher.Verify(request.CurrentPassword, user.PasswordHash)))
        {
            audit.Record(context, AuditActions.EmailChanged, success: false, targetType: "user", targetId: user.Id, targetName: user.Username,
                details: "Current password incorrect");
            return Results.Json(new ErrorResponse("invalid_password", "Current password is incorrect."), statusCode: StatusCodes.Status403Forbidden);
        }
        db.UpdateUserEmail(user.Id, email);
        if (changed)
        {
            // A new address must be confirmed again; old codes stop working, and the old address hears about it.
            db.SetEmailVerified(user.Id, null);
            db.DeleteAccountTokens(user.Id);
            notifier.EmailChanged(user, email);
            audit.Record(context, AuditActions.EmailChanged, targetType: "user", targetId: user.Id, targetName: user.Username,
                details: $"{user.Email ?? "none"} → {email}");
        }
        return Results.Ok(ToDto(db.GetUserById(user.Id)!));
    }

    /// <summary>Names the preferences a settings update actually changes, for the audit log.</summary>
    /// <param name="user">The account before the update.</param>
    /// <param name="request">The requested changes.</param>
    private static List<string> ChangedSettings(UserRecord user, UpdateSettingsRequest request)
    {
        var changed = new List<string>();
        if (request.AutoLockMinutes is { } minutes && minutes != user.AutoLockMinutes)
        {
            changed.Add($"Auto-lock {user.AutoLockMinutes?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? "default"} → {minutes} min");
        }
        if (request.ShowFavicons is { } favicons && favicons != user.ShowFavicons)
        {
            changed.Add($"Website icons {(favicons ? "on" : "off")}");
        }
        if (request.ClipboardClearSeconds is { } seconds && seconds != user.ClipboardClearSeconds)
        {
            changed.Add($"Clipboard clearing {seconds} s");
        }
        if (request.CheckBreaches is { } breaches && breaches != user.CheckBreaches)
        {
            changed.Add($"Breach check {(breaches ? "on" : "off")}");
        }
        if (request.ExpiryWarningDays is { } days && days != user.ExpiryWarningDays)
        {
            changed.Add($"Expiry reminder {days} days");
        }
        return changed;
    }

    /// <summary>Converts a stored user into its public API representation without the password hash.</summary>
    /// <param name="user">The user account associated with the operation.</param>
    internal static UserDto ToDto(UserRecord user)
    {
        return new UserDto(user.Id, user.Username, user.Role.ToString().ToLowerInvariant(), user.Disabled, user.CreatedAt, user.LastLoginAt, user.AutoLockMinutes, user.Email, user.ShowFavicons, user.ClipboardClearSeconds, user.CheckBreaches, user.Language,
            user.EmailVerifiedAt is not null, user.NotifySignIn, user.NotifyAppPassword, ExpiryWarningDays: user.ExpiryWarningDays, KeyboardShortcuts: user.KeyboardShortcuts);
    }

    /// <summary>
    /// Counts a sign-in for the admin dashboard. A failure to count is logged and never changes the sign-in result.
    /// </summary>
    /// <param name="db">The SQLite store for KeePort metadata.</param>
    /// <param name="context">The current HTTP request, used for logging.</param>
    /// <param name="role">The role of the sign-in endpoint: Admin for the admin console, User for the web vault.</param>
    /// <param name="success">Whether the sign-in succeeded.</param>
    private static void CountLogin(KeePortDb db, HttpContext context, UserRole role, bool success)
    {
        try
        {
            db.RecordLogin(role == UserRole.Admin ? LoginChannel.Admin : LoginChannel.Vault, success, DateTimeOffset.UtcNow);
        }
        catch (Exception ex) when (ex is Microsoft.Data.Sqlite.SqliteException or IOException or InvalidOperationException)
        {
            context.RequestServices.GetService<ILoggerFactory>()?.CreateLogger("KeePort.Api").LogWarning(ex, "Could not count a sign-in for the dashboard.");
        }
    }

    /// <summary>Compares two UTF-8 token values using constant-time byte comparison.</summary>
    /// <param name="expected">The reference token value.</param>
    /// <param name="actual">The token supplied by the request.</param>
    private static bool FixedTimeEquals(string expected, string actual)
    {
        var expectedBytes = System.Text.Encoding.UTF8.GetBytes(expected);
        var actualBytes = System.Text.Encoding.UTF8.GetBytes(actual ?? string.Empty);
        return expectedBytes.Length == actualBytes.Length && System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(expectedBytes, actualBytes);
    }
}
