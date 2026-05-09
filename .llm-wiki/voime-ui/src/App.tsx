import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ChevronRight } from "lucide-react";

type Status = "idle" | "recording" | "transcribing";

const BAR_COUNT = 7;

export default function App() {
  const [status, setStatus] = useState<Status>("idle");
  const [hovered, setHovered] = useState(false);
  const [bars, setBars] = useState<number[]>(Array(BAR_COUNT).fill(0.15));
  const rafRef = useRef<number>(0);

  // Listen for status updates from the Rust backend
  useEffect(() => {
    const unlisten = listen<string>("voime-status", (e) => {
      const s = e.payload as Status;
      setStatus(s);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    if (status === "recording") {
      const tick = () => {
        setBars(
          Array.from(
            { length: BAR_COUNT },
            (_, i) =>
              0.15 + Math.abs(Math.sin(Date.now() / 220 + i * 0.9)) * 0.85,
          ),
        );
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } else {
      cancelAnimationFrame(rafRef.current);
      setBars(
        status === "transcribing"
          ? Array(BAR_COUNT).fill(0.4)
          : Array(BAR_COUNT).fill(0.15),
      );
    }
    return () => cancelAnimationFrame(rafRef.current);
  }, [status]);

  const barColor =
    status === "recording"
      ? "var(--bar-recording)"
      : status === "transcribing"
        ? "var(--bar-transcribing)"
        : "var(--bar-idle)";

  return (
    <div
      className="pill"
      data-tauri-drag-region
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="waveform" data-tauri-drag-region>
        {bars.map((h, i) => (
          <span
            key={i}
            className="bar"
            style={{
              height: `${h * 100}%`,
              background: barColor,
              opacity: status === "idle" ? 0.55 : 1,
            }}
          />
        ))}
      </div>

      <button
        className={`chevron ${hovered ? "visible" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          invoke("open_settings");
        }}
        title="Settings"
      >
        <ChevronRight size={11} strokeWidth={2.5} />
      </button>
    </div>
  );
}
