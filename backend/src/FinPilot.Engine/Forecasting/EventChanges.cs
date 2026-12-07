namespace FinPilot.Engine.Forecasting;

/// <summary>A scenario assumption applied to the real schedule. Mirrors the frontend's <c>Adjustment</c> (lib/shop.ts).</summary>
public abstract record EventChange;

/// <summary>A movement that is not in the schedule yet (a loan, a clearance sale).</summary>
public sealed record AddEvent(CashEvent Event) : EventChange;

/// <summary>The same movement on another day.</summary>
public sealed record ShiftEvent(Guid TargetId, DateOnly Date) : EventChange;

/// <summary>The same movement with another amount.</summary>
public sealed record ResizeEvent(Guid TargetId, decimal Amount) : EventChange;

/// <summary>The movement paid in parts; part n is labelled "(đợt n)".</summary>
public sealed record SplitEvent(Guid TargetId, IReadOnlyList<SplitShare> Parts) : EventChange;

public sealed record SplitShare(Guid Id, decimal Amount, DateOnly Date);

/// <summary>The movement does not happen.</summary>
public sealed record ExcludeEvent(Guid TargetId) : EventChange;

public static class EventChanges
{
    /// <summary>
    /// The schedule with the changes applied in order, to copies. A change whose target is missing does nothing,
    /// exactly like the frontend, so a scenario computed here and one computed in the browser agree.
    /// </summary>
    public static IReadOnlyList<CashEvent> Apply(IReadOnlyList<CashEvent> schedule, IEnumerable<EventChange> changes)
    {
        var events = schedule.ToList();
        foreach (var change in changes)
        {
            switch (change)
            {
                case AddEvent add:
                    events.Add(add.Event);
                    break;
                case ShiftEvent shift:
                    events = events.Select(e => e.Id == shift.TargetId ? e with { Date = shift.Date } : e).ToList();
                    break;
                case ResizeEvent resize:
                    events = events.Select(e => e.Id == resize.TargetId ? e with { Amount = resize.Amount } : e).ToList();
                    break;
                case ExcludeEvent exclude:
                    events = events.Where(e => e.Id != exclude.TargetId).ToList();
                    break;
                case SplitEvent split:
                    var target = events.FirstOrDefault(e => e.Id == split.TargetId);
                    if (target is null) break;
                    events = events.Where(e => e.Id != split.TargetId).ToList();
                    events.AddRange(split.Parts.Select((part, i) =>
                        target with { Id = part.Id, Amount = part.Amount, Date = part.Date, Label = $"{target.Label} (đợt {i + 1})" }));
                    break;
                default:
                    throw new ArgumentException($"Unknown change {change.GetType().Name}.", nameof(changes));
            }
        }
        return events;
    }
}
