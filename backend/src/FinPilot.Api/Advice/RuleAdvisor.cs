using System.Globalization;
using FinPilot.Engine.Forecasting;

namespace FinPilot.Api.Advice;

/// <summary>
/// Suggestions without a model: for the biggest payments due by the lowest day, try paying later, paying in two parts, or
/// (for stock purchases) buying less. When none of that ends the shortage, say how much money has to come in, and by when.
/// Used when no AI key is set, the daily AI allowance is spent, or the model fails.
/// </summary>
public sealed class RuleAdvisor : IShopAdvisor
{
    private const decimal Step = 100_000m;
    /// <summary>Extra money is asked for in round millions: a loan or a deposit is never 12.345.000.</summary>
    private const decimal Million = 1_000_000m;
    /// <summary>A supplier or landlord may wait a few weeks, not months.</summary>
    private const int MaxDelayDays = 30;
    private static readonly CultureInfo Vi = CultureInfo.GetCultureInfo("vi-VN");

    public Task<IReadOnlyList<AdviceDraft>> Suggest(AdviceContext context, string apiKey, CancellationToken ct) => Task.FromResult(Build(context));

    public static IReadOnlyList<AdviceDraft> Build(AdviceContext context)
    {
        if (context.Baseline.FirstShortageDate is not { } shortage) return [];
        var gap = context.Baseline.MaxShortage;
        // Up to the lowest day, not just the first short one: a big payment after the first short day may be what digs the hole.
        var payments = context.Events
            .Where(e => e.Movable && e.Direction == CashDirection.Out && e.Date <= context.Baseline.LowestBalanceDate)
            .OrderByDescending(e => e.Amount).Take(3).ToList();
        // Days money comes in after the first short day: paying the day after is safe even if it arrives late in the day.
        var receipts = context.Events
            .Where(e => e.Direction == CashDirection.In && e.Date >= shortage && e.Date < context.End)
            .GroupBy(e => e.Date).OrderBy(g => g.Key)
            .Select(g => (Day: g.Key.AddDays(1), Label: g.OrderByDescending(e => e.Amount).First().Label))
            .ToList();

        var drafts = new List<AdviceDraft>();
        foreach (var payment in payments)
        {
            var reachable = receipts.Where(r => r.Day > payment.Date && r.Day.DayNumber - payment.Date.DayNumber <= MaxDelayDays).ToList();
            var later = First(context, reachable.Select(r => new AdviceDraft
            {
                Title = $"Dời “{payment.Label}” sang {Day(r.Day)}",
                Reason = payment.Date < shortage
                    ? $"Khoản chi này đến hạn trước ngày thiếu tiền. Trả sau khi nhận “{r.Label}” thì tiền về kịp. Cần hỏi bên nhận trước."
                    : $"Khoản chi này rơi vào lúc đang thiếu tiền. Trả sau khi nhận “{r.Label}” thì đỡ hơn. Cần hỏi bên nhận trước.",
                Changes = [new DraftChange { Kind = "shift", Target = payment.Ref, Date = Iso(r.Day) }],
            }));
            if (later is not null) drafts.Add(later);

            var now = Math.Floor((payment.Amount - gap) / Step) * Step;
            if (now > 0 && now < payment.Amount)
            {
                var split = First(context, reachable.Select(r => new AdviceDraft
                {
                    Title = $"Chia “{payment.Label}” làm 2 đợt",
                    Reason = $"Trả trước {Vnd(now)} đúng hạn, phần còn lại trả ngày {Day(r.Day)} sau khi nhận “{r.Label}”.",
                    Changes =
                    [
                        new DraftChange
                        {
                            Kind = "split", Target = payment.Ref,
                            Parts = [new DraftPart { Amount = now, Date = Iso(payment.Date) }, new DraftPart { Amount = payment.Amount - now, Date = Iso(r.Day) }],
                        },
                    ],
                }));
                if (split is not null) drafts.Add(split);
            }

            var smaller = payment.Amount - Math.Ceiling(gap / Step) * Step;
            if (payment.StockPurchase && smaller > 0)
            {
                var less = new DraftChange { Kind = "resize", Target = payment.Ref, Amount = smaller };
                var ends = AdviceChecker.Evaluate(context, new AdviceDraft { Changes = [less] })?.ResolvesShortage == true;
                drafts.Add(new AdviceDraft
                {
                    Title = $"Nhập ít hơn cho “{payment.Label}”",
                    Reason = $"Giảm đơn nhập còn {Vnd(smaller)} {(ends ? "để không âm tiền" : "để bớt thiếu")}; nhập bù khi tiền bán hàng về.{SlowStock(context)}",
                    Changes = [less],
                });
            }
        }

        if (!drafts.Any(d => AdviceChecker.Evaluate(context, d)?.ResolvesShortage == true))
            drafts.Add(MoreMoney(context, shortage, gap));
        return drafts;
    }

    /// <summary>
    /// Enough money in the day before the first short day lifts every later day by the same amount, so it ends the shortage.
    /// Offered when moving and cutting payments cannot: the owner has to find the money (a short loan, a deposit, own capital).
    /// </summary>
    private static AdviceDraft MoreMoney(AdviceContext context, DateOnly shortage, decimal gap)
    {
        var amount = Math.Ceiling(gap / Million) * Million;
        var day = shortage.AddDays(-1) < context.Start ? context.Start : shortage.AddDays(-1);
        var lastDay = context.Baseline.Days[^1];
        var why = lastDay.Closing < 0
            ? $"Đến {Day(lastDay.Date)} vẫn thiếu {Vnd(-lastDay.Closing)}: tổng chi lớn hơn tiền đang có cộng tiền sắp về, nên dời ngày không đủ."
            : "Dời hay chia các khoản chi lớn vẫn chưa hết thiếu tiền.";
        return new AdviceDraft
        {
            Title = $"Cần thêm {Vnd(amount)} trước {Day(shortage)}",
            Reason = $"{why} Có thể vay ngắn hạn, xin khách đặt cọc trước hoặc góp thêm vốn.",
            Changes = [new DraftChange { Kind = "add", Direction = "In", Label = "Tiền thêm vào (vay, khách cọc…)", Amount = amount, Date = Iso(day) }],
        };
    }

    /// <summary>The first draft (earliest date) that ends the shortage, else the one that lifts the lowest balance most.</summary>
    private static AdviceDraft? First(AdviceContext context, IEnumerable<AdviceDraft> drafts)
    {
        AdviceDraft? best = null;
        decimal bestLowest = decimal.MinValue;
        foreach (var draft in drafts)
        {
            if (AdviceChecker.Evaluate(context, draft) is not { } option) continue;
            if (option.ResolvesShortage) return draft;
            if (option.Outcome.LowestBalance > bestLowest) (best, bestLowest) = (draft, option.Outcome.LowestBalance);
        }
        return best;
    }

    /// <summary>" Áo len còn 40, 30 ngày qua bán 6." for the slowest product that still has stock.</summary>
    private static string SlowStock(AdviceContext context)
    {
        var slow = context.Products.Where(p => p.OnHand > 0).OrderBy(p => p.SoldLast30Days / (double)p.OnHand).FirstOrDefault();
        return slow is null ? "" : $" {slow.Name} còn {slow.OnHand}, 30 ngày qua bán {slow.SoldLast30Days}.";
    }

    private static string Iso(DateOnly date) => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static string Day(DateOnly date) => date.ToString("dd/MM", CultureInfo.InvariantCulture);
    public static string Vnd(decimal amount) => $"{amount.ToString("N0", Vi)} ₫";
}
