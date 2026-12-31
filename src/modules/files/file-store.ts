import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Where resumes live. Swap in an S3 version (see Vega_rey's S3FileStore) when the API runs on more than one server. */
export interface FileStore {
  put(key: string, body: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export class LocalFileStore implements FileStore {
  private readonly root: string;
  constructor(dir: string) {
    this.root = path.resolve(dir);
  }
  private file(key: string): string {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error('bad file key');
    return full;
  }
  async put(key: string, body: Buffer): Promise<void> {
    const full = this.file(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body);
  }
  get(key: string): Promise<Buffer> {
    return readFile(this.file(key));
  }
  async remove(key: string): Promise<void> {
    await rm(this.file(key), { force: true });
  }
}
