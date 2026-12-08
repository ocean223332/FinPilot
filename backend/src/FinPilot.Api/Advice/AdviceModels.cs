using System.ComponentModel.DataAnnotations;
using FinPilot.Api.Shops;
using FinPilot.Engine.Forecasting;

namespace FinPilot.Api.Advice;

public sealed class AiOptions
{
    public int DailyLimit { get; set; } = 10;
    /// <summary>For each model tried, so with the fallback the owner waits at most twice this.</summary>
    public int TimeoutSeconds { get; set; } = 20;
    public GeminiOptions Gemini { get; set; } = new();
}

public sealed class GeminiOptions
{
    /// <summary>From Google AI Studio. Empty = the app uses its built-in rules only.</summary>
    public string ApiKey { get; set; } = "";
    /// <summary>Flash-Lite first: on the free tier it answers in seconds, while Flash can queue for minutes when Google is busy.</summary>
    public string Model { get; set; } = "gemini-flash-lite-latest";
    /// <summary>Asked when <see cref="Model"/> is overloaded, slow or out of free calls. Empty = no second try.</summary>
    public string FallbackModel { get; set; } = "gemini-flash-latest";
    public string Endpoint { get; set; } = "https://generativelanguage.googleapis.com/v1beta";
    public bool IsConfigured => !string.IsNullOrWhiteSpace(ApiKey);
}

// ---- API contract ----

public sealed record AdviceRequest
{
    /// <summary>The owner's extra wish, e.g. "không được dời lương".</summary>
    [StringLength(300)] public string? Note { get; init; }
}

public sealed record AdviceOutcome(decimal LowestBalance, DateOnly LowestBalanceDate, DateOnly? FirstShortageDate, decimal MaxShortage)
{
    public static AdviceOutcome Of(ForecastResult r) => new(r.LowestBalance, r.LowestBalanceDate, r.FirstShortageDate, r.MaxShortage);
}

/// <summary>One way out. The numbers come from the forecast engine, never from the model.</summary>
public sealed record AdviceOption(string Title, string Reason, Adjustment[] Adjustments, AdviceOutcome Outcome, bool ResolvesShortage);

/// <param name="KeySource">"shop" = the owner's own key, "server" = the app's key (Ai:Gemini:ApiKey), null = no AI.</param>
/// <param name="KeyHint">"…AB12" when the owner saved a key.</param>
public sealed record AdviceUsage(bool AiEnabled, int DailyLimit, int RemainingToday, string? KeySource, string? KeyHint);

public static class KeySource
{
    public const string Shop = "shop";
    public const string Server = "server";
}

public sealed record AiKeyInput
{
    /// <summary>Checked after trimming: a key pasted with spaces around it is fine.</summary>
    [Required, StringLength(300)] public required string ApiKey { get; init; }
}

public static class AdviceStatus
{
    public const string Ok = "ok";
    public const string NoBalance = "no-balance";
    public const string NoShortage = "no-shortage";
    public const string NoOptions = "no-options";
}

public static class AdviceSource
{
    public const string Ai = "ai";
    public const string Rules = "rules";
    public const string None = "none";
}

public sealed record AdviceResponse(
    string Status, string Source, string? Notice, AdviceOutcome? Baseline, AdviceOption[] Options, AdviceUsage Usage);

// ---- What an advisor sees and answers ----

/// <summary>A schedule line as the advisor sees it: a short ref instead of the id, and whether it may be changed.</summary>
public sealed record AdviceEvent(
    string Ref, Guid Id, CashDirection Direction, string Label, decimal Amount, DateOnly Date, bool Movable, bool StockPurchase);

public sealed record AdviceProduct(string Name, long OnHand, long SoldLast30Days, decimal SalePrice, decimal AverageCost);

public sealed record AdviceContext(
    DateOnly Today, ForecastInput Input, ForecastResult Baseline, IReadOnlyList<AdviceEvent> Events,
    IReadOnlyList<AdviceProduct> Products, string? Note)
{
    public DateOnly Start => Input.Start;
    public DateOnly End => Input.Start.AddDays(Input.HorizonDays - 1);
    public AdviceEvent? Find(string? reference) =>
        reference is null ? null : Events.FirstOrDefault(e => string.Equals(e.Ref, reference.Trim(), StringComparison.OrdinalIgnoreCase));
}

/// <summary>An advisor's raw proposal. Everything in it is checked before anyone sees it.</summary>
public sealed record AdviceDraft
{
    public string Title { get; init; } = "";
    public string Reason { get; init; } = "";
    public DraftChange[] Changes { get; init; } = [];
}

public sealed record DraftChange
{
    /// <summary>add | shift | resize | split | exclude</summary>
    public string Kind { get; init; } = "";
    public string? Target { get; init; }
    public string? Date { get; init; }
    public decimal? Amount { get; init; }
    public string? Direction { get; init; }
    public string? Label { get; init; }
    public DraftPart[]? Parts { get; init; }
}

public sealed record DraftPart
{
    public decimal Amount { get; init; }
    public string Date { get; init; } = "";
}

public interface IShopAdvisor
{
    /// <param name="apiKey">The key to call the model with; advisors that need none ignore it.</param>
    Task<IReadOnlyList<AdviceDraft>> Suggest(AdviceContext context, string apiKey, CancellationToken ct);
}

public enum AiKeyCheck
{
    Valid,
    /// <summary>Google said the key is wrong, disabled or not allowed.</summary>
    Rejected,
    /// <summary>Could not tell (network, timeout, quota): the key is accepted and checked again on use.</summary>
    Unknown,
}

public interface IAiKeyChecker
{
    Task<AiKeyCheck> Check(string apiKey, CancellationToken ct);
}

/// <summary>The model could not be reached or answered with something unusable. The message is safe to log.</summary>
public sealed class AdvisorUnavailable(string reason, bool rateLimited = false, bool keyRejected = false, bool busy = false) : Exception(reason)
{
    /// <summary>Overloaded, slow or out of calls for this model: another model may still answer.</summary>
    public bool Busy { get; } = busy || rateLimited;
    public bool RateLimited { get; } = rateLimited;
    public bool KeyRejected { get; } = keyRejected;
}
