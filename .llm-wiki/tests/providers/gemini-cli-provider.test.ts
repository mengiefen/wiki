/**
 * Unit tests for GeminiCliProvider.
 *
 * All tests use the injectable processFactory to avoid spawning any real
 * `gemini` subprocess. The fake line stream yields NDJSON lines synchronously.
 */

import { describe, expect, it } from "vitest";
import {
  GeminiCliProvider,
  type GeminiCliLineStream,
  type GeminiCliProcessFactory,
} from "../../src/lib/providers/gemini-cli-provider.js";
import { WikiProviderError } from "../../src/lib/llm-provider.js";

// ---------------------------------------------------------------------------
// Fake line stream helpers
// ---------------------------------------------------------------------------

function makeLineStream(lines: string[], exitCode = 0): GeminiCliLineStream {
  return {
    exitCodePromise: Promise.resolve(exitCode),
    async *[Symbol.asyncIterator]() {
      for (const line of lines) {
        yield line;
      }
    },
  };
}

function initLine(model = "gemini-2.5-flash", sessionId = "sess-123"): string {
  return JSON.stringify({ type: "init", model, session_id: sessionId });
}

function msgLine(content: string, role = "assistant", delta = true): string {
  return JSON.stringify({ type: "message", role, content, delta });
}

function resultLine(
  status: "success" | "error" = "success",
  stats?: object,
  error?: string,
): string {
  return JSON.stringify({ type: "result", status, stats, error });
}

