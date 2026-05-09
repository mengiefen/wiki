import { spawn } from "node:child_process";

type ChildLike = {
  unref: () => void;
};

type SpawnLike = (
  cmd: string,
  args: string[],
  options: {
    detached: boolean;
    stdio: "ignore";
    env: NodeJS.ProcessEnv;
  },
) => ChildLike;

export function spawnDetached(
  cmd: string,
  args: string[],
  extraEnv: Record<string, string> = {},
  spawnImpl: SpawnLike = spawn as unknown as SpawnLike,
): void {
  const child = spawnImpl(cmd, args, {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, ...extraEnv },
  });

  child.unref();
}
