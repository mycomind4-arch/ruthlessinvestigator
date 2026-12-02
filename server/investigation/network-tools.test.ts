import { afterEach, describe, expect, it, vi } from "vitest";
import { executeNetworkTool } from "./network-tools.js";
import { globalAgentWorkspace } from "./agent-workspace.js";

afterEach(() => vi.unstubAllGlobals());

describe("Network research tools", () => {
  it("rejects local network targets", async () => {
    const result = await executeNetworkTool({ tool: "web_fetch", url: "http://127.0.0.1:3000/" });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Local|metadata/);
  });

  it.each([
    "http://10.0.0.5/internal",
    "http://172.16.0.1/internal",
    "http://192.168.1.1/internal",
    "http://[fd00::1]/internal",
    "http://[fe80::1]/internal",
  ])("rejects private or reserved IP literals: %s", async (url) => {
    const result = await executeNetworkTool({ tool: "web_fetch", url });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/private|Local|metadata/i);
  });

  it("validates a redirect target before making the redirected request", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "http://10.0.0.8/admin" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await executeNetworkTool({
      tool: "web_fetch",
      url: "https://example.com/start",
    });

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/private|Local|metadata/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("follows a public redirect after validating the next hop", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, {
        status: 302,
        headers: { location: "https://www.example.com/record" },
      }))
      .mockResolvedValueOnce(new Response("public record", {
        status: 200,
        headers: { "content-type": "text/plain" },
      }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await executeNetworkTool({
      tool: "web_fetch",
      url: "https://example.com/start",
    });

    expect(result.ok).toBe(true);
    expect(result.sources[0]?.content).toBe("public record");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not forward write requests across redirects", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 307,
        headers: { location: "https://other.example/receive" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await executeNetworkTool({
      tool: "http_request",
      url: "https://example.com/submit",
      method: "POST",
      body: "sensitive payload",
      allowWrite: true,
    });

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Redirects are disabled/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fails safely when search query is empty", async () => {
    const result = await executeNetworkTool({ tool: "web_search", query: "" });
    expect(result.ok).toBe(false);
    expect(result.sources).toHaveLength(0);
  });

  it("does not permit HTTP writes without explicit opt-in", async () => {
    const result = await executeNetworkTool({ tool: "http_request", url: "https://example.com", method: "POST", body: "test" });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/allowWrite/);
  });

  it("keeps write access behind a tool permission", async () => {
    const agentId = "TEST_WRITE_AGENT";
    globalAgentWorkspace.grant({ agentId, toolId: "http_request", permission: "ALLOWED", scope: "SPECIFIC_DOMAIN", scopeValue: "example.com", reason: "test" });
    const denied = await globalAgentWorkspace.execute("test-investigation", agentId, { tool: "http_request", url: "https://example.com", method: "POST", body: "test", allowWrite: false });
    expect(denied.ok).toBe(false);
    expect(denied.error).toMatch(/allowWrite/);
  });
});
