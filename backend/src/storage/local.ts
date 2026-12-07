import { constants, createReadStream } from "node:fs";
import { lstat, mkdir, mkdtemp, open, realpath, rmdir, unlink } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

export function hasErrorCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

export const mediaKey = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:webp|mp3)$/;

export class LocalStorage {
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async checkRoot() {
    const root = await lstat(this.root);
    if (!root.isDirectory() || relative(this.root, await realpath(this.root)) !== "") {
      throw new Error("Invalid media directory.");
    }
  }

  async initialize() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await rmdir(await this.temporaryDirectory(".startup-"));
  }

  async temporaryDirectory(prefix: ".startup-" | ".upload-") {
    await this.checkRoot();
    return mkdtemp(join(this.root, prefix));
  }

  private async pathFor(key: string) {
    if (!mediaKey.test(key)) throw new Error("Invalid media key.");
    await this.checkRoot();
    return join(this.root, key);
  }

  async put(key: string, input: Buffer | { path: string }) {
    const path = await this.pathFor(key);
    const file = await open(path, "wx", 0o600);
    try {
      try {
        await file.writeFile(Buffer.isBuffer(input) ? input : createReadStream(input.path));
        await file.sync();
      } finally {
        await file.close();
      }
    } catch (error) {
      await this.delete(key).catch(() => console.error("Partial media write cleanup failed."));
      throw error;
    }
  }

  async open(key: string) {
    const path = await this.pathFor(key);
    try {
      const entry = await lstat(path);
      if (!entry.isFile() || entry.nlink !== 1) return null;
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const stats = await file.stat();
        if (stats.isFile() && stats.nlink === 1 && stats.dev === entry.dev && stats.ino === entry.ino) {
          return { file, size: stats.size };
        }
      } catch (error) {
        await file.close();
        throw error;
      }
      await file.close();
      return null;
    } catch (error) {
      if (hasErrorCode(error, "ENOENT") || hasErrorCode(error, "ELOOP")) return null;
      throw error;
    }
  }

  async delete(key: string) {
    const path = await this.pathFor(key);
    try {
      if (!(await lstat(path)).isFile()) throw new Error("Invalid media file.");
      await unlink(path);
    } catch (error) {
      if (!hasErrorCode(error, "ENOENT")) throw error;
    }
  }
}

export async function removeMedia(storage: LocalStorage, keys: (string | null)[]) {
  await Promise.all(keys.map(async (key) => {
    if (key === null) return;
    try {
      await storage.delete(key);
    } catch {
      // The offline cleanup command finds unreferenced files after its grace period.
      console.error("Media cleanup failed.");
    }
  }));
}
