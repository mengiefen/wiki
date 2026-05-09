import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, DEFAULT_CONFIG } from "../src/lib/config";

describe("loadConfig", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-cfg-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("returns defaults when no config file exists", () => {
    const cfg = loadConfig(root);
    expect(cfg).toEqual(DEFAULT_CONFIG);
  });

  it("merges file values over defaults", () => {
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({
        flush: { watermarkToolCount: 50 },
        confirm: { model: "claude-sonnet-4.5" },
      }),
    );
    const cfg = loadConfig(root);
    expect(cfg.flush.watermarkToolCount).toBe(50);
    expect(cfg.confirm.model).toBe("claude-sonnet-4.5");
    // unrelated defaults preserved
    expect(cfg.flush.onSessionEnd).toBe(DEFAULT_CONFIG.flush.onSessionEnd);
    expect(cfg.linker.strategies).toEqual(DEFAULT_CONFIG.linker.strategies);
  });

  it("rejects invalid types with a clear error", () => {
    writeFileSync(join(root, "wiki.config.json"), JSON.stringify({ flush: "nope" }));
    expect(() => loadConfig(root)).toThrow(/wiki\.config\.json/);
  });

  it("supports env override WIKI_CONFIG with absolute path", () => {
    const altDir = mkdtempSync(join(tmpdir(), "wiki-altcfg-"));
    const altPath = join(altDir, "alt.json");
    writeFileSync(altPath, JSON.stringify({ diagnostics: { sink: "stderr" } }));
    const cfg = loadConfig(root, { configPath: altPath });
    expect(cfg.diagnostics.sink).toBe("stderr");
    rmSync(altDir, { recursive: true, force: true });
  });

  it("validates flush.watermarkToolCount is a positive integer or null", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ flush: { watermarkToolCount: -1 } }),
    );
    expect(() => loadConfig(root)).toThrow(/watermarkToolCount/);
  });

  it("validates linker.strategies subset", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ linker: { strategies: ["alias", "voodoo"] } }),
    );
    expect(() => loadConfig(root)).toThrow(/strategies/);
  });

  it("validates diagnostics.sink enum", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ diagnostics: { sink: "telegram" } }),
    );
    expect(() => loadConfig(root)).toThrow(/sink/);
  });

  it("validates confirm.modelStrategy enum", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ confirm: { modelStrategy: "fancy" } }),
    );
    expect(() => loadConfig(root)).toThrow(/modelStrategy/);
  });
});

// ---------------------------------------------------------------------------
// root + query sections (Gap 1 fill)
// ---------------------------------------------------------------------------

describe("loadConfig > root section", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-cfg-root-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("DEFAULT_CONFIG has root.path null", () => {
    expect(DEFAULT_CONFIG.root.path).toBeNull();
  });

  it("DEFAULT_CONFIG has root.fallback true", () => {
    expect(DEFAULT_CONFIG.root.fallback).toBe(true);
  });

  it("loads root.path from config file", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ root: { path: "/custom/treasure" } }),
    );
    const cfg = loadConfig(root);
    expect(cfg.root.path).toBe("/custom/treasure");
  });

  it("loads root.fallback: false from config file", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ root: { fallback: false } }),
    );
    expect(loadConfig(root).root.fallback).toBe(false);
  });

  it("preserves root.fallback default when only path is set", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ root: { path: "/x" } }),
    );
    expect(loadConfig(root).root.fallback).toBe(true);
  });

  it("rejects root.fallback non-boolean", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ root: { fallback: "yes" } }),
    );
    expect(() => loadConfig(root)).toThrow(/root\.fallback/);
  });

  it("rejects root.path non-string non-null", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ root: { path: 42 } }),
    );
    expect(() => loadConfig(root)).toThrow(/root\.path/);
  });
});

describe("loadConfig > query section", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-cfg-query-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("DEFAULT_CONFIG has query.rootFallback true", () => {
    expect(DEFAULT_CONFIG.query.rootFallback).toBe(true);
  });

  it("DEFAULT_CONFIG has query.rootFilter empty array", () => {
    expect(DEFAULT_CONFIG.query.rootFilter).toEqual([]);
  });

  it("loads query.rootFallback: false from config file", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ query: { rootFallback: false } }),
    );
    expect(loadConfig(root).query.rootFallback).toBe(false);
  });

  it("loads query.rootFallback: true from config file", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ query: { rootFallback: true } }),
    );
    expect(loadConfig(root).query.rootFallback).toBe(true);
  });

  it("loads query.rootFilter array from config file", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ query: { rootFilter: ["python", "fastapi"] } }),
    );
    expect(loadConfig(root).query.rootFilter).toEqual(["python", "fastapi"]);
  });

  it("preserves other query defaults when only rootFallback is set", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ query: { rootFallback: false } }),
    );
    expect(loadConfig(root).query.rootFilter).toEqual([]);
  });

  it("rejects query.rootFallback non-boolean", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ query: { rootFallback: 0 } }),
    );
    expect(() => loadConfig(root)).toThrow(/query\.rootFallback/);
  });

  it("rejects query.rootFilter non-array", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ query: { rootFilter: "python" } }),
    );
    expect(() => loadConfig(root)).toThrow(/query\.rootFilter/);
  });

  it("no config file → query.rootFallback defaults to true", () => {
    expect(loadConfig(root).query.rootFallback).toBe(true);
  });
});

describe("loadConfig — llm section", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-cfg-llm-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("default config has llm.provider === copilot", () => {
    expect(DEFAULT_CONFIG.llm.provider).toBe("copilot");
  });

  it("default config has llm.timeoutMs === 300_000", () => {
    expect(DEFAULT_CONFIG.llm.timeoutMs).toBe(300_000);
  });

  it("no config file → llm defaults are present", () => {
    const cfg = loadConfig(root);
    expect(cfg.llm.provider).toBe("copilot");
    expect(cfg.llm.timeoutMs).toBe(300_000);
  });

  it("merges llm.provider and llm.model from file", () => {
    writeFileSync(
      join(root, "wiki.config.json"),
      JSON.stringify({ llm: { provider: "openai", model: "gpt-4.1" } }),
    );
    const cfg = loadConfig(root);
    expect(cfg.llm.provider).toBe("openai");
    expect(cfg.llm.model).toBe("gpt-4.1");
    expect(cfg.llm.timeoutMs).toBe(300_000); // default preserved
  });

  it("accepts all known providers without throwing", () => {
    for (const provider of ["copilot", "openai", "anthropic", "ollama", "llama_cpp"]) {
      writeFileSync(join(root, "wiki.config.json"), JSON.stringify({ llm: { provider } }));
      expect(() => loadConfig(root)).not.toThrow();
    }
  });

  it("rejects unknown provider with clear error containing the bad value", () => {
    writeFileSync(join(root, "wiki.config.json"), JSON.stringify({ llm: { provider: "bogus-ai" } }));
    expect(() => loadConfig(root)).toThrow(/bogus-ai/);
  });

  it("rejects llm as non-object", () => {
    writeFileSync(join(root, "wiki.config.json"), JSON.stringify({ llm: "copilot" }));
    expect(() => loadConfig(root)).toThrow(/llm must be an object/);
  });

  it("rejects negative timeoutMs", () => {
    writeFileSync(join(root, "wiki.config.json"), JSON.stringify({ llm: { provider: "copilot", timeoutMs: -1 } }));
    expect(() => loadConfig(root)).toThrow(/llm\.timeoutMs/);
  });
});
