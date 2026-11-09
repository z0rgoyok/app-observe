import type {
  ScenarioArtifact,
  ScenarioArtifactReceipt,
  ScenarioArtifactStore,
} from './scenario.js';

export interface StoredScenarioArtifact extends ScenarioArtifactReceipt {
  readonly bytes: Uint8Array;
}

export class MemoryArtifactStore implements ScenarioArtifactStore {
  private readonly entries: StoredScenarioArtifact[] = [];
  private sequence = 0;

  put(artifact: ScenarioArtifact): Promise<ScenarioArtifactReceipt> {
    this.sequence += 1;
    const receipt: StoredScenarioArtifact = {
      id: `memory-${this.sequence}`,
      name: artifact.name,
      mediaType: artifact.mediaType,
      byteLength: artifact.bytes.byteLength,
      bytes: Uint8Array.from(artifact.bytes),
    };
    this.entries.push(receipt);
    return Promise.resolve(receipt);
  }

  list(): readonly StoredScenarioArtifact[] {
    return this.entries.map((entry) => ({ ...entry, bytes: Uint8Array.from(entry.bytes) }));
  }
}
