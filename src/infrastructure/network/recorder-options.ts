export interface RecorderLimits {
  /** Максимум retain байт на одно тело (request/response). */
  captureBodyBytes: number;
  /** Суммарный retained evidence budget на весь recorder run. */
  retainedEvidenceBytes: number;
  /** Bounded очередь terminal exchanges одного watcher. */
  queueTerminals: number;
  /** Максимум одновременных watchers. */
  watchers: number;
  /** Максимум одновременных активных forwarding-соединений. */
  activeRequests: number;
  /** Лимит декодированного тела для text/json. */
  decodeBytes: number;
  /** Лимит сырых заголовков одного сообщения. */
  headersBytes: number;
  /** Inactivity budget фазы connect/headers upstream. */
  upstreamConnectMs: number;
  /** Drain budget при close(). */
  closeDrainMs: number;
  /** Deadline capture/watch по умолчанию. */
  defaultTimeoutMs: number;
}

export const defaultRecorderLimits: RecorderLimits = {
  captureBodyBytes: 1024 * 1024,
  retainedEvidenceBytes: 16 * 1024 * 1024,
  queueTerminals: 128,
  watchers: 16,
  activeRequests: 64,
  decodeBytes: 4 * 1024 * 1024,
  headersBytes: 64 * 1024,
  upstreamConnectMs: 10_000,
  closeDrainMs: 2_000,
  defaultTimeoutMs: 30_000,
};

export interface RecorderOptions {
  /** Единственный разрешённый upstream (http://host:port). */
  upstream: URL;
  listen?: {
    host?: string;
    port?: number;
  };
  limits?: Partial<RecorderLimits>;
}
