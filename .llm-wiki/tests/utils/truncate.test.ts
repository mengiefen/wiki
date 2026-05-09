import { describe, it, expect } from "vitest";
import { capBytes, truncateJSON, escapeXML } from "../../src/lib/utils/truncate.js";

describe("capBytes", () => {
  it("returns string unchanged when it fits within maxBytes", () => {
    expect(capBytes("hello", 100)).toBe("hello");
  });

  it("truncates to maxBytes with ellipsis when over budget", () => {
    const result = capBytes("hello world", 8);
    expect(Buffer.byteLength(result)).toBeLessThanOrEqual(8);
    expect(result.endsWith("...")).toBe(true);
  });

  it("returns empty string when maxBytes is 0", () => {
    expect(capBytes("hello", 0)).toBe("");
  });

  it("handles multibyte UTF-8 characters safely (no splitting surrogates)", () => {
    // "é" is 2 bytes in UTF-8; "café" = 5 bytes
    const result = capBytes("café", 4);
    expect(Buffer.byteLength(result)).toBeLessThanOrEqual(4);
  });

  it("returns ellipsis when maxBytes exactly equals marker length", () => {
    const result = capBytes("long string here", 3);
    expect(Buffer.byteLength(result)).toBeLessThanOrEqual(3);
  });

  it("exact fit returns string unchanged without truncation marker", () => {
    const str = "abc";
    const bytes = Buffer.byteLength(str);
    expect(capBytes(str, bytes)).toBe("abc");
  });
});

describe("truncateJSON", () => {
  it("returns full JSON when it fits", () => {
    const result = truncateJSON({ key: "value" }, 1000);
    expect(result).toBe(JSON.stringify({ key: "value" }, null, 2));
  });

  it("truncates with marker when over budget", () => {
    const big = { data: "x".repeat(500) };
    const result = truncateJSON(big, 50);
    expect(Buffer.byteLength(result)).toBeLessThanOrEqual(50);
    expect(result).toContain("[truncated]");
  });

  it("serializes null as 'null'", () => {
    expect(truncateJSON(null, 100)).toBe("null");
  });

  it("compact mode when indent=0", () => {
    const result = truncateJSON({ a: 1 }, 1000, 0);
    expect(result).toBe('{"a":1}');
  });

  it("truncates to hard byte budget", () => {
    const result = truncateJSON({ x: "y".repeat(1000) }, 100);
    expect(Buffer.byteLength(result)).toBeLessThanOrEqual(100);
  });
});

describe("escapeXML", () => {
  it("escapes & < > \" '", () => {
    expect(escapeXML('a & b < c > "d" \'e\'')).toBe(
      "a &amp; b &lt; c &gt; &quot;d&quot; &apos;e&apos;"
    );
  });

  it("returns plain string unchanged when no special chars", () => {
    expect(escapeXML("hello world")).toBe("hello world");
  });

  it("escapes multiple occurrences in one pass", () => {
    expect(escapeXML("<<>>")).toBe("&lt;&lt;&gt;&gt;");
  });
});
