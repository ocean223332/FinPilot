using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using FinPilot.Api.Advice;
using FinPilot.Api.Shops;
using FinPilot.Engine.Forecasting;
using Microsoft.Extensions.Options;

namespace FinPilot.Api.Tests;

/// <summary>Advice checks, rules and the Gemini call, without a database. Reference shop: 50m; buy 30m day 0, payroll 25m day 7, payout 35m day 14.</summary>
public sealed class AdviceTests
{
    private const decimal M = 1_000_000m;
    private static readonly DateOnly Cutoff = new(2026, 10, 21);
    private static readonly DateOnly Start = Cutoff.AddDays(1);
    private static string Day(int n) => Start.AddDays(n).ToString("yyyy-MM-dd");

    private static ObligationInput Line(string label, string direction, decimal amount, int day, string status = "open") => new()
    {
        Id = Guid.NewGuid(), Direction = direction, Label = label, Amount = amount, Date = Start.AddDays(day), Note = "",
        Status = status, Payments = [],
    };

    private static ShopResponse Shop(params ObligationInput[] lines) => new()
    {
        Version = 1, Name = "Shop", DataVersion = 1, Balance = new BalanceInput { Amount = 50 * M, Cutoff = Cutoff },
        Obligations = lines, Scenarios = [], Imports = [],
    };

    private static AdviceContext Context(ShopResponse shop, params AdviceProduct[] products)
    {
        var input = Baseline.From(shop)!;
        return new AdviceContext(Start, input, CashForecaster.Run(input), Baseline.Describe(input, shop), products, null);
    }

    private static AdviceContext Reference() =>
        Context(Shop(Line("Nhập hàng thu đông", "Out", 30 * M, 0), Line("Lương", "Out", 25 * M, 7), Line("Tiền Shopee", "In", 35 * M, 14)));

    private static AdviceDraft Draft(params DraftChange[] changes) => new() { Title = "t", Reason = "r", Changes = changes };

    [Fact]
    public void RefsFollowTheCalendarAndPaymentsAlreadyMadeCannotBeChanged()
    {
        var paid = Line("Thuê", "Out", 10 * M, 3) with { Payments = [new PaymentInput { Id = Guid.NewGuid(), Amount = 4 * M, Date = Start.AddDays(1) }] };
        var context = Context(Shop(Line("Lương", "Out", 25 * M, 7), paid, Line("Nhập hàng Tết", "Out", 30 * M, 0)));

        Assert.Equal(["E1", "E2", "E3", "E4"], context.Events.Select(e => e.Ref));
        Assert.Equal(["Nhập hàng Tết", "Thuê (đã trả)", "Thuê", "Lương"], context.Events.Select(e => e.Label));
        Assert.False(context.Find("e2")!.Movable);
        Assert.Equal(6 * M, context.Find("E3")!.Amount);
        Assert.True(context.Find("E1")!.StockPurchase);
    }

    [Fact]
    public void AValidDraftIsRecomputedByTheEngine()
    {
        var context = Reference();
        Assert.Equal(-5 * M, context.Baseline.LowestBalance);

        var option = AdviceChecker.Evaluate(context, Draft(new DraftChange
        {
            Kind = "split", Target = "E1", Parts = [new DraftPart { Amount = 20 * M, Date = Day(0) }, new DraftPart { Amount = 10 * M, Date = Day(15) }],
        }))!;

        Assert.True(option.ResolvesShortage);
        Assert.Equal(5 * M, option.Outcome.LowestBalance);
        var split = Assert.IsType<SplitAdjustment>(Assert.Single(option.Adjustments));
        Assert.Equal(context.Find("E1")!.Id.ToString(), split.TargetId);
        Assert.Equal([20 * M, 10 * M], split.Parts.Select(p => p.Amount));
    }

    public static TheoryData<string, DraftChange[]> Broken => new()
    {
        { "unknown line", [new DraftChange { Kind = "shift", Target = "E9", Date = Day(20) }] },
        { "split that pays less", [new DraftChange { Kind = "split", Target = "E1", Parts = [new DraftPart { Amount = 10 * M, Date = Day(0) }, new DraftPart { Amount = 10 * M, Date = Day(15) }] }] },
        { "resize up", [new DraftChange { Kind = "resize", Target = "E2", Amount = 26 * M }] },
        { "date outside the forecast", [new DraftChange { Kind = "shift", Target = "E2", Date = Day(90) }] },
        { "date in another format", [new DraftChange { Kind = "shift", Target = "E2", Date = "28/10/2026" }] },
        { "drop a receipt", [new DraftChange { Kind = "exclude", Target = "E3" }] },
        { "made-up payment", [new DraftChange { Kind = "add", Direction = "Out", Label = "x", Amount = M, Date = Day(1) }] },
        { "fractional VND", [new DraftChange { Kind = "resize", Target = "E2", Amount = 19_999_999.5m }] },
        { "same line twice", [new DraftChange { Kind = "shift", Target = "E2", Date = Day(15) }, new DraftChange { Kind = "exclude", Target = "E2" }] },
        { "unknown kind", [new DraftChange { Kind = "cancel", Target = "E2" }] },
        { "makes nothing better", [new DraftChange { Kind = "shift", Target = "E3", Date = Day(20) }] },
    };

