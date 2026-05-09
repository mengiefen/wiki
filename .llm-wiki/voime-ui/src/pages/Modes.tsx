import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

interface Mode {
  id: string;
  name: string;
  shortcut: string;
  active: boolean;
  locked: boolean;
}

const DEFAULT_MODES: Mode[] = [
  { id: "default", name: "Default", shortcut: "⌘Space", active: true, locked: true },
  { id: "meeting", name: "Meeting", shortcut: "—", active: false, locked: false },
];

export default function ModesPage() {
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-lg font-semibold">Modes</h1>
        <Button size="sm" variant="outline" className="gap-1.5">
          <Plus size={13} />
          Create mode
        </Button>
      </div>
      <p className="text-sm text-muted-foreground mb-6">Switch between recording profiles.</p>

      <div className="flex flex-col gap-2">
        {DEFAULT_MODES.map((mode) => (
          <Card key={mode.id} size="sm">
            <CardContent className="flex items-center justify-between pt-0">
              <div className="flex items-center gap-3">
                <span
                  className="h-2 w-2 flex-shrink-0 rounded-full"
                  style={{
                    background: mode.active ? "var(--primary)" : "var(--muted-foreground)",
                    opacity: mode.active ? 1 : 0.35,
                  }}
                />
                <div>
                  <div className="text-sm font-medium">{mode.name}</div>
                  {mode.locked && (
                    <div className="text-xs text-muted-foreground mt-0.5">Built-in · cannot be deleted</div>
                  )}
                </div>
              </div>
              {mode.shortcut !== "—" && (
                <Badge variant="secondary" className="font-mono">{mode.shortcut}</Badge>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
