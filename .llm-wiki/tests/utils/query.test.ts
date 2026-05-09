import { describe, it, expect } from "vitest";
import { dedupeTokens, sanitizeQuery, sanitizeTrigramQuery, STOPWORDS } from "../../src/lib/utils/query.js";

describe("dedupeTokens", () => {
  it("removes case-insensitive duplicates, keeps first occurrence", () => {
    expect(dedupeTokens(["Error", "error", "foo"])).toEqual(["Error", "foo"]);
  });

  it("returns empty array for empty input", () => {
    expect(dedupeTokens([])).toEqual([]);
  });

  it("preserves original casing of first occurrence", () => {
    expect(dedupeTokens(["Foo", "FOO", "foo"])).toEqual(["Foo"]);
  });

  it("does not dedupe tokens that differ", () => {
    expect(dedupeTokens(["a", "b", "c"])).toEqual(["a", "b", "c"]);
  });
});

describe("sanitizeQuery", () => {
  it("returns quoted tokens joined with AND by default", () => {
    expect(sanitizeQuery("authentication token")).toBe('"authentication" "token"');
  });

  it("returns OR-joined when mode is OR", () => {
    expect(sanitizeQuery("authentication token", "OR")).toBe('"authentication" OR "token"');
  });

  it("strips FTS5 special characters and tokenizes remaining words", () => {
    // Stripping quotes/parens/asterisks leaves words intact as tokens
    const result = sanitizeQuery('hello "authentication" (provider)*');
    expect(result).toContain('"hello"');
    expect(result).toContain('"authentication"');
    expect(result).toContain('"provider"');
    // The raw FTS5 special chars must not appear in the output
    expect(result).not.toMatch(/[(){}[\]*:^~]/);
  });

  it("removes FTS5 operator tokens (AND, OR, NOT, NEAR)", () => {
    expect(sanitizeQuery("foo AND bar NOT baz")).toBe('"foo" "bar" "baz"');
  });

  it("deduplicates tokens case-insensitively", () => {
    const result = sanitizeQuery("error Error ERROR");
    expect(result).toBe('"error"');
  });

  it("returns empty FTS5 safe value for empty input", () => {
    expect(sanitizeQuery("")).toBe('""');
  });

  it("falls back to all tokens when query is all stopwords", () => {
    // "the and for" — all stopwords, so fallback keeps them
    const result = sanitizeQuery("the and for");
    expect(result).toBeTruthy();
    expect(result).not.toBe('""');
  });

  it("removes stopwords when meaningful tokens exist", () => {
    // "authentication" is meaningful; "the" is a stopword
    const result = sanitizeQuery("the authentication");
    expect(result).not.toContain('"the"');
    expect(result).toContain('"authentication"');
  });
});

describe("sanitizeTrigramQuery", () => {
  it("returns empty string for input shorter than 3 chars", () => {
    expect(sanitizeTrigramQuery("ab")).toBe("");
  });

  it("returns empty string for empty input", () => {
    expect(sanitizeTrigramQuery("")).toBe("");
  });

  it("filters tokens shorter than 3 chars", () => {
    const result = sanitizeTrigramQuery("authentication ab");
    expect(result).toContain('"authentication"');
    expect(result).not.toContain('"ab"');
  });

  it("returns quoted tokens joined with AND by default", () => {
    const result = sanitizeTrigramQuery("class method");
    expect(result).toBe('"class" "method"');
  });

  it("returns OR-joined when mode is OR", () => {
    const result = sanitizeTrigramQuery("class method", "OR");
    expect(result).toBe('"class" OR "method"');
  });
});

describe("STOPWORDS", () => {
  it("contains common English stopwords", () => {
    expect(STOPWORDS.has("the")).toBe(true);
    expect(STOPWORDS.has("and")).toBe(true);
    expect(STOPWORDS.has("from")).toBe(true);
  });

  it("contains code/changelog terms", () => {
    expect(STOPWORDS.has("update")).toBe(true);
    expect(STOPWORDS.has("fix")).toBe(true);
    expect(STOPWORDS.has("test")).toBe(true);
  });

  it("does not contain technical domain terms", () => {
    expect(STOPWORDS.has("authentication")).toBe(false);
    expect(STOPWORDS.has("provider")).toBe(false);
  });
});
