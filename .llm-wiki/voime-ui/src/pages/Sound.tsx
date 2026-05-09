import { useEffect, useState } from "react";
import { load } from "@tauri-apps/plugin-store";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Separator } from "@/components/ui/separator";

export default function SoundPage() {
  const [autoVolume, setAutoVolume] = useState(true);
  const [silenceRemoval, setSilenceRemoval] = useState(true);
  const [soundEffects, setSoundEffects] = useState(false);
  const [sfxVolume, setSfxVolume] = useState([70]);

  useEffect(() => {
    load("settings.json", { autoSave: true, defaults: {} }).then(async (store) => {
      const av = await store.get<boolean>("auto_volume");
      const sr = await store.get<boolean>("silence_removal");
      const se = await store.get<boolean>("sound_effects");
      const sv = await store.get<number>("sfx_volume");
      if (av !== null && av !== undefined) setAutoVolume(av);
      if (sr !== null && sr !== undefined) setSilenceRemoval(sr);
      if (se !== null && se !== undefined) setSoundEffects(se);
      if (sv !== null && sv !== undefined) setSfxVolume([sv]);
    });
  }, []);

  const save = async (key: string, value: unknown) => {
    const store = await load("settings.json", { autoSave: true, defaults: {} });
    await store.set(key, value);
  };

  return (
    <div>
      <h1 className="text-lg font-semibold mb-1">Sound</h1>
      <p className="text-sm text-muted-foreground mb-6">Microphone and audio settings.</p>

      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Microphone</p>

      <div className="flex items-center justify-between mb-5">
        <div>
          <Label htmlFor="auto-vol" className="text-sm font-medium">Auto volume</Label>
          <p className="text-xs text-muted-foreground mt-0.5">Automatically adjust input gain</p>
        </div>
        <Switch
          id="auto-vol"
          checked={autoVolume}
          onCheckedChange={(v) => { setAutoVolume(v); save("auto_volume", v); }}
        />
      </div>

      <div className="flex items-center justify-between mb-5">
        <div>
          <Label htmlFor="silence-rm" className="text-sm font-medium">Silence removal</Label>
          <p className="text-xs text-muted-foreground mt-0.5">Trim leading and trailing silence from recordings</p>
        </div>
        <Switch
          id="silence-rm"
          checked={silenceRemoval}
          onCheckedChange={(v) => { setSilenceRemoval(v); save("silence_removal", v); }}
        />
      </div>

      <Separator className="my-5" />

      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Sound effects</p>

      <div className="flex items-center justify-between mb-5">
        <div>
          <Label htmlFor="sfx-switch" className="text-sm font-medium">Enable sound effects</Label>
          <p className="text-xs text-muted-foreground mt-0.5">Play a sound when recording starts and stops</p>
        </div>
        <Switch
          id="sfx-switch"
          checked={soundEffects}
          onCheckedChange={(v) => { setSoundEffects(v); save("sound_effects", v); }}
        />
      </div>

      <div className="flex flex-col gap-1.5 mb-5" style={{ opacity: soundEffects ? 1 : 0.45 }}>
        <div className="flex items-center justify-between">
          <Label className="text-sm font-medium">Volume</Label>
          <span className="text-xs tabular-nums text-muted-foreground">{sfxVolume[0]}%</span>
        </div>
        <Slider
          min={0}
          max={100}
          step={5}
          value={sfxVolume}
          disabled={!soundEffects}
          onValueChange={(v) => {
            const val = Array.isArray(v) ? [...v] : [v];
            setSfxVolume(val);
            save("sfx_volume", val[0]);
          }}
        />
      </div>
    </div>
  );
}
