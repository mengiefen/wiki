import { useState, useEffect } from "react";
import { load } from "@tauri-apps/plugin-store";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { CheckCircle2 } from "lucide-react";

interface VoiceModel {
  id: string;
  name: string;
  desc: string;
  size: string;
}

interface LlmModel {
  id: string;
  name: string;
  desc: string;
}

const VOICE_MODELS: VoiceModel[] = [
  { id: "tiny.en", name: "tiny.en", desc: "Fastest, lowest accuracy", size: "~75 MB" },
  { id: "base.en", name: "base.en", desc: "Balanced speed and accuracy", size: "~142 MB" },
  { id: "small.en", name: "small.en", desc: "Highest accuracy, slower", size: "~466 MB" },
];

const LLM_MODELS: LlmModel[] = [
  { id: "none", name: "None", desc: "Raw Whisper output, no post-processing" },
  { id: "local", name: "Local (llm.json)", desc: "OpenAI-compatible endpoint defined in llm.json" },
];

export default function ModelsPage() {
  const [voiceModel, setVoiceModel] = useState("tiny.en");
  const [llmModel, setLlmModel] = useState("none");

  useEffect(() => {
    load("settings.json", { autoSave: true, defaults: {} }).then(async (store) => {
      const vm = await store.get<string>("voice_model");
      const lm = await store.get<string>("llm_model");
      if (vm) setVoiceModel(vm);
      if (lm) setLlmModel(lm);
    });
  }, []);

  const saveVoiceModel = async (id: string) => {
    setVoiceModel(id);
    const store = await load("settings.json", { autoSave: true, defaults: {} });
    await store.set("voice_model", id);
  };

  const saveLlmModel = async (id: string) => {
    setLlmModel(id);
    const store = await load("settings.json", { autoSave: true, defaults: {} });
    await store.set("llm_model", id);
  };

  return (
    <div>
      <h1 className="text-lg font-semibold mb-1">Models</h1>
      <p className="text-sm text-muted-foreground mb-6">Choose transcription and language models.</p>

      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Voice models</p>
      <div className="grid grid-cols-3 gap-3 mb-8">
        {VOICE_MODELS.map((m) => (
          <Card
            key={m.id}
            size="sm"
            onClick={() => saveVoiceModel(m.id)}
            className={cn(
              "cursor-pointer transition-colors hover:ring-1 hover:ring-ring",
              voiceModel === m.id && "ring-1 ring-primary bg-primary/5"
            )}
          >
            <CardContent className="flex flex-col gap-1 pt-0">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{m.name}</span>
                {voiceModel === m.id && <CheckCircle2 size={14} className="text-primary" />}
              </div>
              <span className="text-xs text-muted-foreground">{m.desc}</span>
              <span className="text-xs font-mono text-muted-foreground mt-1">{m.size}</span>
            </CardContent>
          </Card>
        ))}
      </div>

      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Language models (LLM polish)</p>
      <div className="grid grid-cols-2 gap-3">
        {LLM_MODELS.map((m) => (
          <Card
            key={m.id}
            size="sm"
            onClick={() => saveLlmModel(m.id)}
            className={cn(
              "cursor-pointer transition-colors hover:ring-1 hover:ring-ring",
              llmModel === m.id && "ring-1 ring-primary bg-primary/5"
            )}
          >
            <CardContent className="flex flex-col gap-1 pt-0">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{m.name}</span>
                {llmModel === m.id && <CheckCircle2 size={14} className="text-primary" />}
              </div>
              <span className="text-xs text-muted-foreground">{m.desc}</span>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
