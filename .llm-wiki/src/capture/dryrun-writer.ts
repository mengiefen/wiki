import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AhaCandidate } from "./aha-detect.js";
import type { LinkCandidate } from "../compile/linker.js";

export interface DryRunOptions {
  now: Date;
}

export interface DryRunCandidate {
  candidate: AhaCandidate;
  /** Linker suggestions, may be empty. Sorted by score desc. */
  links: LinkCandidate[];
}

export interface DryRunFile {
  path: string;
  body: string;
}

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

/**
 * Write each aha candidate (with optional link suggestions) as one markdown
 * file under `<wikiRoot>/_dryrun/<YYYY-MM-DD>/aha-<sessionId>-<pid>.md`.
 * Returned `body` is the exact text written so callers can run downstream
 * checks (e.g. citation validation) without re-reading the file.
 */
export async function writeDryRun(
  wikiRoot: string,
  sessionId: string,
  candidates: DryRunCandidate[],
  options: DryRunOptions,
): Promise<DryRunFile[]> {
  if (candidates.length === 0) return [];
  if (!SAFE_ID.test(sessionId)) {
    throw new Error(`unsafe sessionId: ${sessionId}`);
  }

  const day = options.now.toISOString().slice(0, 10);
  const dir = join(wikiRoot, "_dryrun", day);
  await mkdir(dir, { recursive: true });

  const written: DryRunFile[] = [];
  for (const item of candidates) {
    const cand = item.candidate;
    if (!SAFE_ID.test(cand.pid)) continue;
    const filename = `aha-${sessionId}-${cand.pid}.md`;
    const path = join(dir, filename);
    const body = render(item, sessionId, options.now);
    await writeFile(path, body, "utf8");
    written.push({ path, body });
  }
  return written;
}

function render(item: DryRunCandidate, sessionId: string, now: Date): string {
  const cand = item.candidate;
  const fm = [
    "---",
    "type: aha-candidate",
    "lifecycle: draft",
    `mode: ${cand.mode}`,
    `signal: ${cand.signal}`,
    `sessionId: ${sessionId}`,
    `pid: ${cand.pid}`,
    `evidencePid: ${cand.evidencePid}`,
    `capturedAt: ${now.toISOString()}`,
    "---",
  ].join("\n");

  const safeBody = sanitizeBody(cand.evidence);
  const linkBlock = renderLinks(item.links);
  return `${fm}\n\n# Aha candidate \`${cand.pid}\`\n\n> Mode: **${cand.mode}** · Signal: **${cand.signal}**\n\n${safeBody}\n${linkBlock}`;
}

function renderLinks(links: LinkCandidate[]): string {
  if (links.length === 0) return "";
  const lines: string[] = ["", "## Suggested links", ""];
  for (const l of links) {
    const ref = l.action === "auto" ? `[[${l.target}]]` : `\`${l.target}\``;
    lines.push(
      `- ${ref} — score: ${l.score} · action: ${l.action} · strategy: ${l.strategy} · matched: \`${l.matchedTerm}\``,
    );
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * Body sanitiser: prevents an evidence string that contains "---" on its own
 * line from terminating the frontmatter early.
 */
function sanitizeBody(text: string): string {
  return text.replace(/^---$/gm, "— —");
}
