import { randomUUID } from "node:crypto";
import { mkdir, open, unlink, type FileHandle } from "node:fs/promises";
import { join } from "node:path";

const MIME_EXTENSIONS = new Map([
  ["audio/webm", "webm"],
  ["audio/ogg", "ogg"],
  ["audio/mp4", "m4a"],
  ["audio/wav", "wav"]
]);

interface ActiveRecording {
  ownerId: number;
  path: string;
  mimeType: string;
  handle: FileHandle;
  bytesWritten: number;
  writes: Promise<void>;
}

export interface StartedAudioRecording {
  id: string;
  mimeType: string;
}

function recordingMimeType(value: unknown): { mimeType: string; extension: string } {
  if (typeof value !== "string") throw new TypeError("El formato de grabación no es válido.");
  const mimeType = value.trim().toLowerCase().split(";", 1)[0] ?? "";
  const extension = MIME_EXTENSIONS.get(mimeType);
  if (!extension) throw new TypeError("Este formato de grabación no es compatible.");
  return { mimeType, extension };
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

export class AudioRecordingStore {
  readonly #sessions = new Map<string, ActiveRecording>();

  constructor(
    readonly rootDirectory: string,
    readonly maximumBytes = 8 * 1024 * 1024 * 1024,
    readonly maximumChunkBytes = 16 * 1024 * 1024
  ) {}

  async start(ownerId: number, requestedMimeType: unknown): Promise<StartedAudioRecording> {
    const { mimeType, extension } = recordingMimeType(requestedMimeType);
    await mkdir(this.rootDirectory, { recursive: true });
    const id = randomUUID();
    const path = join(this.rootDirectory, `grabacion-${timestamp()}-${id}.partial.${extension}`);
    const handle = await open(path, "wx");
    this.#sessions.set(id, {
      ownerId,
      path,
      mimeType,
      handle,
      bytesWritten: 0,
      writes: Promise.resolve()
    });
    return { id, mimeType };
  }

  async append(ownerId: number, id: unknown, value: unknown): Promise<void> {
    const session = this.#ownedSession(ownerId, id);
    if (!ArrayBuffer.isView(value)) throw new TypeError("El fragmento de audio no es válido.");
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (bytes.byteLength === 0) return;
    if (bytes.byteLength > this.maximumChunkBytes) throw new RangeError("El fragmento de audio es demasiado grande.");
    if (session.bytesWritten + bytes.byteLength > this.maximumBytes) {
      throw new RangeError("La grabación superó el límite de 8 GB.");
    }
    const durableCopy = Buffer.from(bytes);
    session.bytesWritten += durableCopy.byteLength;
    session.writes = session.writes.then(async () => {
      await session.handle.write(durableCopy);
    });
    await session.writes;
  }

  async finish(ownerId: number, id: unknown): Promise<string> {
    const session = this.#ownedSession(ownerId, id);
    this.#sessions.delete(String(id));
    try {
      await session.writes;
      await session.handle.close();
      if (session.bytesWritten === 0) {
        await unlink(session.path).catch(() => undefined);
        throw new Error("La grabación está vacía.");
      }
      return session.path;
    } catch (error) {
      await session.handle.close().catch(() => undefined);
      await unlink(session.path).catch(() => undefined);
      throw error;
    }
  }

  async cancel(ownerId: number, id: unknown): Promise<void> {
    const session = this.#ownedSession(ownerId, id);
    this.#sessions.delete(String(id));
    await session.writes.catch(() => undefined);
    await session.handle.close().catch(() => undefined);
    await unlink(session.path).catch(() => undefined);
  }

  /**
   * Archivos que hay abiertos ahora mismo.
   *
   * Una grabación en marcha vive en `recordings/` y no tiene fila en la cola hasta que el usuario
   * decide transcribirla, así que el mantenimiento de disco (P1-11) la vería como un archivo suelto
   * y la ofrecería como basura mientras el micrófono sigue escribiendo dentro.
   */
  activePaths(): string[] {
    return [...this.#sessions.values()].map((session) => session.path);
  }

  async cancelOwner(ownerId: number): Promise<void> {
    const ownedIds = [...this.#sessions]
      .filter(([, session]) => session.ownerId === ownerId)
      .map(([id]) => id);
    await Promise.all(ownedIds.map((id) => this.cancel(ownerId, id)));
  }

  #ownedSession(ownerId: number, id: unknown): ActiveRecording {
    if (typeof id !== "string" || id.length === 0) throw new TypeError("La sesión de grabación no es válida.");
    const session = this.#sessions.get(id);
    if (!session || session.ownerId !== ownerId) throw new Error("La sesión de grabación no existe.");
    return session;
  }
}