    [Theory]
    [MemberData(nameof(Broken))]
    public void ADraftThatBreaksARuleIsDropped(string why, DraftChange[] changes)
    {
        Assert.False(string.IsNullOrEmpty(why));
        Assert.Null(AdviceChecker.Evaluate(Reference(), Draft(changes)));
    }

    [Fact]
    public void PickPutsResolvedFirstFewerChangesNextAndDropsDuplicates()
    {
        var context = Reference();
        var loan = new DraftChange { Kind = "add", Direction = "In", Label = "Vay", Amount = 5 * M, Date = Day(6) };
        var later = new DraftChange { Kind = "shift", Target = "E2", Date = Day(15) };
        var picked = AdviceChecker.Pick(context, [
            Draft(new DraftChange { Kind = "resize", Target = "E2", Amount = 22 * M }),     // better, still short
            Draft(later, loan),                                                            // resolves, 2 changes
            Draft(later),                                                                  // resolves, 1 change
            Draft(new DraftChange { Kind = "shift", Target = "E2", Date = Day(16) }),      // same move as `later`
            Draft(new DraftChange { Kind = "shift", Target = "E9", Date = Day(16) }),      // broken
        ]);

        Assert.Equal(3, picked.Length);
        Assert.Equal([true, true, false], picked.Select(o => o.ResolvesShortage));
        Assert.Single(picked[0].Adjustments);
        Assert.Equal(2, picked[1].Adjustments.Length);
        Assert.Equal(-2 * M, picked[2].Outcome.LowestBalance);
    }

    [Fact]
    public void RulesSuggestLaterSplitAndSmallerPurchaseThatTheEngineConfirms()
    {
        var context = Context(
            Shop(Line("Nhập hàng thu đông", "Out", 30 * M, 0), Line("Lương", "Out", 25 * M, 7), Line("Tiền Shopee", "In", 35 * M, 14)),
            new AdviceProduct("Áo len", 40, 6, 320_000, 170_000));
        var options = AdviceChecker.Pick(context, RuleAdvisor.Build(context));

        Assert.Equal(3, options.Length);
        Assert.All(options, o => Assert.True(o.ResolvesShortage));
        Assert.Contains(options, o => o.Title == "Dời “Nhập hàng thu đông” sang 06/11" && o.Adjustments.Single() is ShiftAdjustment);
        Assert.Contains(options, o => o.Title.StartsWith("Chia “Nhập hàng thu đông”") && o.Adjustments.Single() is SplitAdjustment);
        var smaller = Assert.Single(options, o => o.Title.StartsWith("Nhập ít hơn"));
        Assert.Equal(25 * M, Assert.IsType<ResizeAdjustment>(smaller.Adjustments.Single()).Amount);
        Assert.Contains("Áo len còn 40", smaller.Reason);
    }

    [Fact]
    public void RulesNeverPushAPaymentMoreThanAMonthEvenIfOnlyThatWouldClearEverything()
    {
        // 50m; buy 60m day 0 (−10m); 5m in on day 10; 100m only on day 40.
        var context = Context(Shop(Line("Nhập hàng", "Out", 60 * M, 0), Line("COD", "In", 5 * M, 10), Line("Sỉ", "In", 100 * M, 40)));
        var options = AdviceChecker.Pick(context, RuleAdvisor.Build(context));

        var dates = options.SelectMany(o => o.Adjustments).SelectMany(a => a switch
        {
            ShiftAdjustment s => [s.Date],
            SplitAdjustment s => s.Parts.Select(p => p.Date),
            _ => Array.Empty<DateOnly>(),
        });
        Assert.All(dates, d => Assert.True(d <= Start.AddDays(30)));
        var later = Assert.Single(options, o => o.Adjustments.Single() is ShiftAdjustment);
        Assert.False(later.ResolvesShortage);
        Assert.Equal(-5 * M, later.Outcome.LowestBalance);
        Assert.True(options[0].ResolvesShortage); // buying less clears it, so it comes first
    }

    [Fact]
    public void RulesHaveNothingToSayWithoutAShortage()
    {
        var context = Context(Shop(Line("Lương", "Out", 25 * M, 7)));
        Assert.Empty(RuleAdvisor.Build(context));
    }

    private sealed class Stub(HttpStatusCode status, string body) : HttpMessageHandler
    {
        public HttpRequestMessage? Request { get; private set; }
        public string? Sent { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Request = request;
            Sent = request.Content is null ? null : await request.Content.ReadAsStringAsync(ct);
            return new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }
    }

