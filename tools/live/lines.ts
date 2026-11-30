/** Streams a JSON-lines capture (captures can be several GB). Optional substring prefilter before JSON.parse. */
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

export async function* captureLines(file: string, mustInclude?: string[]): AsyncGenerator<{ t: number; conn: number; dir: string; state: string; name: string; hex?: string; data?: Record<string, unknown> }> {
  const rl = createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    if (mustInclude && !mustInclude.some((s) => line.includes(s))) continue;
    yield JSON.parse(line);
  }
}
