import { useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";

interface Transcript {
  id: string;
  text: string;
  date: string;
  duration: string;
}

// Placeholder — will be populated from Tauri store
const MOCK: Transcript[] = [];

export default function HistoryPage() {
  const [query, setQuery] = useState("");

  const filtered = MOCK.filter((t) =>
    t.text.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div>
      <h1 className="text-lg font-semibold mb-1">History</h1>
      <p className="text-sm text-muted-foreground mb-6">
        All your transcriptions, searchable.
      </p>

      {/* Search bar */}
      <div className="relative mb-6">
        <Search
          size={14}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
        />
        <Input
          className="pl-8"
          placeholder="Search transcriptions… (⌘F)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-sm text-muted-foreground">
          <p>No transcriptions yet.</p>
          <p className="mt-1 text-xs">Press ⌘Space to start recording.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {filtered.map((t) => (
            <div key={t.id}>
              <p className="text-xs text-muted-foreground mb-1">
                {t.date} · {t.duration}
              </p>
              <Card size="sm">
                <CardContent className="pt-0 text-sm leading-relaxed">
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