    private static GeminiAdvisor Gemini(Stub stub) => new(new HttpClient(stub), Options.Create(new AiOptions
    {
        Gemini = new GeminiOptions { ApiKey = "test-key", Model = "gemini-test", Endpoint = "https://gemini.test/v1beta" },
    }));

    [Fact]
    public async Task GeminiGetsTheScheduleWithRefsAndASchemaAndItsAnswerIsRead()
    {
        var answer = new JsonObject
        {
            ["options"] = new JsonArray(new JsonObject
            {
                ["title"] = "Dời lương", ["reason"] = "Hỏi nhân viên",
                ["changes"] = new JsonArray(new JsonObject { ["kind"] = "shift", ["target"] = "E2", ["date"] = Day(15) }),
            }),
        };
        var reply = new JsonObject
        {
            ["candidates"] = new JsonArray(new JsonObject
            {
                ["content"] = new JsonObject { ["parts"] = new JsonArray(new JsonObject { ["text"] = answer.ToJsonString() }) },
            }),
        };
        var stub = new Stub(HttpStatusCode.OK, reply.ToJsonString());
        var drafts = await Gemini(stub).Suggest(Reference(), "test-key", CancellationToken.None);

        Assert.Equal("https://gemini.test/v1beta/models/gemini-test:generateContent", stub.Request!.RequestUri!.ToString());
        Assert.Equal("test-key", stub.Request.Headers.GetValues("x-goog-api-key").Single());
        var sent = JsonNode.Parse(stub.Sent!)!;
        Assert.Equal("application/json", sent["generationConfig"]!["responseMimeType"]!.GetValue<string>());
        Assert.NotNull(sent["generationConfig"]!["responseJsonSchema"]);
        var prompt = sent["contents"]![0]!["parts"]![0]!["text"]!.GetValue<string>();
        Assert.Contains("\"ref\":\"E2\"", prompt);
        Assert.Contains("Lương", prompt);
        Assert.DoesNotContain(Reference().Events[0].Id.ToString(), prompt);

        var draft = Assert.Single(drafts);
        Assert.Equal("E2", draft.Changes.Single().Target);
        Assert.NotNull(AdviceChecker.Evaluate(Reference(), draft));
    }

    [Theory]
    [InlineData(HttpStatusCode.TooManyRequests, "{}", true)]
    [InlineData(HttpStatusCode.InternalServerError, "{}", false)]
    [InlineData(HttpStatusCode.OK, """{"candidates":[{"content":{"parts":[{"text":"not json"}]}}]}""", false)]
    [InlineData(HttpStatusCode.OK, """{"candidates":[]}""", false)]
    public async Task GeminiFailuresSurfaceAsUnavailable(HttpStatusCode status, string body, bool rateLimited)
    {
        var error = await Assert.ThrowsAsync<AdvisorUnavailable>(() => Gemini(new Stub(status, body)).Suggest(Reference(), "test-key", CancellationToken.None));
        Assert.Equal(rateLimited, error.RateLimited);
        Assert.False(error.KeyRejected);
    }

    private const string BadKey = """{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}""";

    [Theory]
    [InlineData(HttpStatusCode.OK, "{}", AiKeyCheck.Valid)]
    [InlineData(HttpStatusCode.BadRequest, BadKey, AiKeyCheck.Rejected)]
    [InlineData(HttpStatusCode.Forbidden, "{}", AiKeyCheck.Rejected)]
    [InlineData(HttpStatusCode.BadRequest, """{"error":{"message":"Invalid JSON payload"}}""", AiKeyCheck.Unknown)]
    [InlineData(HttpStatusCode.TooManyRequests, "{}", AiKeyCheck.Unknown)]
    [InlineData(HttpStatusCode.NotFound, "{}", AiKeyCheck.Unknown)]
    public async Task AKeyIsCheckedByAskingForTheModel(HttpStatusCode status, string body, AiKeyCheck expected)
    {
        var stub = new Stub(status, body);
        Assert.Equal(expected, await Gemini(stub).Check("owner-key-1234567890", CancellationToken.None));
        Assert.Equal(HttpMethod.Get, stub.Request!.Method);
        Assert.Equal("https://gemini.test/v1beta/models/gemini-test", stub.Request.RequestUri!.ToString());
        Assert.Equal("owner-key-1234567890", stub.Request.Headers.GetValues("x-goog-api-key").Single());
    }

    [Fact]
    public async Task AKeyGoogleRejectsWhileAskingIsReportedAsSuch()
    {
        var error = await Assert.ThrowsAsync<AdvisorUnavailable>(() =>
            Gemini(new Stub(HttpStatusCode.BadRequest, BadKey)).Suggest(Reference(), "old-key", CancellationToken.None));
        Assert.True(error.KeyRejected);
    }
}
