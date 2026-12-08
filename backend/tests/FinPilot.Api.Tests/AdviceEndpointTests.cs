using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using FinPilot.Api.Advice;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace FinPilot.Api.Tests;

public sealed partial class ShopTests
{
    /// <summary>Stands in for Gemini: answers with whatever the test sets, or fails like the provider would.</summary>
    private sealed class FakeAdvisor : IShopAdvisor
    {
        public Func<AdviceContext, IReadOnlyList<AdviceDraft>> Answer { get; set; } = _ => [];
        public int Calls { get; private set; }
        public List<string> Keys { get; } = [];
        public Task<IReadOnlyList<AdviceDraft>> Suggest(AdviceContext context, string apiKey, CancellationToken ct)
        {
            Calls++;
            Keys.Add(apiKey);
            return Task.FromResult(Answer(context));
        }
    }

    /// <summary>Google's answer about a key, without the network.</summary>
    private sealed class FakeKeyChecker : IAiKeyChecker
    {
        public AiKeyCheck Answer { get; set; } = AiKeyCheck.Valid;
        public Task<AiKeyCheck> Check(string apiKey, CancellationToken ct) => Task.FromResult(Answer);
    }

    private WebApplicationFactory<Program> WithAi(FakeAdvisor fake, int dailyLimit = 10, FakeKeyChecker? checker = null, bool serverKey = true,
        bool fromBrowser = false) =>
        factory.WithWebHostBuilder(builder => builder
            .UseSetting("Ai:Gemini:ApiKey", serverKey ? "test-key" : "")
            .UseSetting("Ai:Gemini:ShopKeyFromBrowser", fromBrowser.ToString())
            .UseSetting("Ai:DailyLimit", dailyLimit.ToString())
            .ConfigureTestServices(services =>
            {
                services.AddScoped<IShopAdvisor>(_ => fake);
                services.AddScoped<IAiKeyChecker>(_ => checker ?? new FakeKeyChecker());
            }));

    private static async Task<HttpClient> ShortShop(WebApplicationFactory<Program> app)
    {
        var client = app.CreateClient();
        await ShopFixture.Token(client);
        var email = $"{Guid.NewGuid():N}@example.test";
        (await client.PostAsJsonAsync("/api/auth/register", new { email, password = "Initial-Password1!" })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/auth/login", new { email, password = "Initial-Password1!" })).EnsureSuccessStatusCode();
        await ShopFixture.Token(client);
        (await client.PostAsJsonAsync("/api/shop", new { name = "Shop" })).EnsureSuccessStatusCode();
        (await client.PutAsJsonAsync("/api/shop/balance", new { amount = "50000000", cutoff = "2026-10-21" })).EnsureSuccessStatusCode();
        // 50m; buy 30m on 22/10, payroll 25m on 29/10 (−5m), payout 35m on 05/11.
        foreach (var (direction, label, amount, date) in new[]
                 {
                     ("Out", "Nhập hàng thu đông", "30000000", "2026-10-22"), ("Out", "Lương", "25000000", "2026-10-29"),
                     ("In", "Tiền Shopee", "35000000", "2026-11-05"),
                 })
        {
            var id = Guid.NewGuid();
            (await client.PutAsJsonAsync($"/api/shop/obligations/{id}", new
            {
                id, direction, label, amount, date, note = "", status = "open", payments = Array.Empty<object>(),
            })).EnsureSuccessStatusCode();
        }
        return client;
    }

    private static async Task<JsonObject> Advise(HttpClient client, string? note = null, object? ai = null)
    {
        var response = await client.PostAsJsonAsync("/api/shop/advice", new { note, ai });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonObject>())!;
    }

