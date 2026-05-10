import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { load } from "@tauri-apps/plugin-store";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";

interface Transcript {
  id: string;
  text: string;
  timestamp_ms: number;
  duration_ms: number;
}

function fmt(ms: number) {
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dur(ms: number) {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

export default function HistoryPage() {
  const [items, setItems] = useState<Transcript[]>([]);
  const [query, setQuery] = useState("");

  // Load persisted history from store on mount
  useEffect(() => {
    load("history.json", { autoSave: false, defaults: {} })
      .then(async (store) => {
        const keys = await store.keys();
        const loaded: Transcript[] = [];
        for (const key of keys) {
          const v = await store.get<{
            text: string;
            timestamp_ms: number;
            duration_ms: number;
          }>(key);
          if (v) loaded.push({ id: key, ...v });
        }
        loaded.sort((a, b) => b.timestamp_ms - a.timestamp_ms);
        setItems(loaded);
      })
      .catch(() => {});
  }, []);

  // Append new utterances as they arrive live
  useEffect(() => {
    const unlisten = listen<string>("voime-utterance", (e) => {
      try {
        const p = JSON.parse(e.payload) as {
          transcript: string;
          timestamp_ms: number;
          duration_ms: number;
        };
        const item: Transcript = {
          id: String(p.timestamp_ms),
          text: p.transcript,
          timestamp_ms: p.timestamp_ms,
          duration_ms: p.duration_ms,
        };
        setItems((prev) => [item, ...prev]);
      } catch {
        /* ignore parse errors */
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const filtered = items.filter((t) =>
    t.text.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div>
      <h1 className="text-lg font-semibold mb-1">History</h1>
      <p className="text-sm text-muted-foreground mb-6">
        All your transcriptions, searchable.
      </p>

      <div className="relative mb-6">
        <Search
          size={14}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
        />
        <Input
          className="pl-8"
          placeholder="Search transcriptions…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-sm text-muted-foreground">
          <p>No transcriptions yet.</p>
          <p className="mt-1 text-xs">Press ⌃⌥Space to start recording.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {filtered.map((t) => (
            <div key={t.id}>
              <p className="text-xs text-muted-foreground mb-1">
                {fmt(t.timestamp_ms)} · {dur(t.duration_ms)}
              </p>
              <Card>
                <CardContent className="pt-3 text-sm leading-relaxed">
                  {t.text}
                </CardContent>
              </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
