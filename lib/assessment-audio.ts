import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

export type AssessmentAudioScope = "question" | "study";
export type AssessmentAudio = { kind: "ready"; bytes: Uint8Array } | { kind: "missing" | "temporary" };
export class TemporaryAssessmentAudioError extends Error {}

export function assessmentAudioUrl(scope: AssessmentAudioScope, ref: string) {
  return (process.env.VOCAB_BASE_PATH ?? "") + "/api/learn/rounds/audio/" + scope + "/" + encodeURIComponent(ref);
}

function stripMp3Tags(file: Buffer) {
  let start = 0;
  let end = file.length;
  if (file.length >= 10 && file.toString("ascii", 0, 3) === "ID3") {
    const size = file.subarray(6, 10);
    if (size.some(byte => byte > 127)) return null;
    start = 10 + size.reduce((length, byte) => length * 128 + byte, 0);
    if (file[3] === 4 && (file[5] & 0x10)) start += 10;
  }
  if (end >= 128 && file.toString("ascii", end - 128, end - 125) === "TAG") end -= 128;
  if (end - start < 4 || file[start] !== 0xff || (file[start + 1] & 0xe0) !== 0xe0) return null;
  return file.subarray(start, end);
}

export async function readAssessmentAudio(assetId: string): Promise<AssessmentAudio> {
  const directory = process.env.VOCAB_ASSESSMENT_AUDIO_DIR?.trim();
  if (!directory) return { kind: "temporary" };
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(assetId)) return { kind: "missing" };
  try {
    const media = stripMp3Tags(await readFile(join(directory, assetId + ".mp3")));
    return media ? { kind: "ready", bytes: media } : { kind: "missing" };
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") return { kind: "temporary" };
    // An unavailable asset directory cannot establish that a single file is permanently missing.
    const parent = await stat(directory).catch(() => null);
    return parent?.isDirectory() ? { kind: "missing" } : { kind: "temporary" };
  }
}
