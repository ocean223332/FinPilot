using System.Security.Claims;
using FinPilot.Api.Advice;
using FinPilot.Api.Shops;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace FinPilot.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/shop")]
public sealed class ShopController(ShopService service, AdviceService advice) : ControllerBase, IAsyncActionFilter
{
    private string Owner => User.FindFirstValue(ClaimTypes.NameIdentifier)!;
    [HttpGet] public Task<ShopResponse> Get(CancellationToken ct) => service.Read(Owner, ct);
    [HttpPost] public Task<ShopResponse> Create(CreateShop input, CancellationToken ct) => service.Create(Owner, input, ct);
    [HttpPut("balance")] public Task<ShopResponse> Balance(BalanceInput input, CancellationToken ct) => service.Balance(Owner, input, ct);
    [HttpPut("obligations/{id:guid}")] public Task<ShopResponse> Obligation(Guid id, ObligationInput input, CancellationToken ct) => service.SaveObligation(Owner, id, input, ct);
    [HttpDelete("obligations/{id:guid}")] public Task<ShopResponse> DeleteObligation(Guid id, CancellationToken ct) => service.DeleteObligation(Owner, id, ct);
    [HttpPost("imports")] public Task<ShopResponse> Import(ImportInput input, CancellationToken ct) => service.Import(Owner, input, ct);
    [HttpPut("scenarios/{id:guid}")] public Task<ShopResponse> Scenario(Guid id, ScenarioInput input, CancellationToken ct) => service.SaveScenario(Owner, id, input, ct);
    [HttpDelete("scenarios/{id:guid}")] public Task<ShopResponse> DeleteScenario(Guid id, CancellationToken ct) => service.DeleteScenario(Owner, id, ct);
    [HttpPut("data")] public Task<ShopResponse> Replace(ShopInput input, CancellationToken ct) => service.Replace(Owner, input, ct);
    [HttpGet("audit")]
    public Task<AuditHistoryResponse> GetAudit(
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20,
        [FromQuery] string? entityType = null,
        [FromQuery] string? action = null,
        CancellationToken ct = default) =>
        service.ReadAudit(Owner, page, pageSize, entityType, action, ct);

    // Suggestions for a coming shortage: GET says whether AI is on and how many calls are left today; POST asks for options.
    [HttpGet("advice")] public Task<AdviceUsage> AdviceUsage() => advice.Usage(Owner);
    [HttpPost("advice")] public Task<AdviceResponse> Advice(AdviceRequest input, CancellationToken ct) => advice.Suggest(Owner, input, ct);
    // The owner's own Gemini key (encrypted; only a hint is ever returned). Without one, the app's key or the built-in rules are used.
    [HttpPut("ai-key")] public Task<AdviceUsage> SaveAiKey(AiKeyInput input, CancellationToken ct) => advice.SaveKey(Owner, input, ct);
    [HttpDelete("ai-key")] public Task<AdviceUsage> RemoveAiKey(CancellationToken ct) => advice.RemoveKey(Owner, ct);

    [HttpGet("inventory")] public Task<InventoryResponse> Inventory(CancellationToken ct) => service.ReadInventory(Owner, ct);
    [HttpPut("inventory/products/{id:guid}")] public Task<InventoryResponse> Product(Guid id, ProductInput input, CancellationToken ct) => service.SaveProduct(Owner, id, input, ct);
    [HttpDelete("inventory/products/{id:guid}")] public Task<InventoryResponse> DeleteProduct(Guid id, CancellationToken ct) => service.DeleteProduct(Owner, id, ct);
    [HttpPut("inventory/documents/{id:guid}")] public Task<InventoryResponse> Document(Guid id, StockDocumentInput input, CancellationToken ct) => service.SaveDocument(Owner, id, input, ct);
    [HttpDelete("inventory/documents/{id:guid}")] public Task<InventoryResponse> DeleteDocument(Guid id, CancellationToken ct) => service.DeleteDocument(Owner, id, ct);
    [HttpGet("inventory/report")] public Task<SalesReport> Report([FromQuery] DateOnly from, [FromQuery] DateOnly to,
        CancellationToken ct, [FromQuery] string group = "day") => service.Report(Owner, from, to, group, ct);

    // Individual GETs expose only records in the caller's shop, just like full-shop reads.
    [HttpGet("obligations/{id:guid}")]
    public async Task<ActionResult<ObligationInput>> GetObligation(Guid id, CancellationToken ct)
    {
        var row = (await service.Read(Owner, ct)).Obligations.SingleOrDefault(x => x.Id == id);
        return row is null ? NotFound() : Ok(row);
    }
    [HttpGet("scenarios/{id:guid}")]
    public async Task<ActionResult<ScenarioInput>> GetScenario(Guid id, CancellationToken ct)
    {
        var row = (await service.Read(Owner, ct)).Scenarios.SingleOrDefault(x => x.Id == id);
        return row is null ? NotFound() : Ok(row);
    }

    [NonAction]
    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var executed = await next();
        if (executed.Exception is not ShopProblem error) return;
        var details = new ProblemDetails { Status = error.Status, Title = error.Message, Type = $"https://finpilot.app/problems/{error.Type}" };
        if (error.Detail is not null) details.Extensions["committedAt"] = error.Detail;
        executed.Result = new ObjectResult(details) { StatusCode = error.Status };
        executed.ExceptionHandled = true;
    }
}
