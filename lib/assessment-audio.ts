import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

export type AssessmentAudioScope = "question" | "study";
export type AssessmentAudio = { kind: "ready"; bytes: Uint8Array } | { kind: "missing" | "temporary" };
export class TemporaryAssessmentAudioError extends Error {}

export function assessmentAudioUrl(scope: AssessmentAudioScope, ref: string) {
  return (process.env.VOCAB_BASE_PATH ?? "") + "/api/learn/rounds/audio/" + scope + "/" + encodeURIComponent(ref);
}

const mpeg1BitratesKbps = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const mpeg2BitratesKbps = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const mpeg1SampleRates = [44100, 48000, 32000];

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
  if (end - start < 4) return null;
  return file.subarray(start, end);
}

function mp3FrameLength(bytes: Buffer, offset: number) {
  if (bytes.length - offset < 4) return 0;
  const flags = bytes[offset + 1];
  if (bytes[offset] !== 0xff || (flags & 0xe0) !== 0xe0) return 0;
  const version = (flags >> 3) & 0x03;
  const layer = (flags >> 1) & 0x03;
  if (version === 1 || layer !== 1) return 0; // Reserved version or a layer other than Layer III.

  const rates = bytes[offset + 2];
  const mpeg1 = version === 3;
  const bitrate = (mpeg1 ? mpeg1BitratesKbps : mpeg2BitratesKbps)[rates >> 4];
  const baseSampleRate = mpeg1SampleRates[(rates >> 2) & 0x03];
  if (!bitrate || !baseSampleRate) return 0; // Free format or a reserved rate has no indexed frame length.
  const sampleRate = baseSampleRate / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const padding = (rates >> 1) & 0x01;
  const samplesPerFrame = mpeg1 ? 1152 : 576;
  return Math.floor(samplesPerFrame * bitrate * 1000 / 8 / sampleRate) + padding;
}

function hasCompleteMp3Frames(bytes: Buffer) {
  let offset = 0;
  while (offset < bytes.length) {
    const frameLength = mp3FrameLength(bytes, offset);
    if (frameLength < 4 || frameLength > bytes.length - offset) return false;
    offset += frameLength;
  }
  return offset > 0;
}

export async function readAssessmentAudio(assetId: string): Promise<AssessmentAudio> {
  const directory = process.env.VOCAB_ASSESSMENT_AUDIO_DIR?.trim();
  if (!directory) return { kind: "temporary" };
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(assetId)) return { kind: "missing" };
  try {
    const media = stripMp3Tags(await readFile(join(directory, assetId + ".mp3")));
    return media && hasCompleteMp3Frames(media) ? { kind: "ready", bytes: media } : { kind: "missing" };
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") return { kind: "temporary" };
    // An unavailable asset directory cannot establish that a single file is permanently missing.
    const parent = await stat(directory).catch(() => null);
    return parent?.isDirectory() ? { kind: "missing" } : { kind: "temporary" };
  }
}
