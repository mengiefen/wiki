import { useState } from "react";
import { Home, Clock, Layers, Cpu, Mic, Settings2 } from "lucide-react";
import { cn } from "@/lib/utils";
import HomePage from "./pages/Home";
import HistoryPage from "./pages/History";
import ModesPage from "./pages/Modes";
import ModelsPage from "./pages/Models";
import SoundPage from "./pages/Sound";
import SettingsPage from "./pages/Settings";

type PageId = "home" | "history" | "modes" | "models" | "sound" | "settings";

const NAV: { id: PageId; icon: React.ElementType; label: string }[] = [
  { id: "home", icon: Home, label: "Home" },
  { id: "history", icon: Clock, label: "History" },
  { id: "modes", icon: Layers, label: "Modes" },
  { id: "models", icon: Cpu, label: "Models" },
  { id: "sound", icon: Mic, label: "Sound" },
  { id: "settings", icon: Settings2, label: "Settings" },
];

export default function SettingsShell() {
  const [page, setPage] = useState<PageId>("home");

  return (
    <div className="flex h-full w-full bg-background text-foreground">
      {/* Left icon sidebar */}
      <nav className="flex w-[52px] flex-shrink-0 flex-col items-center gap-1 border-r border-border bg-card/80 py-4">
        <div className="mb-3 flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground select-none">
          v
        </div>
        {NAV.map(({ id, icon: Icon, label }) => (
          <button
            key={id}
            onClick={() => setPage(id)}
            title={label}
            className={cn(
              "flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border-none transition-colors",
              page === id
                ? "bg-accent text-foreground"
                : "bg-transparent text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )}
          >
            <Icon size={18} strokeWidth={1.75} />
          </button>
        ))}
      </nav>

      {/* Content area */}
      <main className="flex-1 overflow-y-auto p-6">
        {page === "home" && <HomePage />}
        {page === "history" && <HistoryPage />}
        {page === "modes" && <ModesPage />}
        {page === "models" && <ModelsPage />}
        {page === "sound" && <SoundPage />}
        {page === "settings" && <SettingsPage />}
      </main>
    </div>
  );
}
