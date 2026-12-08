using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;

namespace FinPilot.Api.Advice;

/// <summary>
/// The owner's own Gemini API key. It lives in Identity's AspNetUserTokens (one account = one shop), encrypted with the app's
/// Data Protection keys, so no schema change was needed. Only a short hint ("…AB12") is ever shown or logged.
/// </summary>
public sealed class AiKeyStore(UserManager<IdentityUser> users, IDataProtectionProvider protection, ILogger<AiKeyStore> log)
{
    private const string Provider = "FinPilot";
    private const string KeyName = "GeminiApiKey";
    private const string HintName = "GeminiApiKeyHint";
    private IDataProtector Protector => protection.CreateProtector("FinPilot.Advice.GeminiApiKey.v1");

    public static string HintOf(string key) => $"…{key[^4..]}";

    public async Task<string?> Hint(string owner) =>
        await users.FindByIdAsync(owner) is { } user ? await users.GetAuthenticationTokenAsync(user, Provider, HintName) : null;

    /// <summary>The plain key, or null when none is saved or it can no longer be decrypted (Data Protection keys lost).</summary>
    public async Task<string?> Read(string owner)
    {
        if (await users.FindByIdAsync(owner) is not { } user) return null;
        var stored = await users.GetAuthenticationTokenAsync(user, Provider, KeyName);
        if (string.IsNullOrEmpty(stored)) return null;
        try
        {
            return Protector.Unprotect(stored);
        }
        catch (CryptographicException)
        {
            log.LogWarning("A saved Gemini key could not be decrypted; it is ignored until the owner saves it again.");
            return null;
        }
    }

    public async Task Save(string owner, string key)
    {
        var user = await users.FindByIdAsync(owner) ?? throw new InvalidOperationException("Unknown user.");
        Check(await users.SetAuthenticationTokenAsync(user, Provider, KeyName, Protector.Protect(key)));
        Check(await users.SetAuthenticationTokenAsync(user, Provider, HintName, HintOf(key)));
    }

    public async Task Remove(string owner)
    {
        if (await users.FindByIdAsync(owner) is not { } user) return;
        Check(await users.RemoveAuthenticationTokenAsync(user, Provider, KeyName));
        Check(await users.RemoveAuthenticationTokenAsync(user, Provider, HintName));
    }

    private static void Check(IdentityResult result)
    {
        if (!result.Succeeded) throw new InvalidOperationException(string.Join(" ", result.Errors.Select(e => e.Description)));
    }
}
