interface FormatInfo {
  lossless?: boolean;
  bitsPerSample?: number;
  sampleRate?: number;
  bitrate?: number;
  codec?: string;
}

/** What a file really is: "FLAC 24/96", "WAV 16/44.1" or "MP3 320". */
export function audioLabel(format: FormatInfo, fallback: string): string {
  const kind = /alac/i.test(format.codec ?? '') ? 'ALAC' : (fallback.split(' ')[0] ?? fallback);
  if (format.lossless && format.bitsPerSample && format.sampleRate) {
    const khz = Math.round(format.sampleRate / 100) / 10;
    return `${kind} ${format.bitsPerSample}/${khz}`;
  }
  if (!format.lossless && format.bitrate) return `${kind} ${Math.round(format.bitrate / 1000)}`;
  return fallback;
}
