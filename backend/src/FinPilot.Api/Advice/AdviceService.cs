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
    RuleAdvisor rules,
    AdviceQuota quota,
    IMemoryCache cache,
    TimeProvider clock,
    IOptions<AiOptions> options,
    ILogger<AdviceService> log)
{
    private static readonly TimeZoneInfo Vietnam = TimeZoneInfo.FindSystemTimeZoneById("Asia/Ho_Chi_Minh");
    private AiOptions Settings => options.Value;
    private bool AiEnabled => Settings.Gemini.IsConfigured;

    private DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(clock.GetUtcNow(), Vietnam).DateTime);

    public AdviceUsage Usage(string owner) =>
        new(AiEnabled, Settings.DailyLimit, AiEnabled ? quota.Remaining(owner, Today, Settings.DailyLimit) : 0);

    public async Task<AdviceResponse> Suggest(string owner, AdviceRequest request, CancellationToken ct)
    {
        var shop = await shops.Read(owner, ct);
        if (Baseline.From(shop) is not { } input)
            return new AdviceResponse(AdviceStatus.NoBalance, AdviceSource.None, null, null, [], Usage(owner));
        var baseline = CashForecaster.Run(input);
        if (baseline.FirstShortageDate is null)
            return new AdviceResponse(AdviceStatus.NoShortage, AdviceSource.None, null, AdviceOutcome.Of(baseline), [], Usage(owner));

        var today = Today;
        var context = new AdviceContext(today, input, baseline, Baseline.Describe(input, shop), await Products(owner, today, ct),
            string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim());

        var key = $"advice:{owner}:{Fingerprint(context)}";
        if (cache.TryGetValue(key, out AdviceResponse? cached) && cached is not null) return cached with { Usage = Usage(owner) };

        string? notice = null;
        if (AiEnabled)
        {
            if (quota.TryTake(owner, today, Settings.DailyLimit))
            {
                try
                {
                    var picked = AdviceChecker.Pick(context, await ai.Suggest(context, ct));
                    if (picked.Length > 0)
                    {
                        var answer = new AdviceResponse(AdviceStatus.Ok, AdviceSource.Ai, null, AdviceOutcome.Of(baseline), picked, Usage(owner));
                        cache.Set(key, answer, TimeSpan.FromHours(6));
                        return answer;
                    }
                    log.LogInformation("AI advice produced no option that passed the checks.");
                    notice = "Gợi ý của AI chưa qua được bước kiểm tra số liệu, nên đây là gợi ý cơ bản do ứng dụng tự tính.";
                }
                catch (AdvisorUnavailable error)
                {
                    quota.Refund(owner, today);
                    log.LogWarning("AI advice unavailable: {Reason}", error.Message);
                    notice = error.RateLimited
                        ? "Dịch vụ AI miễn phí đang hết lượt. Đây là gợi ý cơ bản do ứng dụng tự tính; thử lại AI sau."
                        : "Chưa kết nối được dịch vụ AI. Đây là gợi ý cơ bản do ứng dụng tự tính.";
                }
            }
            else
            {
                notice = $"Hôm nay đã dùng hết {Settings.DailyLimit} lượt gợi ý bằng AI. Đây là gợi ý cơ bản do ứng dụng tự tính.";
            }
        }

        var options = AdviceChecker.Pick(context, await rules.Suggest(context, ct));
        return new AdviceResponse(options.Length > 0 ? AdviceStatus.Ok : AdviceStatus.NoOptions, AdviceSource.Rules, notice,
            AdviceOutcome.Of(baseline), options, Usage(owner));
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
