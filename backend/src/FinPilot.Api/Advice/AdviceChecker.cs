using System.Globalization;
using FinPilot.Api.Shops;
using FinPilot.Engine.Forecasting;

namespace FinPilot.Api.Advice;

/// <summary>
/// Turns an advisor's draft into a scenario the app can trust: every change must name a real line, stay inside the forecast window
/// and use whole VND; then the forecast engine recomputes the result. A draft that breaks a rule, or does not lift the lowest
/// balance, is dropped.
/// </summary>
public static class AdviceChecker
{
    public const int MaxChanges = 4;
    public const int MaxOptions = 3;

    public static AdviceOption? Evaluate(AdviceContext context, AdviceDraft draft)
    {
        if (!TryBuild(context, draft, out var changes, out var adjustments)) return null;
        var events = EventChanges.Apply(context.Input.Events, changes);
        ForecastResult result;
        try { result = CashForecaster.Run(context.Input with { Events = events }); }
        catch (ArgumentException) { return null; }
        if (result.LowestBalance <= context.Baseline.LowestBalance) return null;
        return new AdviceOption(Text(draft.Title, 80, "Phương án"), Text(draft.Reason, 300, ""), adjustments,
            AdviceOutcome.Of(result), result.FirstShortageDate is null);
    }

    /// <summary>
    /// The best few, in the order an owner would want them: shortage gone first, then the fewest changes, then without new money,
    /// then the highest lowest balance. Two options that touch the same lines the same way count once, and different kinds of
    /// move (pay later, split, buy less…) win a place before a second variant of the same move.
    /// </summary>
    public static AdviceOption[] Pick(AdviceContext context, IEnumerable<AdviceDraft> drafts)
    {
        var ranked = drafts.Select(d => Evaluate(context, d)).OfType<AdviceOption>()
            .OrderByDescending(o => o.ResolvesShortage)
            .ThenBy(o => o.Adjustments.Length)
            .ThenBy(o => o.Adjustments.Count(a => a is AddAdjustment))
            .ThenByDescending(o => o.Outcome.LowestBalance)
            .DistinctBy(Signature)
            .ToList();
        var kinds = new HashSet<string>();
        var varied = ranked.Where(o => kinds.Add(string.Join('+', o.Adjustments.Select(a => a.GetType().Name).Order()))).ToList();
        return varied.Concat(ranked.Except(varied)).Take(MaxOptions).OrderBy(ranked.IndexOf).ToArray();
    }

    private static string Signature(AdviceOption option) => string.Join('|', option.Adjustments.Select(a => a switch
    {
        TargetAdjustment t => $"{a.GetType().Name}:{t.TargetId}",
        AddAdjustment add => $"add:{add.Direction}",
        _ => a.GetType().Name,
    }).Order());

    private static bool TryBuild(AdviceContext context, AdviceDraft draft, out List<EventChange> changes, out Adjustment[] adjustments)
    {
        changes = [];
        var built = new List<Adjustment>();
        adjustments = [];
        if (draft.Changes.Length is 0 or > MaxChanges) return false;
        if (draft.Changes.Count(c => Kind(c) == "add") > 1) return false;
        var targets = new HashSet<Guid>();

        foreach (var change in draft.Changes)
        {
            var id = Guid.NewGuid();
            if (Kind(change) == "add")
            {
                var label = change.Label?.Trim() ?? "";
                // Smaller models sometimes put a new receipt's amount and date in a single "part"; that reads the same.
                var single = change.Amount is null && change.Date is null && change.Parts is [var only] ? only : null;
                if (change.Direction != "In" || label.Length is 0 or > 200 || !Money(single?.Amount ?? change.Amount, out var amount) ||
                    !InWindow(context, single?.Date ?? change.Date, out var date)) return false;
                changes.Add(new AddEvent(new CashEvent(id, CashDirection.In, amount, date, label)));
                built.Add(new AddAdjustment { Id = id.ToString(), Direction = "In", Label = label, Amount = amount, Date = date });
                continue;
            }

            var target = context.Find(change.Target);
            if (target is null || !target.Movable || !targets.Add(target.Id)) return false;
            var targetId = target.Id.ToString();
            switch (Kind(change))
            {
                case "shift":
                    if (!InWindow(context, change.Date, out var date) || date == target.Date) return false;
                    changes.Add(new ShiftEvent(target.Id, date));
                    built.Add(new ShiftAdjustment { Id = id.ToString(), TargetId = targetId, Date = date });
                    break;
                case "resize":
                    if (target.Direction != CashDirection.Out || !Money(change.Amount, out var amount) || amount >= target.Amount) return false;
                    changes.Add(new ResizeEvent(target.Id, amount));
                    built.Add(new ResizeAdjustment { Id = id.ToString(), TargetId = targetId, Amount = amount });
                    break;
                case "exclude":
                    if (target.Direction != CashDirection.Out) return false;
                    changes.Add(new ExcludeEvent(target.Id));
                    built.Add(new ExcludeAdjustment { Id = id.ToString(), TargetId = targetId });
                    break;
                case "split":
                    if (change.Parts is not { Length: >= 2 and <= 4 } parts) return false;
                    var shares = new List<SplitShare>();
                    foreach (var part in parts)
                    {
                        if (!Money(part.Amount, out var share) || !InWindow(context, part.Date, out var on)) return false;
                        shares.Add(new SplitShare(Guid.NewGuid(), share, on));
                    }
                    // A split moves the same money; paying less is a resize.
                    if (shares.Sum(s => s.Amount) != target.Amount) return false;
                    changes.Add(new SplitEvent(target.Id, shares));
                    built.Add(new SplitAdjustment
                    {
                        Id = id.ToString(), TargetId = targetId,
                        Parts = shares.Select(s => new SplitPart { Id = s.Id.ToString(), Amount = s.Amount, Date = s.Date }).ToArray(),
                    });
                    break;
                default:
                    return false;
            }
        }
        adjustments = built.ToArray();
        return true;
    }

    private static string Kind(DraftChange change) => change.Kind.Trim().ToLowerInvariant();

    private static bool Money(decimal? value, out decimal amount)
    {
        amount = value ?? 0;
        return amount > 0 && amount <= 999_999_999_999_999_999m && CashForecaster.IsWholeVnd(amount);
    }

    private static bool InWindow(AdviceContext context, string? text, out DateOnly date) =>
        DateOnly.TryParseExact(text?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date) &&
        date >= context.Start && date <= context.End;

    private static string Text(string? value, int max, string fallback)
    {
        var text = string.Join(' ', (value ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (text.Length == 0) return fallback;
        return text.Length <= max ? text : text[..(max - 1)].TrimEnd() + "…";
    }
}