    [Fact]
    public async Task AdviceFromTheModelIsCheckedAndRecomputedBeforeTheOwnerSeesIt()
    {
        var fake = new FakeAdvisor
        {
            Answer = _ =>
            [
                new AdviceDraft { Title = "Bịa", Reason = "", Changes = [new DraftChange { Kind = "exclude", Target = "E99" }] },
                new AdviceDraft
                {
                    Title = "Dời lương sang 06/11", Reason = "Hỏi nhân viên trước.",
                    Changes = [new DraftChange { Kind = "shift", Target = "E2", Date = "2026-11-06" }],
                },
            ],
        };
        await using var app = WithAi(fake);
        using var client = await ShortShop(app);

        var answer = await Advise(client);
        Assert.Equal("ok", answer["status"]!.GetValue<string>());
        Assert.Equal("ai", answer["source"]!.GetValue<string>());
        Assert.Equal("5000000", answer["baseline"]!["maxShortage"]!.GetValue<string>());
        var option = Assert.Single(answer["options"]!.AsArray())!;
        Assert.Equal("Dời lương sang 06/11", option["title"]!.GetValue<string>());
        Assert.True(option["resolvesShortage"]!.GetValue<bool>());
        Assert.Equal("20000000", option["outcome"]!["lowestBalance"]!.GetValue<string>());
        var shift = option["adjustments"]![0]!;
        Assert.Equal("shift", shift["kind"]!.GetValue<string>());
        var shop = (await client.GetFromJsonAsync<JsonObject>("/api/shop"))!;
        var payroll = shop["obligations"]!.AsArray().Single(o => o!["label"]!.GetValue<string>() == "Lương")!;
        Assert.Equal(payroll["id"]!.GetValue<string>(), shift["targetId"]!.GetValue<string>());
        Assert.Equal(9, answer["usage"]!["remainingToday"]!.GetValue<int>());

        // Same data and wish: the cached answer, no second call. Advice never changes the schedule.
        await Advise(client);
        Assert.Equal(1, fake.Calls);
        Assert.Equal(3, (await client.GetFromJsonAsync<JsonObject>("/api/shop"))!["obligations"]!.AsArray().Count);
    }

    [Fact]
    public async Task WhenTheModelFailsOrTheDayIsSpentTheRulesStillAnswer()
    {
        var fake = new FakeAdvisor { Answer = _ => throw new AdvisorUnavailable("rate limited", rateLimited: true) };
        await using var app = WithAi(fake, dailyLimit: 1);
        using var client = await ShortShop(app);

        var busy = await Advise(client);
        Assert.Equal("rules", busy["source"]!.GetValue<string>());
        Assert.Contains("hết lượt", busy["notice"]!.GetValue<string>());
        Assert.NotEmpty(busy["options"]!.AsArray());
        Assert.Equal(1, busy["usage"]!["remainingToday"]!.GetValue<int>()); // a failed call is not counted

        fake.Answer = _ => [];
        var unusable = await Advise(client, "không dời lương");
        Assert.Equal("rules", unusable["source"]!.GetValue<string>());
        Assert.Contains("kiểm tra", unusable["notice"]!.GetValue<string>());
        Assert.Equal(0, unusable["usage"]!["remainingToday"]!.GetValue<int>());

        var spent = await Advise(client, "thử lần nữa");
        Assert.Contains("hết 1 lượt", spent["notice"]!.GetValue<string>());
        Assert.Equal(2, fake.Calls);
    }

    [Fact]
    public async Task AdviceWithoutAKeyUsesRulesAndNeedsSignInCsrfABalanceAndAShortage()
    {
        using var anonymous = factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/api/shop/advice")).StatusCode);

        using var client = await factory.Account();
        var usage = (await client.GetFromJsonAsync<JsonObject>("/api/shop/advice"))!;
        Assert.False(usage["aiEnabled"]!.GetValue<bool>());
        Assert.Equal("no-balance", (await Advise(client))["status"]!.GetValue<string>());

        (await client.PutAsJsonAsync("/api/shop/balance", new { amount = "1000", cutoff = "2026-10-21" })).EnsureSuccessStatusCode();
        Assert.Equal("no-shortage", (await Advise(client))["status"]!.GetValue<string>());

        using var plain = factory.CreateClient();
        Assert.Equal(HttpStatusCode.BadRequest, (await plain.PostAsJsonAsync("/api/shop/advice", new { })).StatusCode);

        using var shortShop = await ShortShop(factory);
        var rules = await Advise(shortShop);
        Assert.Equal("rules", rules["source"]!.GetValue<string>());
        Assert.Null(rules["notice"]);
        Assert.Equal(3, rules["options"]!.AsArray().Count);
    }

