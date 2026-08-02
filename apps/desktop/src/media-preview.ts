import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname } from "node:path";
import { Readable } from "node:stream";

export interface PreviewByteRange {
  start: number;
  end: number;
}

export function parsePreviewByteRange(value: string, size: number): PreviewByteRange | null {
  if (!Number.isSafeInteger(size) || size < 1) return null;
  const match = /^bytes=(\d*)-(\d*)$/u.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength < 1) return null;
    return { start: Math.max(0, size - suffixLength), end: size - 1 };
  }
  const start = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : size - 1;
  if (
    !Number.isSafeInteger(start)
    || !Number.isSafeInteger(requestedEnd)
    || start < 0
    || start >= size
    || requestedEnd < start
  ) {
    return null;
  }
  return { start, end: Math.min(size - 1, requestedEnd) };
}

export function previewContentType(path: string): string {
  switch (extname(path).toLocaleLowerCase("en-US")) {
    case ".mp4":
    case ".m4v":
      return "video/mp4";
    case ".mov":
      return "video/quicktime";
    case ".webm":
      return "video/webm";
    case ".mkv":
      return "video/x-matroska";
    case ".mp3":
      return "audio/mpeg";
    case ".m4a":
      return "audio/mp4";
    case ".wav":
      return "audio/wav";
    case ".flac":
      return "audio/flac";
    case ".ogg":
    case ".oga":
      return "audio/ogg";
    default:
      return "application/octet-stream";
  }
}

export async function createPreviewMediaResponse(
  path: string,
  method: "GET" | "HEAD",
  rangeHeader: string | null
): Promise<Response> {
  const file = await stat(path);
  if (!file.isFile() || file.size < 1) {
    return new Response("Vista previa no disponible.", { status: 404 });
  }
  const range = rangeHeader ? parsePreviewByteRange(rangeHeader, file.size) : undefined;
  if (rangeHeader && !range) {
    return new Response(null, {
      status: 416,
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes */${file.size}`
      }
    });
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? file.size - 1;
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "Content-Length": String(end - start + 1),
    "Content-Type": previewContentType(path)
  });
  if (range) headers.set("Content-Range", `bytes ${start}-${end}/${file.size}`);
  const body = method === "HEAD"
    ? null
    : Readable.toWeb(createReadStream(path, { start, end })) as BodyInit;
  return new Response(body, {
    status: range ? 206 : 200,
    headers
  });
}