function makeFactory(
  lines: string[],
  exitCode = 0,
  captureArgs?: { value?: string[] },
): GeminiCliProcessFactory {
  return (opts) => {
    if (captureArgs) captureArgs.value = opts.args;
    return makeLineStream(lines, exitCode);
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GeminiCliProvider", () => {
  // 1. Identity
  it("has name 'gemini_cli'", () => {
    expect(new GeminiCliProvider().name).toBe("gemini_cli");
  });

  // 2. Capabilities
  it("reports correct capabilities", () => {
    const caps = new GeminiCliProvider().capabilities();
    expect(caps.streaming).toBe(true);
    expect(caps.tools).toBe(false);
    expect(caps.thinking).toBe(false);
    expect(caps.vision).toBe(false);
    expect(caps.modelListing).toBe(false);
    expect(caps.caching).toBe(false);
  });

  // 3. complete() happy path — concatenates delta messages
  it("complete() returns concatenated assistant delta content", async () => {
    const lines = [
      initLine(),
      msgLine("Hello, "),
      msgLine("world!"),
      resultLine("success", { input_tokens: 10, output_tokens: 5, total_tokens: 15 }),
    ];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const result = await provider.complete({ messages: [{ role: "user", content: "Hi" }] });

    expect(result.text).toBe("Hello, world!");
    expect(result.stopReason).toBe("stop");
    expect(result.provider).toBe("gemini_cli");
  });

  // 4. complete() usage extracted from result line stats
  it("complete() populates usage from stats", async () => {
    const lines = [
      initLine(),
      msgLine("ok"),
      resultLine("success", { input_tokens: 100, output_tokens: 50, total_tokens: 150 }),
    ];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const result = await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(result.usage).toEqual({
      input: 100,
      output: 50,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 150,
    });
  });

  // 5. complete() model from init line
  it("complete() reflects model from init line in result", async () => {
    const lines = [initLine("gemini-2.5-pro"), msgLine("hi"), resultLine()];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    expect(result.model).toBe("gemini-2.5-pro");
  });

  // 6. complete() session_id captured from init line (model confirmed)
  it("complete() captures model from init line even when session_id present", async () => {
    const lines = [initLine("gemini-2.5-flash", "my-session-abc"), msgLine("ok"), resultLine()];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const result = await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(result.model).toBe("gemini-2.5-flash");
    expect(result.stopReason).toBe("stop");
  });

  // 7. complete() result status=error → stopReason error
  it("complete() returns error when result status is 'error'", async () => {
    const lines = [initLine(), resultLine("error", undefined, "Context limit exceeded")];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const result = await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toContain("Context limit exceeded");
  });

  // 8. complete() process exits with non-zero and no result line
  it("complete() returns error when process exits non-zero without result line", async () => {
    const lines = ["Warning: something failed"];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines, 1) });

    const result = await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toContain("exited with code 1");
  });

  // 9. complete() skips non-JSON lines gracefully
  it("complete() silently skips non-JSON lines", async () => {
    const lines = [
      "Warning: 256-color support not detected.",
      "YOLO mode is enabled.",
      initLine(),
      msgLine("answer"),
      resultLine(),
    ];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const result = await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(result.text).toBe("answer");
    expect(result.stopReason).toBe("stop");
  });

  // 10. complete() empty response (no delta messages)
  it("complete() handles empty response gracefully", async () => {
    const lines = [initLine(), resultLine()];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    expect(result.text).toBe("");
    expect(result.stopReason).toBe("stop");
  });

  // 11. complete() multi-turn folding with Human/Assistant labels
  it("complete() folds multi-turn history into labeled prompt", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines, 0, captured) });

    await provider.complete({
      messages: [
        { role: "user", content: "First question?" },
        { role: "assistant", content: "First answer." },
        { role: "user", content: "Second question?" },
      ],
    });

    const prompt = captured.value?.[1] ?? ""; // args[1] is the value after "-p"
    expect(prompt).toContain("Human: First question?");
    expect(prompt).toContain("Assistant: First answer.");
    expect(prompt).toContain("Human: Second question?");
  });

  // 12. complete() system prompt included
  it("complete() includes system prompt with [System] prefix", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines, 0, captured) });

    await provider.complete({
      systemPrompt: "You are a legal assistant.",
      messages: [{ role: "user", content: "Help me." }],
    });

    const prompt = captured.value?.[1] ?? "";
    expect(prompt).toContain("[System]");
    expect(prompt).toContain("You are a legal assistant.");
  });

  // 13. complete() passes model as -m flag
  it("complete() passes model to -m CLI arg", async () => {
    const lines = [initLine("gemini-2.5-pro"), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      model: "gemini-2.5-pro",
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(captured.value).toContain("gemini-2.5-pro");
    const mIdx = captured.value?.indexOf("-m") ?? -1;
    expect(captured.value?.[mIdx + 1]).toBe("gemini-2.5-pro");
  });

  // 14. complete() args include stream-json, skip-trust, -y
  it("complete() always passes --output-format stream-json and --skip-trust", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines, 0, captured) });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    expect(captured.value).toContain("--output-format");
    expect(captured.value).toContain("stream-json");
    expect(captured.value).toContain("--skip-trust");
    expect(captured.value).toContain("-y");
  });

  // 15. complete() per-call model override
  it("complete() per-call model override takes precedence over provider option", async () => {
    const lines = [initLine("gemini-2.5-flash"), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      model: "gemini-2.5-pro",
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete(
      { messages: [{ role: "user", content: "hi" }] },
      { model: "gemini-2.5-flash" },
    );

    const mIdx = captured.value?.indexOf("-m") ?? -1;
    expect(captured.value?.[mIdx + 1]).toBe("gemini-2.5-flash");
  });

  // 16. stream() yields start → text_delta × n → done
  it("stream() yields start, text_delta events, then done", async () => {
    const lines = [
      initLine(),
      msgLine("Alpha"),
      msgLine(" Beta"),
      resultLine("success", { input_tokens: 5, output_tokens: 2, total_tokens: 7 }),
    ];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const events = [];
    for await (const e of provider.stream({ messages: [{ role: "user", content: "test" }] })) {
      events.push(e);
    }

    const types = events.map((e) => e.type);
    expect(types[0]).toBe("start");
    expect(types).toContain("text_delta");
    expect(types[types.length - 1]).toBe("done");

    const deltas = events
      .filter((e) => e.type === "text_delta")
      .map((e) => (e as { delta: string }).delta);
    expect(deltas).toEqual(["Alpha", " Beta"]);
  });

  // 17. stream() yields error event on non-zero exit
  it("stream() yields error event when process exits non-zero", async () => {
    const lines = ["Not JSON. Something went wrong."];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines, 2) });

    const events = [];
    for await (const e of provider.stream({ messages: [{ role: "user", content: "test" }] })) {
      events.push(e);
    }

    const errorEvent = events.find((e) => e.type === "error");
    expect(errorEvent).toBeDefined();
  });

  // 18. stream() yields error event on result status=error
  it("stream() yields error event when result status is 'error'", async () => {
    const lines = [initLine(), resultLine("error", undefined, "Quota exceeded")];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const events = [];
    for await (const e of provider.stream({ messages: [{ role: "user", content: "test" }] })) {
      events.push(e);
    }

    const errorEvent = events.find((e) => e.type === "error");
    expect(errorEvent).toBeDefined();
    expect(
      ((errorEvent as { result?: { errorMessage?: string } })?.result?.errorMessage),
    ).toContain("Quota exceeded");
  });

  // 19. complete() process factory throws WikiProviderError
  it("complete() returns error result when factory throws WikiProviderError", async () => {
    const factory: GeminiCliProcessFactory = () => {
      throw new WikiProviderError("gemini_cli", "gemini binary not found");
    };
    const provider = new GeminiCliProvider({ processFactory: factory });

    const result = await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toContain("gemini binary not found");
  });

  // 20. complete() user message with non-delta assistant message ignored
  it("complete() ignores non-delta assistant messages", async () => {
    const lines = [
      initLine(),
      JSON.stringify({ type: "message", role: "assistant", content: "IGNORE THIS", delta: false }),
      msgLine("keep this"),
      resultLine(),
    ];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    expect(result.text).toBe("keep this");
  });

  // 21. complete() result with no stats → usage undefined
  it("complete() returns undefined usage when no stats in result", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine("success", undefined)];
    const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

    const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    expect(result.usage).toBeUndefined();
  });

  // ---------------------------------------------------------------------------
  // D1: Agent flag passthrough tests
  // ---------------------------------------------------------------------------

  // 22. approvalMode set → --approval-mode flag, no -y
  it("buildArgs: approvalMode 'auto_edit' adds --approval-mode flag and omits -y", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      approvalMode: "auto_edit",
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    const args = captured.value ?? [];
    const modeIdx = args.indexOf("--approval-mode");
    expect(modeIdx).toBeGreaterThan(-1);
    expect(args[modeIdx + 1]).toBe("auto_edit");
    expect(args).not.toContain("-y");
  });

  // 23. approvalMode "plan" is forwarded correctly
  it("buildArgs: approvalMode 'plan' → --approval-mode plan", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      approvalMode: "plan",
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    const args = captured.value ?? [];
    const modeIdx = args.indexOf("--approval-mode");
    expect(args[modeIdx + 1]).toBe("plan");
    expect(args).not.toContain("-y");
  });

  // 24. sandbox: true → --sandbox flag present
  it("buildArgs: sandbox true adds --sandbox flag", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      sandbox: true,
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    expect(captured.value).toContain("--sandbox");
  });

  // 25. sandbox: false → no --sandbox flag
  it("buildArgs: sandbox false omits --sandbox flag", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      sandbox: false,
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    expect(captured.value).not.toContain("--sandbox");
  });

  // 26. policy → --policy <path>
  it("buildArgs: policy adds --policy flag", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      policy: "/etc/gemini/policy.json",
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    const args = captured.value ?? [];
    const idx = args.indexOf("--policy");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("/etc/gemini/policy.json");
  });

  // 27. adminPolicy → --admin-policy <path>
  it("buildArgs: adminPolicy adds --admin-policy flag", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      adminPolicy: "/etc/gemini/admin-policy.json",
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    const args = captured.value ?? [];
    const idx = args.indexOf("--admin-policy");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("/etc/gemini/admin-policy.json");
  });

  // 28. allowedMcpServerNames → --allowed-mcp-server-names name1,name2
  it("buildArgs: allowedMcpServerNames adds --allowed-mcp-server-names flag", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      allowedMcpServerNames: ["my-mcp", "other-mcp"],
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    const args = captured.value ?? [];
    const idx = args.indexOf("--allowed-mcp-server-names");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("my-mcp,other-mcp");
  });

  // 29. extensions → --extensions ext1,ext2
  it("buildArgs: extensions adds --extensions flag", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      extensions: ["code-assist", "web-search"],
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    const args = captured.value ?? [];
    const idx = args.indexOf("--extensions");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("code-assist,web-search");
  });

  // 30. resume "latest" → --resume latest
  it("buildArgs: resume 'latest' adds --resume latest", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      resume: "latest",
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    const args = captured.value ?? [];
    const idx = args.indexOf("--resume");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("latest");
  });

  // 31. resume with numeric session index
  it("buildArgs: resume 3 adds --resume 3", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      resume: 3,
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    const args = captured.value ?? [];
    const idx = args.indexOf("--resume");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("3");
  });

  // 32. sessionId → --session-id <id>
  it("buildArgs: sessionId adds --session-id flag", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      sessionId: "my-custom-session-uuid",
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    const args = captured.value ?? [];
    const idx = args.indexOf("--session-id");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("my-custom-session-uuid");
  });

  // 33. includeDirectories → repeated --include-directories flags
  it("buildArgs: includeDirectories adds one --include-directories per entry", async () => {
    const lines = [initLine(), msgLine("ok"), resultLine()];
    const captured: { value?: string[] } = {};
    const provider = new GeminiCliProvider({
      includeDirectories: ["/src", "/docs"],
      processFactory: makeFactory(lines, 0, captured),
    });

    await provider.complete({ messages: [{ role: "user", content: "hi" }] });

    const args = captured.value ?? [];
    const indices = args.reduce<number[]>((acc, a, i) => {
      if (a === "--include-directories") acc.push(i);
      return acc;
    }, []);
    expect(indices).toHaveLength(2);
    expect(args[indices[0] + 1]).toBe("/src");
    expect(args[indices[1] + 1]).toBe("/docs");
  });

  // tool_use events
  describe("tool_use / tool_result events", () => {
    const toolUseLine = JSON.stringify({
      type: "tool_use",
      id: "call_abc",
      name: "read_file",
      input: { path: "src/main.ts" },
    });
    const toolResultLine = JSON.stringify({
      type: "tool_result",
      tool_use_id: "call_abc",
      content: "export function main() {}",
    });

    it("complete() includes tool calls in result content", async () => {
      const lines = [
        initLine(),
        toolUseLine,
        toolResultLine,
        msgLine("Done."),
        resultLine("success", { input_tokens: 10, output_tokens: 5 }),
      ];
      const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });
      const result = await provider.complete({ messages: [{ role: "user", content: "go" }] });

      expect(result.stopReason).toBe("stop");
      const toolBlock = result.content.find((b) => b.type === "tool_call");
      expect(toolBlock).toBeDefined();
      expect((toolBlock as { name: string }).name).toBe("read_file");
      expect((toolBlock as { id: string }).id).toBe("call_abc");
    });

    it("stream() yields tool_call_done events for tool_use lines", async () => {
      const lines = [
        initLine(),
        toolUseLine,
        msgLine("Done."),
        resultLine("success"),
      ];
      const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

      const events = [];
      for await (const event of provider.stream({ messages: [{ role: "user", content: "go" }] })) {
        events.push(event);
      }

      const toolDone = events.find((e) => e.type === "tool_call_done");
      expect(toolDone).toBeDefined();
      expect((toolDone as { toolCall: { name: string } }).toolCall.name).toBe("read_file");
      expect((toolDone as { toolCall: { id: string } }).toolCall.id).toBe("call_abc");
    });

    it("stream() final result includes tool calls in content", async () => {
      const lines = [
        initLine(),
        toolUseLine,
        resultLine("success"),
      ];
      const provider = new GeminiCliProvider({ processFactory: makeFactory(lines) });

      let finalResult = null;
      for await (const event of provider.stream({ messages: [{ role: "user", content: "go" }] })) {
        if (event.type === "done") finalResult = event.result;
      }

      expect(finalResult).not.toBeNull();
      const toolBlock = finalResult!.content.find((b: { type: string }) => b.type === "tool_call");
      expect(toolBlock).toBeDefined();
    });
  });
});
