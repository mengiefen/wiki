import { useEffect, useState } from "react";
import { load } from "@tauri-apps/plugin-store";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

export default function SettingsPage() {
  const [inject, setInject] = useState(false);
  const [injectDelayMs, setInjectDelayMs] = useState(500);
  const [injectSuffix, setInjectSuffix] = useState(" ");
  const [llmOn, setLlmOn] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState("");

  useEffect(() => {
    load("settings.json", { autoSave: true, defaults: {} }).then(
      async (store) => {
        const inj = await store.get<boolean>("inject");
        const delay = await store.get<number>("inject_delay_ms");
        const suffix = await store.get<string>("inject_suffix");
        const llm = await store.get<boolean>("llm_on");
        const prompt = await store.get<string>("system_prompt");
        if (inj !== null && inj !== undefined) setInject(inj);
        if (delay !== null && delay !== undefined) setInjectDelayMs(delay);
        if (suffix !== null && suffix !== undefined) setInjectSuffix(suffix);
        if (llm !== null && llm !== undefined) setLlmOn(llm);
        if (prompt !== null && prompt !== undefined) setSystemPrompt(prompt);
      },
    );
  }, []);

  const save = async (key: string, value: unknown) => {
    const store = await load("settings.json", { autoSave: true, defaults: {} });
    await store.set(key, value);
  };

  return (
    <div>
      <h1 className="text-lg font-semibold mb-1">Settings</h1>
      <p className="text-sm text-muted-foreground mb-6">
        Keyboard shortcuts, injection, and application settings.
      </p>

      {/* Keyboard shortcuts */}
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
        Keyboard shortcuts
      </p>
      <div className="flex flex-col gap-2 mb-6">
        {[
          { action: "Toggle recording", shortcut: "⌃⌥Space" },
          { action: "Cancel & hide", shortcut: "Escape" },
        ].map((row) => (
          <Card key={row.action} size="sm">
            <CardContent className="flex items-center justify-between pt-0">
              <span className="text-sm font-medium">{row.action}</span>
              <Badge variant="secondary" className="font-mono">
                {row.shortcut}
              </Badge>
            </CardContent>
          </Card>
        ))}
      </div>

      <Separator className="my-5" />

      {/* Cursor injection */}
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
        Cursor injection
      </p>
      <p className="text-xs text-muted-foreground leading-relaxed mb-4">
        When enabled, voime pastes the transcript at the current cursor position
        via clipboard + ⌘V after recording. Requires{" "}
        <strong>Accessibility</strong> permission in System Settings → Privacy
        &amp; Security.
      </p>

      <div className="flex items-center justify-between mb-5">
        <div>
          <Label htmlFor="inject-toggle" className="text-sm font-medium">
            Inject at cursor
          </Label>
          <p className="text-xs text-muted-foreground mt-0.5">
            Type result at current cursor position
          </p>
        </div>
        <Switch
          id="inject-toggle"
          checked={inject}
          onCheckedChange={(v) => {
            setInject(v);
            save("inject", v);
          }}
        />
      </div>

      <div
        className="flex flex-col gap-1.5 mb-5"
        style={{ opacity: inject ? 1 : 0.45 }}
      >
        <div className="flex items-center justify-between">
          <Label htmlFor="inject-delay" className="text-sm font-medium">
            Inject delay
          </Label>
          <span className="text-xs tabular-nums text-muted-foreground">
            {injectDelayMs} ms
          </span>
        </div>
        <Slider
          min={0}
          max={5000}
          step={50}
          value={[injectDelayMs]}
          disabled={!inject}
          onValueChange={(v) => {
            const val = Array.isArray(v) ? v[0] : v;
            setInjectDelayMs(val as number);
            save("inject_delay_ms", val);
          }}
        />
        <p className="text-xs text-muted-foreground">
          Time to wait after recording ends before pasting.
        </p>
      </div>

      <div
        className="flex flex-col gap-1.5 mb-5"
        style={{ opacity: inject ? 1 : 0.45 }}
      >
        <Label htmlFor="inject-suffix" className="text-sm font-medium">
          Inject suffix
        </Label>
        <Input
          id="inject-suffix"
          type="text"
          value={injectSuffix}
          disabled={!inject}
          maxLength={8}
          className="w-32"
          onChange={(e) => {
            setInjectSuffix(e.target.value);
            save("inject_suffix", e.target.value);
          }}
        />
        <p className="text-xs text-muted-foreground">
          String appended after each injected transcript (default: single
          space).
        </p>
      </div>

      <Separator className="my-5" />

      {/* LLM polish */}
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
        LLM polish
      </p>

      <div className="flex items-center justify-between mb-5">
        <div>
          <Label htmlFor="llm-toggle" className="text-sm font-medium">
            Enable LLM polish
          </Label>
          <p className="text-xs text-muted-foreground mt-0.5">
            Post-process transcripts with a language model via llm.json
          </p>
        </div>
        <Switch
          id="llm-toggle"
          checked={llmOn}
          onCheckedChange={(v) => {
            setLlmOn(v);
            save("llm_on", v);
          }}
        />
      </div>

      <div
        className="flex flex-col gap-1.5 mb-5"
        style={{ opacity: llmOn ? 1 : 0.45 }}
      >
        <Label htmlFor="system-prompt" className="text-sm font-medium">
          System prompt
        </Label>
        <Textarea
          id="system-prompt"
          rows={4}
          disabled={!llmOn}
          placeholder="You are a concise note-taker. Fix grammar and punctuation without changing meaning."
          value={systemPrompt}
          onChange={(e) => {
            setSystemPrompt(e.target.value);
            save("system_prompt", e.target.value);
          }}
        />
      </div>
    </div>
  );
}
