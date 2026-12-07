using System.Globalization;
using System.Text;
using FinPilot.Api.Shops;
using FinPilot.Engine.Forecasting;

namespace FinPilot.Api.Advice;

/// <summary>
/// The real schedule as an engine request: the same rules as the frontend's <c>baselineRequest</c> (lib/shop.ts).
/// Opening cash is the snapshot; open obligations send their unpaid remainder; payments after the cutoff move on their date.
/// </summary>
public static class Baseline
{
    public const int HorizonDays = 56;

    public static ForecastInput? From(ShopResponse shop)
    {
        if (shop.Balance is not { } balance) return null;
        var events = new List<CashEvent>();
        foreach (var o in shop.Obligations)
        {
            var direction = o.Direction == "In" ? CashDirection.In : CashDirection.Out;
            var left = Math.Max(0m, o.Amount - o.Payments.Sum(p => p.Amount));
            if (o.Status == "open" && left > 0) events.Add(new CashEvent(o.Id, direction, left, o.Date, o.Label));
            foreach (var p in o.Payments.Where(p => p.Date > balance.Cutoff && p.Amount > 0))
                events.Add(new CashEvent(p.Id, direction, p.Amount, p.Date, $"{o.Label} (đã {(direction == CashDirection.In ? "thu" : "trả")})"));
        }
        return new ForecastInput(balance.Amount, balance.Cutoff.AddDays(1), HorizonDays, events);
    }

    /// <summary>
    /// The lines an advisor may talk about, with short refs (E1, E2…). Only open obligations inside the forecast window can be
    /// changed; payments already made are facts.
    /// </summary>
    public static IReadOnlyList<AdviceEvent> Describe(ForecastInput input, ShopResponse shop)
    {
        var end = input.Start.AddDays(input.HorizonDays - 1);
        var obligations = shop.Obligations.ToDictionary(o => o.Id);
        return input.Events
            .Where(e => e.Date >= input.Start && e.Date <= end)
            .OrderBy(e => e.Date).ThenBy(e => e.Direction).ThenByDescending(e => e.Amount)
            .Select((e, i) =>
            {
                var owner = obligations.GetValueOrDefault(e.Id);
                var stock = e.Direction == CashDirection.Out && owner is not null &&
                    (owner.StockDocumentId is not null || Plain(owner.Label).Contains("nhap hang"));
                return new AdviceEvent($"E{i + 1}", e.Id, e.Direction, e.Label, e.Amount, e.Date, owner is not null, stock);
            })
            .ToList();
    }

    /// <summary>Lowercase without Vietnamese marks: "Nhập Hàng" → "nhap hang".</summary>
    public static string Plain(string text)
    {
        var formD = text.ToLowerInvariant().Replace('đ', 'd').Normalize(NormalizationForm.FormD);
        var builder = new StringBuilder(formD.Length);
        foreach (var c in formD)
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) builder.Append(c);
        return builder.ToString().Normalize(NormalizationForm.FormC);
    }
}
