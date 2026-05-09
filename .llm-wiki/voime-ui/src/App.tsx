import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, X, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

type Status = "idle" | "recording" | "transcribing";

const BAR_COUNT = 7;

export default function App() {
  const [status, setStatus] = useState<Status>("idle");
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [bars, setBars] = useState<number[]>(Array(BAR_COUNT).fill(0.15));
  const [llmOn, setLlmOn] = useState(false);
  const [injectOn, setInjectOn] = useState(true);
  const [silence, setSilence] = useState([2000]);
  const [maxDur, setMaxDur] = useState([30]);
  const rafRef = useRef<number>(0);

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

  useEffect(() => {
    invoke(expanded ? "expand" : "collapse");
  }, [expanded]);

  const barColor =
    status === "recording"
      ? "var(--bar-recording)"
      : status === "transcribing"
        ? "var(--bar-transcribing)"
        : "var(--bar-idle)";

  if (!expanded) {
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
            setExpanded(true);
          }}
          title="Settings"
        >
          <ChevronRight size={11} strokeWidth={2.5} />
        </button>
      </div>
    );
  }

  return (
    <div className="panel">
      <div className="panel-header" data-tauri-drag-region>
        <span className="panel-title">voime</span>
        <Button
          variant="ghost"
          size="icon"
          className="close-btn"
          onClick={() => setExpanded(false)}
        >
          <X size={14} />
        </Button>
      </div>

      <div className="panel-body">
        {/* Transcript model */}
        <div className="field">
          <Label htmlFor="model-select" className="field-label">
            Transcript model
          </Label>
          <Select defaultValue="tiny.en">
            <SelectTrigger id="model-select" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="tiny.en">tiny.en</SelectItem>
              <SelectItem value="base.en">base.en</SelectItem>
              <SelectItem value="small.en">small.en</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Silence timeout */}
        <div className="field">
          <div className="field-label-row">
            <Label className="field-label">Silence timeout</Label>
            <span className="field-value">{silence[0]}ms</span>
          </div>
          <Slider
            min={500}
            max={5000}
            step={100}
            value={silence}
            onValueChange={(v) => setSilence(Array.isArray(v) ? [...v] : [v])}
          />
        </div>

        {/* Max duration */}
        <div className="field">
          <div className="field-label-row">
            <Label className="field-label">Max duration</Label>
            <span className="field-value">{maxDur[0]}s</span>
          </div>
          <Slider
            min={5}
            max={120}
            step={5}
            value={maxDur}
            onValueChange={(v) => setMaxDur(Array.isArray(v) ? [...v] : [v])}
          />
        </div>

        <div className="divider" />

        {/* LLM polish */}
        <div className="field field-inline">
          <div>
            <Label htmlFor="llm-switch" className="field-label">
              LLM polish
            </Label>
            <p className="field-hint">Post-process with language model</p>
          </div>
          <Switch id="llm-switch" checked={llmOn} onCheckedChange={setLlmOn} />
        </div>

        {/* System prompt */}
        <div className="field">
          <Label htmlFor="system-prompt" className="field-label">
            System prompt
          </Label>
          <Textarea
            id="system-prompt"
            rows={4}
            placeholder="You are a concise note-taker…"
          />
        </div>

        <div className="divider" />

        {/* Inject to cursor */}
        <div className="field field-inline">
          <div>
            <Label htmlFor="inject-switch" className="field-label">
              Inject to cursor
            </Label>
            <p className="field-hint">Type result at current cursor position</p>
          </div>
          <Switch
            id="inject-switch"
            checked={injectOn}
            onCheckedChange={setInjectOn}
          />
        </div>

        {/* Actions */}
        <div className="actions">
          <Button
            className="btn-start flex-1"
            onClick={() => setStatus("recording")}
          >
            <Play size={13} className="mr-1.5" />
            Start
          </Button>
          <Button
            variant="secondary"
            className="btn-stop flex-1"
            onClick={() => setStatus("idle")}
          >
            <Square size={13} className="mr-1.5" />
            Stop
          </Button>
        </div>
      </div>
    </div>
  );
}
