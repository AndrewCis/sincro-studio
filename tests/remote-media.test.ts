import assert from "node:assert/strict";
import test from "node:test";
import {
  buildYtDlpArgs,
  isPrivateNetworkAddress,
  parseYtDlpProgress,
  validateRemoteVideoUrl
} from "../apps/desktop/src/remote-media.js";

test("solo permite enlaces HTTPS publicos sin credenciales", () => {
  assert.equal(
    validateRemoteVideoUrl("https://www.youtube.com/watch?v=abc#fragment").toString(),
    "https://www.youtube.com/watch?v=abc"
  );
  assert.throws(() => validateRemoteVideoUrl("http://example.com/video.mp4"), /HTTPS/);
  assert.throws(() => validateRemoteVideoUrl("https://localhost/video.mp4"), /publico/);
  assert.throws(() => validateRemoteVideoUrl("https://127.0.0.1/video.mp4"), /publico/);
  assert.throws(() => validateRemoteVideoUrl("https://user:pass@example.com/video"), /credenciales/);
});

test("detecta rangos de red privados y reservados", () => {
  for (const address of ["10.0.0.1", "172.16.0.1", "192.168.1.2", "169.254.1.2", "::1", "fd00::1", "fe80::1"]) {
    assert.equal(isPrivateNetworkAddress(address), true, address);
  }
  assert.equal(isPrivateNetworkAddress("8.8.8.8"), false);
  assert.equal(isPrivateNetworkAddress("2606:4700:4700::1111"), false);
});

test("yt-dlp queda limitado a una fuente y reporta progreso", () => {
  const args = buildYtDlpArgs("https://example.com/watch/1", "C:\\cache\\%(title)s.%(ext)s");
  assert.ok(args.includes("--no-playlist"));
  assert.ok(args.includes("--js-runtimes"));
  assert.deepEqual(args.slice(args.indexOf("--max-filesize"), args.indexOf("--max-filesize") + 2), ["--max-filesize", "2G"]);
  assert.equal(args.at(-1), "https://example.com/watch/1");
  assert.equal(parseYtDlpProgress("SINCRO_PROGRESS: 37.5%|1MiB/s|00:10"), 0.375);
  assert.equal(parseYtDlpProgress("otro texto"), null);
});