    [Fact]
    public async Task AnOwnersOwnKeyIsCheckedEncryptedUsedBeforeTheAppsKeyAndNeverShown()
    {
        const string ownKey = "AQ.OwnerKey-0123456789_abcdWXYZ"; // the newer AI Studio key shape
        var fake = new FakeAdvisor
        {
            Answer = _ => [new AdviceDraft { Title = "Dời lương", Changes = [new DraftChange { Kind = "shift", Target = "E2", Date = "2026-11-06" }] }],
        };
        var checker = new FakeKeyChecker();
        await using var app = WithAi(fake, checker: checker, serverKey: false);
        using var client = await ShortShop(app);

        var none = (await client.GetFromJsonAsync<JsonObject>("/api/shop/advice"))!;
        Assert.False(none["aiEnabled"]!.GetValue<bool>());
        Assert.Equal("rules", (await Advise(client))["source"]!.GetValue<string>());

        checker.Answer = AiKeyCheck.Rejected;
        var rejected = await client.PutAsJsonAsync("/api/shop/ai-key", new { apiKey = "AIzaWrongKey-0123456789_abcd" });
        Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
        Assert.Contains("ai-key-rejected", await rejected.Content.ReadAsStringAsync());
        Assert.False((await client.GetFromJsonAsync<JsonObject>("/api/shop/advice"))!["aiEnabled"]!.GetValue<bool>());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/shop/ai-key", new { apiKey = "short" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/shop/ai-key", new { apiKey = "AQ.Owner Key 0123456789 abcd" })).StatusCode);

        checker.Answer = AiKeyCheck.Valid;
        var saved = await client.PutAsJsonAsync("/api/shop/ai-key", new { apiKey = $"  {ownKey} " });
        saved.EnsureSuccessStatusCode();
        var usage = (await saved.Content.ReadFromJsonAsync<JsonObject>())!;
        Assert.True(usage["aiEnabled"]!.GetValue<bool>());
        Assert.Equal("shop", usage["keySource"]!.GetValue<string>());
        Assert.Equal("…WXYZ", usage["keyHint"]!.GetValue<string>());

        var answer = await Advise(client, "dùng key riêng");
        Assert.Equal("ai", answer["source"]!.GetValue<string>());
        Assert.Equal([ownKey], fake.Keys);

        // The key is stored encrypted and appears nowhere the owner (or a log reader) can see.
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<FinPilot.Api.Data.AppDbContext>();
            Assert.False(await db.UserTokens.AnyAsync(t => t.Value!.Contains("OwnerKey")));
            Assert.True(await db.UserTokens.AnyAsync(t => t.Name == "GeminiApiKey"));
        }
        var audit = (await client.GetFromJsonAsync<JsonObject>("/api/shop/audit?entityType=ai-key"))!;
        Assert.Single(audit["items"]!.AsArray());
        Assert.DoesNotContain("OwnerKey", audit.ToJsonString());
        var logged = JsonNode.Parse(audit["items"]![0]!["afterJson"]!.GetValue<string>())!;
        Assert.Equal("…WXYZ", logged["aiKey"]!["hint"]!.GetValue<string>());

        (await client.DeleteAsync("/api/shop/ai-key")).EnsureSuccessStatusCode();
        Assert.False((await client.GetFromJsonAsync<JsonObject>("/api/shop/advice"))!["aiEnabled"]!.GetValue<bool>());
        Assert.Equal(2, (await client.GetFromJsonAsync<JsonObject>("/api/shop/audit?entityType=ai-key"))!["total"]!.GetValue<int>());
    }

    [Fact]
    public async Task TheAppsKeyServesShopsWithoutTheirOwnAndARejectedOwnKeyFallsBackToRules()
    {
        var fake = new FakeAdvisor
        {
            Answer = _ => [new AdviceDraft { Title = "Dời lương", Changes = [new DraftChange { Kind = "shift", Target = "E2", Date = "2026-11-06" }] }],
        };
        await using var app = WithAi(fake);
        using var client = await ShortShop(app);

        var usage = (await client.GetFromJsonAsync<JsonObject>("/api/shop/advice"))!;
        Assert.Equal("server", usage["keySource"]!.GetValue<string>());
        Assert.Null(usage["keyHint"]);
        await Advise(client);
        Assert.Equal(["test-key"], fake.Keys);

        (await client.PutAsJsonAsync("/api/shop/ai-key", new { apiKey = "AIzaOwnerKey-0123456789_abcdQRST" })).EnsureSuccessStatusCode();
        fake.Answer = _ => throw new AdvisorUnavailable("key rejected", keyRejected: true);
        var answer = await Advise(client, "lần khác");
        Assert.Equal("rules", answer["source"]!.GetValue<string>());
        Assert.Contains("đổi key", answer["notice"]!.GetValue<string>());
        Assert.Equal("AIzaOwnerKey-0123456789_abcdQRST", fake.Keys[^1]);
    }

    [Fact]
    public async Task WithTheOwnersKeyTheBrowserAsksGeminiAndTheServerChecksTheReply()
    {
        const string ownKey = "AQ.OwnerKey-0123456789_abcdWXYZ";
        var fake = new FakeAdvisor
        {
            Answer = _ => [new AdviceDraft { Title = "Dời lương", Changes = [new DraftChange { Kind = "shift", Target = "E2", Date = "2026-11-06" }] }],
        };
        await using var app = WithAi(fake, fromBrowser: true);
        using var client = await ShortShop(app);

        // The app's key never leaves the server.
        var server = await Advise(client);
        Assert.Equal("ai", server["source"]!.GetValue<string>());
        Assert.Null(server["relay"]);
        Assert.Equal(["test-key"], fake.Keys);

        (await client.PutAsJsonAsync("/api/shop/ai-key", new { apiKey = ownKey })).EnsureSuccessStatusCode();
        var asked = await Advise(client, "không dời lương");
        Assert.Equal("ask-ai", asked["status"]!.GetValue<string>());
        Assert.Empty(asked["options"]!.AsArray());
        var relay = asked["relay"]!;
        Assert.Equal(ownKey, relay["apiKey"]!.GetValue<string>());
        Assert.Equal("https://generativelanguage.googleapis.com/v1beta", relay["endpoint"]!.GetValue<string>());
        Assert.Equal(["gemini-flash-lite-latest", "gemini-flash-latest"], relay["models"]!.AsArray().Select(m => m!.GetValue<string>()));
        Assert.Contains("\"ref\":\"E2\"", relay["request"]!["contents"]![0]!["parts"]![0]!["text"]!.GetValue<string>());
        Assert.NotNull(relay["request"]!["generationConfig"]!["responseJsonSchema"]);
        Assert.Equal(8, asked["usage"]!["remainingToday"]!.GetValue<int>());
        Assert.Single(fake.Keys); // the server did not call Gemini with the owner's key

        var reply = """{"options":[{"title":"Dời nhập hàng","reason":"Hỏi nhà cung cấp.","changes":[{"kind":"shift","target":"E1","date":"2026-11-06"}]},{"title":"Bịa","reason":"","changes":[{"kind":"exclude","target":"E99"}]}]}""";
        var checkedReply = await Advise(client, "không dời lương", new { text = reply });
        Assert.Equal("ok", checkedReply["status"]!.GetValue<string>());
        Assert.Equal("ai", checkedReply["source"]!.GetValue<string>());
        Assert.Equal("Dời nhập hàng", checkedReply["options"]!.AsArray().Single()!["title"]!.GetValue<string>());
        Assert.Null(checkedReply["relay"]);

        // Same data, same wish: the checked answer is reused without asking again.
        var again = await Advise(client, "không dời lương");
        Assert.Equal("ai", again["source"]!.GetValue<string>());
        Assert.Null(again["relay"]);

        // Google refusing the browser's call falls back to the rules, says why, and gives the call back.
        Assert.Equal("ask-ai", (await Advise(client, "lần khác"))["status"]!.GetValue<string>());
        var failed = await Advise(client, "lần khác", new { failure = "gemini-flash-lite-latest: HTTP 400 FAILED_PRECONDITION User location is not supported" });
        Assert.Equal("rules", failed["source"]!.GetValue<string>());
        Assert.Contains("FAILED_PRECONDITION", failed["notice"]!.GetValue<string>());
        Assert.Equal(8, failed["usage"]!["remainingToday"]!.GetValue<int>());

        var rejected = await Advise(client, "lần nữa", new { failure = "key rejected", keyRejected = true });
        Assert.Contains("đổi key", rejected["notice"]!.GetValue<string>());

        var nonsense = await Advise(client, "lần cuối", new { text = "not json" });
        Assert.Equal("rules", nonsense["source"]!.GetValue<string>());
        Assert.Single(fake.Keys);
    }
}
