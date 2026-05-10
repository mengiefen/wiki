import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ChevronRight } from "lucide-react";

type Status = "idle" | "listening" | "recording" | "transcribing";

const BAR_COUNT = 7;

export default function App() {
  const [status, setStatus] = useState<Status>("idle");
  const [hovered, setHovered] = useState(false);
  const [bars, setBars] = useState<number[]>(Array(BAR_COUNT).fill(0.15));
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const unlisten = listen<string>("voime-status", (e) => {
      setStatus(e.payload as Status);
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
      if (status === "transcribing") {
        setBars(Array(BAR_COUNT).fill(0.4));
      } else if (status === "listening") {
        setBars(Array(BAR_COUNT).fill(0.25));
      } else {
        setBars(Array(BAR_COUNT).fill(0.15));
      }
    }
    return () => cancelAnimationFrame(rafRef.current);
  }, [status]);

  const barColor =
    status === "recording"
      ? "var(--bar-recording)"
      : status === "transcribing" || status === "listening"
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
