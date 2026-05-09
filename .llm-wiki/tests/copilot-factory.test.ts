import { describe, expect, it, vi } from "vitest";
import { runHeadlessPrompt } from "../src/lib/copilot.js";

interface FakeSession {
  sendAndWait: (opts: { prompt: string }) => Promise<{ data: { content: string } } | null>;
  disconnect: () => Promise<void>;
}

interface FakeClient {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  createSession: (cfg: { onPermissionRequest: unknown; model?: string }) => Promise<FakeSession>;
}

describe("runHeadlessPrompt", () => {
  it("starts client, sends prompt, returns assistant content, and cleans up", async () => {
    const sendAndWait = vi
      .fn()
      .mockResolvedValue({ data: { content: "extracted notes" } });
    const disconnect = vi.fn().mockResolvedValue(undefined);
    const start = vi.fn().mockResolvedValue(undefined);
    const stop = vi.fn().mockResolvedValue(undefined);
    const createSession = vi.fn(async () => ({ sendAndWait, disconnect } as FakeSession));

    const fakeClient: FakeClient = { start, stop, createSession };

    const out = await runHeadlessPrompt("Extract decisions.", {
      clientFactory: () => fakeClient as never,
      model: "gpt-5",
    });

    expect(start).toHaveBeenCalledOnce();
    expect(createSession).toHaveBeenCalledOnce();
    expect(sendAndWait).toHaveBeenCalledWith({ prompt: "Extract decisions." }, 300_000);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(out).toBe("extracted notes");
  });

  it("returns empty string if assistant response is null", async () => {
    const sendAndWait = vi.fn().mockResolvedValue(null);
    const disconnect = vi.fn().mockResolvedValue(undefined);
    const start = vi.fn().mockResolvedValue(undefined);
    const stop = vi.fn().mockResolvedValue(undefined);
    const createSession = vi.fn(async () => ({ sendAndWait, disconnect } as FakeSession));

    const out = await runHeadlessPrompt("test", {
      clientFactory: () => ({ start, stop, createSession } as unknown as FakeClient) as never,
    });

    expect(out).toBe("");
    expect(stop).toHaveBeenCalledOnce();
  });

  it("stops client even if sendAndWait throws", async () => {
    const sendAndWait = vi.fn().mockRejectedValue(new Error("boom"));
    const disconnect = vi.fn().mockResolvedValue(undefined);
    const start = vi.fn().mockResolvedValue(undefined);
    const stop = vi.fn().mockResolvedValue(undefined);
    const createSession = vi.fn(async () => ({ sendAndWait, disconnect } as FakeSession));

    await expect(
      runHeadlessPrompt("x", {
        clientFactory: () => ({ start, stop, createSession } as unknown as FakeClient) as never,
      }),
    ).rejects.toThrow("boom");

    expect(stop).toHaveBeenCalledOnce();
  });
});
