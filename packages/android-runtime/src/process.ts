import { spawn } from 'node:child_process';

export interface CommandRequest {
  readonly executable: string;
  readonly args: readonly string[];
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
  readonly cwd?: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
}

export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CommandRunner {
  run(request: CommandRequest): Promise<CommandResult>;
}

export class CommandExecutionError extends Error {
  constructor(
    readonly code: 'spawn-failed' | 'timed-out' | 'aborted' | 'output-limit',
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'CommandExecutionError';
  }
}

export interface NodeCommandRunnerOptions {
  readonly maxOutputBytes?: number;
}

export function createNodeCommandRunner(
  options: NodeCommandRunnerOptions = {},
): CommandRunner {
  return new NodeCommandRunner(options.maxOutputBytes ?? 2 * 1024 * 1024);
}

class NodeCommandRunner implements CommandRunner {
  constructor(private readonly maxOutputBytes: number) {
    if (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 1) {
      throw new TypeError('maxOutputBytes must be a positive integer');
    }
  }

  async run(request: CommandRequest): Promise<CommandResult> {
    validateRequest(request);
    return new Promise<CommandResult>((resolve, reject) => {
      const child = spawn(request.executable, [...request.args], {
        cwd: request.cwd,
        env: request.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let settled = false;

      const finish = (operation: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        request.signal?.removeEventListener('abort', onAbort);
        operation();
      };
      const terminate = (error: CommandExecutionError): void => {
        finish(() => {
          reject(error);
        });
        child.kill('SIGKILL');
      };
      const onAbort = (): void => {
        terminate(new CommandExecutionError('aborted', `${request.executable} was aborted`));
      };
      const timer = setTimeout(() => {
        terminate(new CommandExecutionError(
          'timed-out',
          `${request.executable} timed out after ${request.timeoutMs}ms`,
        ));
      }, request.timeoutMs);

      if (request.signal?.aborted) {
        onAbort();
        return;
      }
      request.signal?.addEventListener('abort', onAbort, { once: true });
      child.once('error', (error) => {
        finish(() => {
          reject(new CommandExecutionError('spawn-failed', error.message, error));
        });
      });
      child.stdout.on('data', (chunk: Buffer) => {
        stdoutBytes += chunk.byteLength;
        if (stdoutBytes > this.maxOutputBytes) {
          terminate(new CommandExecutionError('output-limit', 'stdout exceeded the output limit'));
          return;
        }
        stdout.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderrBytes += chunk.byteLength;
        if (stderrBytes > this.maxOutputBytes) {
          terminate(new CommandExecutionError('output-limit', 'stderr exceeded the output limit'));
          return;
        }
        stderr.push(chunk);
      });
      child.once('close', (exitCode) => {
        finish(() => {
          resolve({
            exitCode: exitCode ?? -1,
            stdout: Buffer.concat(stdout).toString('utf8'),
            stderr: Buffer.concat(stderr).toString('utf8'),
          });
        });
      });
    });
  }
}

function validateRequest(request: CommandRequest): void {
  if (request.executable.trim().length === 0) {
    throw new TypeError('executable must not be empty');
  }
  if (!Number.isFinite(request.timeoutMs) || request.timeoutMs < 1) {
    throw new TypeError('timeoutMs must be a positive finite number');
  }
}
