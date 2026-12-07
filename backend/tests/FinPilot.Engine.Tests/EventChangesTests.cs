using FinPilot.Engine.Forecasting;

namespace FinPilot.Engine.Tests;

/// <summary>Same reference shop and numbers as the frontend's shop.test.ts, so both sides apply scenarios the same way.</summary>
public class EventChangesTests
{
    private const decimal M = 1_000_000m;
    private static readonly DateOnly Day0 = new(2026, 10, 22);
    private static DateOnly Day(int n) => Day0.AddDays(n);

    private static readonly CashEvent Buy = new(Guid.NewGuid(), CashDirection.Out, 30 * M, Day(0), "buy");
    private static readonly CashEvent Payroll = new(Guid.NewGuid(), CashDirection.Out, 25 * M, Day(7), "payroll");
    private static readonly CashEvent Payout = new(Guid.NewGuid(), CashDirection.In, 35 * M, Day(14), "payout");
    private static readonly CashEvent[] Schedule = [Buy, Payroll, Payout];

    private static decimal[] Closings(IReadOnlyList<CashEvent> events, params int[] days)
    {
        var result = CashForecaster.Run(new ForecastInput(50 * M, Day0, CashForecaster.MaxHorizonDays, events));
        return days.Select(d => result.Days[d].Closing).ToArray();
    }

    [Fact]
    public void SplitTwentyNowAndTenOnDay15_ThenALatePayoutLeavesMinusFive()
    {
        Assert.Equal([20 * M, -5 * M, 30 * M], Closings(Schedule, 0, 7, 14));

        var split = new SplitEvent(Buy.Id, [new SplitShare(Guid.NewGuid(), 20 * M, Day(0)), new SplitShare(Guid.NewGuid(), 10 * M, Day(15))]);
        var splitEvents = EventChanges.Apply(Schedule, [split]);
        Assert.Equal([30 * M, 5 * M, 40 * M, 30 * M], Closings(splitEvents, 0, 7, 14, 15));
        Assert.Equal(["buy (đợt 1)", "buy (đợt 2)"], splitEvents.Where(e => e.Label.StartsWith("buy")).Select(e => e.Label));

        var late = EventChanges.Apply(Schedule, [split, new ShiftEvent(Payout.Id, Day(16))]);
        Assert.Equal(-5 * M, Closings(late, 15)[0]);
    }

    [Fact]
    public void ResizeExcludeAndAddChangeCopiesOnly()
    {
        var copy = Schedule.ToArray();
        var loan = new CashEvent(Guid.NewGuid(), CashDirection.In, 5 * M, Day(6), "Vay");
        var events = EventChanges.Apply(Schedule, [new ResizeEvent(Payroll.Id, 20 * M), new ExcludeEvent(Buy.Id), new AddEvent(loan)]);

        Assert.Equal(copy, Schedule);
        Assert.Equal([50 * M, 35 * M], Closings(events, 0, 7));
        Assert.Contains(loan, events);
        Assert.DoesNotContain(events, e => e.Id == Buy.Id);
    }

    [Fact]
    public void AChangeWhoseTargetIsGoneDoesNothing()
    {
        var events = EventChanges.Apply(Schedule, [new ShiftEvent(Guid.NewGuid(), Day(3)), new SplitEvent(Guid.NewGuid(), [])]);
        Assert.Equal(Schedule, events);
    }
}
