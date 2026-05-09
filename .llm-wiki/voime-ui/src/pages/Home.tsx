import { Card, CardContent } from "@/components/ui/card";
import { CheckCircle2, Circle } from "lucide-react";

export default function HomePage() {
  const stats = [
    { value: "0", label: "Recordings today" },
    { value: "0", label: "Words transcribed" },
    { value: "0 min", label: "Time saved" },
    { value: "0", label: "Apps used" },
  ];

  const checklist = [
    { label: "Start your first recording", done: false, hint: "Press ⌃⌥Space" },
    {
      label: "Configure cursor injection",
      done: false,
      hint: "Go to Settings",
    },
    {
      label: "Choose a transcription model",
      done: false,
      hint: "Go to Models",
    },
  ];

  return (
    <div>
      <h1 className="text-lg font-semibold mb-1">Home</h1>
      <p className="text-sm text-muted-foreground mb-6">
        Your transcription activity at a glance.
      </p>

      {/* Stats grid */}
      <div className="grid grid-cols-2 gap-3 mb-8">
        {stats.map((s) => (
          <Card key={s.label} size="sm">
            <CardContent className="flex flex-col gap-0.5 pt-0">
              <span className="text-2xl font-bold">{s.value}</span>
              <span className="text-xs text-muted-foreground">{s.label}</span>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Get started checklist */}
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
        Get started
      </p>
      <div className="flex flex-col gap-2">
        {checklist.map((item) => (
          <Card key={item.label} size="sm">
            <CardContent className="flex items-center justify-between pt-0">
              <div>
                <div className="text-sm font-medium">{item.label}</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {item.hint}
                </div>
              </div>
              {item.done ? (
                <CheckCircle2
                  size={16}
                  className="text-primary flex-shrink-0"
                />
              ) : (
                <Circle
                  size={16}
                  className="text-muted-foreground/40 flex-shrink-0"
                />
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
