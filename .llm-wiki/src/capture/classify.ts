import type { BufferEntry } from "./buffer.js";

export type Mode = "research" | "debug" | "fix" | "feature";

const MODES: Mode[] = ["research", "debug", "fix", "feature"];

const PROMPT_KEYWORDS: Record<Mode, RegExp[]> = {
  debug: [/\berror\b/i, /stack\s?trace/i, /\bfails?\b/i, /\bregression\b/i, /\btraceback\b/i],
  fix: [/\bfix\b/i, /\bresolve\b/i, /\bpatch\b/i, /\bworkaround\b/i],
  feature: [/\bimplement\b/i, /\bdesign\b/i, /\bbuild\b/i, /\badd\s+(a|new)\b/i],
  research: [/\bcompare\b/i, /\bvs\b/i, /best\s+practice/i, /\bhow\s+does\b/i, /\bwhat\s+is\b/i],
};

const TOOL_PATTERNS: Record<Mode, RegExp[]> = {
  debug: [/^(bash|run|test|get_errors)$/i],
  fix: [/^(edit|replace|apply_patch|str_replace)$/i],
  feature: [/^(create|write|new)/i],
  research: [/^(read|fetch|search|grep|context7|list_dir|file_search|semantic_search)/i],
};

const PROMPT_WEIGHT = 2;
const TOOL_WEIGHT = 1;

/**
 * Deterministic mode classifier.
 *
 * Scores prompt-keyword matches (×2) and tool-name matches (×1) per mode and
 * returns the highest-scoring label. Ties resolve via the order in MODES.
 * Empty buffers default to "research" — the safest assumption.
 */
export function classify(buffer: BufferEntry[]): Mode {
  if (buffer.length === 0) return "research";

  const score: Record<Mode, number> = { research: 0, debug: 0, fix: 0, feature: 0 };

  for (const entry of buffer) {
    if (entry.kind === "prompt") {
      for (const mode of MODES) {
        for (const re of PROMPT_KEYWORDS[mode]) {
          if (re.test(entry.prompt)) score[mode] += PROMPT_WEIGHT;
        }
      }
    } else {
      for (const mode of MODES) {
        if (TOOL_PATTERNS[mode].some((re) => re.test(entry.toolName))) {
          score[mode] += TOOL_WEIGHT;
        }
      }
    }
  }

  let best: Mode = "research";
  let bestScore = -1;
  for (const mode of MODES) {
    if (score[mode] > bestScore) {
      best = mode;
      bestScore = score[mode];
    }
  }
  return best;
}
