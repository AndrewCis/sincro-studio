import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { RemoteMediaService } from "../apps/desktop/src/remote-media.js";

const url = process.argv[2];
if (!url) throw new Error("Uso: tsx scripts/smoke-remote-url.ts <url-https>");

const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-url-smoke-"));
const service = new RemoteMediaService(cacheRoot, resolve("."));
try {
  const media = await service.downloadAndInspect(url, (progress) => {
    console.log(JSON.stringify(progress));
  });
  console.log(JSON.stringify({
    filename: media.filename,
    durationMs: media.durationMs,
    tracks: media.audioTracks.length,
    sourceType: media.sourceType
  }));
} finally {
  await service.dispose();
  await rm(cacheRoot, { recursive: true, force: true });
}
