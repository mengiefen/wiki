import { describe, it, expect } from "vitest";
import { handle as preToolGuard } from "../src/hooks/handlers/pre-tool-guard";

const base = {
  timestamp: 1,
  cwd: "/x",
  sessionId: "s",
};

describe("handlers/pre-tool-guard", () => {
  it("allows safe bash commands (returns empty object)", async () => {
    const out = await preToolGuard({
      ...base,
      toolName: "bash",
      toolArgs: { command: "ls -la" },
    });
    expect(out).toEqual({});
  });

  it("denies rm -rf /", async () => {
    const out = await preToolGuard({
      ...base,
      toolName: "bash",
      toolArgs: { command: "rm -rf /" },
    });
    expect(out.permissionDecision).toBe("deny");
    expect(out.permissionDecisionReason).toMatch(/destructive/i);
  });

  it("denies git push --force origin main", async () => {
    const out = await preToolGuard({
      ...base,
      toolName: "bash",
      toolArgs: { command: "git push --force origin main" },
    });
    expect(out.permissionDecision).toBe("deny");
  });

  it("ignores non-bash tools", async () => {
    const out = await preToolGuard({
      ...base,
      toolName: "read_file",
      toolArgs: { path: "/etc/passwd" },
    });
    expect(out).toEqual({});
  });

  it("handles non-object toolArgs without crashing", async () => {
    const out = await preToolGuard({
      ...base,
      toolName: "bash",
      toolArgs: "string args",
    });
    expect(out).toEqual({});
  });
});
