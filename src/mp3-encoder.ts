import { Mp3Encoder } from '@breezystack/lamejs';

export interface StudioAudioData {
  channels: Float32Array[];
  sampleRate: number;
  length: number;
  numberOfChannels: number;
  duration?: number;
  name?: string;
}

const VALID_MP3_SAMPLE_RATES = [
  8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000,
] as const;

const VALID_BITRATES = [64, 96, 128, 160, 192, 256, 320] as const;

function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  const lastIdx = input.length - 1;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(lastIdx, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

function floatToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

function pickNearestBitrate(kbps: number, sampleRate: number): number {
  const maxForRate = sampleRate < 32000 ? 160 : 320;
  const clamped = Math.min(maxForRate, Math.max(64, Number(kbps) || 192));
  let best: number = VALID_BITRATES[0];
  let bestDiff = Infinity;
  for (const b of VALID_BITRATES) {
    if (b > maxForRate) continue;
    const diff = Math.abs(b - clamped);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = b;
    }
  }
  return best;
}

export function encodeMp3Blob(audioData: StudioAudioData, bitrateKbps = 192): Blob {
  if (!audioData || !audioData.channels || audioData.channels.length === 0) {
    throw new Error('No audio channels available to encode as MP3.');
  }

  let sampleRate = Math.round(audioData.sampleRate || 44100);
  const numChannels = Math.min(2, Math.max(1, audioData.numberOfChannels || audioData.channels.length));
  let ch0 = audioData.channels[0];
  let ch1 = numChannels > 1 ? (audioData.channels[1] || audioData.channels[0]) : null;

  const isSupportedRate = (VALID_MP3_SAMPLE_RATES as readonly number[]).includes(sampleRate);
  if (!isSupportedRate) {
    const targetRate = sampleRate % 48000 === 0 ? 48000 : 44100;
    ch0 = resampleLinear(ch0, sampleRate, targetRate);
    if (ch1) ch1 = resampleLinear(ch1, sampleRate, targetRate);
    sampleRate = targetRate;
  }

  const kbps = pickNearestBitrate(bitrateKbps, sampleRate);
  const encoder = new Mp3Encoder(numChannels, sampleRate, kbps);

  const leftPcm = floatToInt16(ch0);
  const rightPcm = ch1 ? floatToInt16(ch1) : null;
  const blockSize = 1152;
  const mp3Chunks: BlobPart[] = [];

  for (let i = 0; i < leftPcm.length; i += blockSize) {
    const leftChunk = leftPcm.subarray(i, i + blockSize);
    const encoded = rightPcm
      ? encoder.encodeBuffer(leftChunk, rightPcm.subarray(i, i + blockSize))
      : encoder.encodeBuffer(leftChunk);
    if (encoded && encoded.length > 0) {
      // Copy into a fresh Uint8Array so signed Int8 values convert cleanly to 0..255 bytes
      mp3Chunks.push(new Uint8Array(encoded));
    }
  }

  const tail = encoder.flush();
  if (tail && tail.length > 0) {
    mp3Chunks.push(new Uint8Array(tail));
  }

  return new Blob(mp3Chunks, { type: 'audio/mpeg' });
}

declare global {
  interface Window {
    __Mp3Encoder?: {
      encodeMp3: (audioData: StudioAudioData, bitrateKbps?: number) => Blob;
    };
  }
}

if (typeof window !== 'undefined') {
  window.__Mp3Encoder = {
    encodeMp3: encodeMp3Blob,
  };
}
