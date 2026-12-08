using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FinPilot.Api.Shops;
using FinPilot.Engine.Forecasting;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace FinPilot.Api.Advice;

/// <summary>
/// AI calls per owner per Vietnam day, in memory. A restart forgets the count, which errs on the owner's side; the provider's own
/// quota still applies.
/// </summary>
public sealed class AdviceQuota
{
    private readonly ConcurrentDictionary<(string Owner, DateOnly Day), int> used = new();

    public int Remaining(string owner, DateOnly day, int limit) => Math.Max(0, limit - used.GetValueOrDefault((owner, day)));

    public bool TryTake(string owner, DateOnly day, int limit)
    {
        foreach (var key in used.Keys.Where(k => k.Day < day)) used.TryRemove(key, out _);
        while (true)
        {
            var current = used.GetOrAdd((owner, day), 0);
            if (current >= limit) return false;
            if (used.TryUpdate((owner, day), current + 1, current)) return true;
        }
    }

    /// <summary>A call that never produced an answer (timeout, provider busy) does not count.</summary>
    public void Refund(string owner, DateOnly day) => used.AddOrUpdate((owner, day), 0, (_, n) => Math.Max(0, n - 1));
}

public sealed class AdviceService(
    ShopService shops,
    IShopAdvisor ai,
    IAiKeyChecker checker,
    AiKeyStore keys,
    RuleAdvisor rules,
    AdviceQuota quota,
    IMemoryCache cache,
    TimeProvider clock,
    IOptions<AiOptions> options,
    ILogger<AdviceService> log)
{
    private static readonly TimeZoneInfo Vietnam = TimeZoneInfo.FindSystemTimeZoneById("Asia/Ho_Chi_Minh");
    private AiOptions Settings => options.Value;

    private DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(clock.GetUtcNow(), Vietnam).DateTime);

    private sealed record ModelKey(string? Value, string? Source, string? Hint);

    /// <summary>The owner's own key first, then the app's key (Ai:Gemini:ApiKey), else no AI.</summary>
    private async Task<ModelKey> Key(string owner)
    {
        if (await keys.Read(owner) is { } own) return new ModelKey(own, KeySource.Shop, AiKeyStore.HintOf(own));
        return Settings.Gemini.IsConfigured ? new ModelKey(Settings.Gemini.ApiKey, KeySource.Server, null) : new ModelKey(null, null, null);
    }

    private AdviceUsage UsageOf(string owner, ModelKey key) => key.Value is null
        ? new AdviceUsage(false, Settings.DailyLimit, 0, null, null)
        : new AdviceUsage(true, Settings.DailyLimit, quota.Remaining(owner, Today, Settings.DailyLimit), key.Source, key.Hint);

    public async Task<AdviceUsage> Usage(string owner) => UsageOf(owner, await Key(owner));

    /// <summary>
    /// Saves the owner's own Gemini key. AI Studio hands out both the older "AIza…" keys and the newer "AQ.…" ones, hence the dot.
    /// </summary>
    /// <remarks> Google is asked whether it works first; a key Google rejects is not saved.</remarks>
    public async Task<AdviceUsage> SaveKey(string owner, AiKeyInput input, CancellationToken ct)
    {
        var value = input.ApiKey.Trim();
        if (value.Length is < 20 or > 200 || !value.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-' or '.'))
            throw new ShopProblem(400, "Key không đúng dạng. Copy lại nguyên key từ Google AI Studio (thường bắt đầu bằng AIza hoặc AQ.).", "ai-key-format");
        if (await checker.Check(value, ct) == AiKeyCheck.Rejected)
            throw new ShopProblem(400, "Google không nhận key này. Kiểm tra lại key trong Google AI Studio.", "ai-key-rejected");
        var before = await keys.Hint(owner);
        await shops.RecordAudit(owner, "upsert", "ai-key", HintJson(before), HintJson(AiKeyStore.HintOf(value))!, ct);
        await keys.Save(owner, value);
        return await Usage(owner);
    }

    public async Task<AdviceUsage> RemoveKey(string owner, CancellationToken ct)
    {
        if (await keys.Hint(owner) is { } before)
        {
            await shops.RecordAudit(owner, "remove", "ai-key", HintJson(before), HintJson(null)!, ct);
            await keys.Remove(owner);
        }
        return await Usage(owner);
    }

    private static string? HintJson(string? hint) =>
        hint is null ? """{"aiKey":null}""" : JsonSerializer.Serialize(new { aiKey = new { hint } });

    public async Task<AdviceResponse> Suggest(string owner, AdviceRequest request, CancellationToken ct)
    {
        var modelKey = await Key(owner);
        var shop = await shops.Read(owner, ct);
        if (Baseline.From(shop) is not { } input)
            return new AdviceResponse(AdviceStatus.NoBalance, AdviceSource.None, null, null, [], UsageOf(owner, modelKey));
        var baseline = CashForecaster.Run(input);
        if (baseline.FirstShortageDate is null)
            return new AdviceResponse(AdviceStatus.NoShortage, AdviceSource.None, null, AdviceOutcome.Of(baseline), [], UsageOf(owner, modelKey));

        var today = Today;
        var context = new AdviceContext(today, input, baseline, Baseline.Describe(input, shop), await Products(owner, today, ct),
            string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim());

        var cacheKey = $"advice:{owner}:{Fingerprint(context)}";
        if (cache.TryGetValue(cacheKey, out AdviceResponse? cached) && cached is not null) return cached with { Usage = UsageOf(owner, modelKey) };

        string? notice = null;
        if (modelKey.Value is { } apiKey)
        {
            var fromBrowser = modelKey.Source == KeySource.Shop && Settings.Gemini.ShopKeyFromBrowser;
            if (fromBrowser && request.Ai is { } reply)
            {
                // Second leg: the owner's browser asked Gemini. The call was counted when it was handed over.
                try
                {
                    if (reply.Failure is not null || reply.Text is null)
                        throw new AdvisorUnavailable(reply.Failure ?? "empty answer", reply.RateLimited, reply.KeyRejected);
                    if (Answered(owner, modelKey, context, cacheKey, GeminiAdvisor.Parse(reply.Text, "browser"), out var answer)) return answer;
                    notice = Unchecked;
                }
                catch (AdvisorUnavailable error)
                {
                    notice = Failed(owner, today, modelKey, error);
                }
            }
            else if (quota.TryTake(owner, today, Settings.DailyLimit))
            {
                if (fromBrowser)
                {
                    var gemini = Settings.Gemini;
                    var models = new[] { gemini.Model, gemini.FallbackModel }.Where(m => !string.IsNullOrWhiteSpace(m)).Distinct().ToArray();
                    var relay = new AdviceRelay(apiKey, gemini.Endpoint.TrimEnd('/'), models, Math.Max(5, Settings.TimeoutSeconds), GeminiAdvisor.RequestBody(context));
                    return new AdviceResponse(AdviceStatus.AskAi, AdviceSource.None, null, AdviceOutcome.Of(baseline), [], UsageOf(owner, modelKey), relay);
                }
                try
                {
                    if (Answered(owner, modelKey, context, cacheKey, await ai.Suggest(context, apiKey, ct), out var answer)) return answer;
                    notice = Unchecked;
                }
                catch (AdvisorUnavailable error)
                {
                    notice = Failed(owner, today, modelKey, error);
                }
            }
            else
            {
                notice = $"Hôm nay đã dùng hết {Settings.DailyLimit} lượt gợi ý bằng AI. Đây là gợi ý cơ bản do ứng dụng tự tính.";
            }
        }

        var options = AdviceChecker.Pick(context, await rules.Suggest(context, "", ct));
        return new AdviceResponse(options.Length > 0 ? AdviceStatus.Ok : AdviceStatus.NoOptions, AdviceSource.Rules, notice,
            AdviceOutcome.Of(baseline), options, UsageOf(owner, modelKey));
    }

    private const string Unchecked = "Gợi ý của AI chưa qua được bước kiểm tra số liệu, nên đây là gợi ý cơ bản do ứng dụng tự tính.";

    /// <summary>Checks the model's drafts; when some pass, that is the answer (and it is cached).</summary>
    private bool Answered(string owner, ModelKey modelKey, AdviceContext context, string cacheKey, IEnumerable<AdviceDraft> drafts, out AdviceResponse answer)
    {
        var picked = AdviceChecker.Pick(context, drafts);
        answer = new AdviceResponse(AdviceStatus.Ok, AdviceSource.Ai, null, AdviceOutcome.Of(context.Baseline), picked, UsageOf(owner, modelKey));
        if (picked.Length == 0)
        {
            log.LogInformation("AI advice produced no option that passed the checks.");
            return false;
        }
        cache.Set(cacheKey, answer, TimeSpan.FromHours(6));
        return true;
    }

    /// <summary>A call that brought no answer does not count against the day's allowance; the notice says why.</summary>
    private string Failed(string owner, DateOnly today, ModelKey modelKey, AdvisorUnavailable error)
    {
        quota.Refund(owner, today);
        log.LogWarning("AI advice unavailable ({Source} key): {Reason}", modelKey.Source, error.Message);
        return error switch
        {
            { KeyRejected: true } when modelKey.Source == KeySource.Shop =>
                "Google không nhận key Gemini của bạn nữa (có thể đã bị xóa hoặc giới hạn). Hãy đổi key. Đây là gợi ý cơ bản do ứng dụng tự tính.",
            { RateLimited: true } => "Key Gemini đang hết lượt miễn phí. Đây là gợi ý cơ bản do ứng dụng tự tính; thử lại AI sau.",
            _ => $"Chưa kết nối được dịch vụ AI. Đây là gợi ý cơ bản do ứng dụng tự tính. (Chi tiết: {error.Message.Trim()})",
        };
    }

    /// <summary>Stock on hand and what sold in the last 30 days, so advice about buying stock can tell slow lines from fast ones.</summary>
    private async Task<IReadOnlyList<AdviceProduct>> Products(string owner, DateOnly today, CancellationToken ct)
    {
        var inventory = await shops.ReadInventory(owner, ct);
        var active = inventory.Products.Where(p => !p.Archived).ToList();
        if (active.Count == 0) return [];
        var sold = (await shops.Report(owner, today.AddDays(-29), today, "month", ct)).Products.ToDictionary(p => p.ProductId, p => p.UnitsSold);
        return active
            .Select(p => new AdviceProduct(p.Name, p.OnHand, sold.GetValueOrDefault(p.Id), p.SalePrice, p.AverageCost))
            .OrderByDescending(p => p.OnHand * p.AverageCost)
            .Take(30)
            .ToList();
    }

    /// <summary>Same data, same wish, same day → same answer, without spending another AI call.</summary>
    private static string Fingerprint(AdviceContext context)
    {
        var text = JsonSerializer.Serialize(new
        {
            context.Today, context.Input.OpeningCash, context.Input.Start,
            Events = context.Input.Events.OrderBy(e => e.Id).Select(e => new { e.Id, e.Direction, e.Amount, e.Date, e.Label }),
            context.Products, context.Note,
        });
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
    }
}
