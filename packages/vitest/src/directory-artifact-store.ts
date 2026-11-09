import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type {
  ScenarioArtifact,
  ScenarioArtifactReceipt,
  ScenarioArtifactStore,
} from '@app-observe/core';

export class DirectoryArtifactStore implements ScenarioArtifactStore {
  private readonly root: string;
  private sequence = 0;

  constructor(root: string) {
    if (root.trim().length === 0) throw new TypeError('artifact root must not be empty');
    this.root = resolve(root);
  }

  async put(artifact: ScenarioArtifact): Promise<ScenarioArtifactReceipt> {
    const path = this.resolveSafePath(artifact.name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, artifact.bytes, { flag: 'wx', mode: 0o600 });
    this.sequence += 1;
    return {
      id: `file-${this.sequence}`,
      name: artifact.name,
      mediaType: artifact.mediaType,
      byteLength: artifact.bytes.byteLength,
    };
  }

  private resolveSafePath(name: string): string {
    if (isAbsolute(name)) throw new TypeError('artifact name must be relative');
    const path = resolve(this.root, name);
    const fromRoot = relative(this.root, path);
    if (fromRoot.length === 0 || fromRoot.startsWith(`..${sep}`) || fromRoot === '..') {
      throw new TypeError('artifact path escapes its root');
    }
    return path;
  }
}
