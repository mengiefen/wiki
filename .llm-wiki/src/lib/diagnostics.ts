import { mkdir, appendFile } from "node:fs/promises";
import { join } from "node:path";

export interface DiagnosticEntry {
  event: string;
  message: string;
  /** Optional sessionId for context. */
  sessionId?: string;
}

export interface DiagnosticsConfig {
  sink: "stderr" | "file" | "both";
}

type StderrWriter = (line: string) => void;

/**
 * Persist a diagnostic record according to the configured sink.
 *
 * - "stderr": one prefixed line on stderr (lossy on restart).
 * - "file": JSONL append at `<wikiRoot>/daily/.diagnostics.jsonl`.
 * - "both": stderr AND file.
 */
export async function writeDiagnostic(
  config: DiagnosticsConfig,
  wikiRoot: string,
  entry: DiagnosticEntry,
  stderr: StderrWriter = (line) => process.stderr.write(line),
): Promise<void> {
  const record = { timestamp: Date.now(), ...entry };

  if (config.sink === "stderr" || config.sink === "both") {
    stderr(`[aha-wiki] ${entry.event}: ${entry.message}\n`);
  }

  if (config.sink === "file" || config.sink === "both") {
    const dir = join(wikiRoot, "daily");
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, ".diagnostics.jsonl"), JSON.stringify(record) + "\n", "utf8");
  }
}
