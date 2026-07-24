import {
  appendFile,
  mkdir,
  readFile,
  rename,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import {
  AIProvider,
  type AIMessage,
  type AIResponse,
  type CompletionConfig,
  type ReasoningLevel,
} from '../../lib/ai-providers/base.provider';
import {
  BenchmarkCheckpointSchema,
  type BenchmarkCheckpoint,
} from './checkpoint-schema';
import type { BenchmarkMatrixJob, BenchmarkMatrixPlan } from './matrix-plan';
import type { BenchmarkMetricRow, BenchmarkRunRow } from './schemas';
import { runStructuredFinancialCase } from './structured-financial-runner';

export interface PrivateResponseAudit {
  job_key: string;
  messages: AIMessage[];
  config: {
    model: string;
    temperature: number | null;
    thinking_budget: number | null;
    max_output_tokens: number | null;
    response_schema: Record<string, unknown> | null;
    retry_transient_errors: false;
  };
  elapsed_ms: number;
  response: AIResponse | null;
  error: { name: string; message: string } | null;
}

export interface BenchmarkExecutionResult {
  runs: BenchmarkRunRow[];
  metrics: BenchmarkMetricRow[];
  completedCallCount: number;
  calculatedCostMicrousd: number;
  complete: boolean;
}

export class BenchmarkCapturingProvider extends AIProvider {
  readonly providerId: string;
  audit: PrivateResponseAudit | null = null;

  constructor(
    private readonly provider: AIProvider,
    private readonly job: BenchmarkMatrixJob,
  ) {
    super();
    this.providerId = provider.providerId;
  }

  getModelForLevel(level: ReasoningLevel): string {
    return this.provider.getModelForLevel(level);
  }

  async getCompletion(
    messages: AIMessage[],
    level: ReasoningLevel,
    config?: CompletionConfig,
  ): Promise<AIResponse> {
    const startedAt = Date.now();
    try {
      const response = await this.provider.getCompletion(
        messages,
        level,
        config,
      );
      this.audit = createAudit(
        this.job,
        messages,
        config,
        Date.now() - startedAt,
        response,
        null,
      );
      return response;
    } catch (error) {
      const normalized =
        error instanceof Error
          ? { name: error.name, message: error.message }
          : { name: 'UnknownError', message: 'Non-Error provider failure' };
      this.audit = createAudit(
        this.job,
        messages,
        config,
        Date.now() - startedAt,
        null,
        normalized,
      );
      throw error;
    }
  }
}

export class BenchmarkReplayProvider extends AIProvider {
  readonly providerId: string;

  constructor(
    private readonly provider: AIProvider,
    private readonly audit?: PrivateResponseAudit,
  ) {
    super();
    this.providerId = provider.providerId;
  }

  getModelForLevel(level: ReasoningLevel): string {
    return this.provider.getModelForLevel(level);
  }

  async getCompletion(): Promise<AIResponse> {
    if (this.audit?.response) return this.audit.response;
    if (this.audit?.error) throw new Error(this.audit.error.message);
    throw { interrupted_before_audited_result: true };
  }
}

function createAudit(
  job: BenchmarkMatrixJob,
  messages: AIMessage[],
  config: CompletionConfig | undefined,
  elapsedMs: number,
  response: AIResponse | null,
  error: PrivateResponseAudit['error'],
): PrivateResponseAudit {
  return {
    job_key: job.key,
    messages,
    config: {
      model: config?.model ?? job.model.modelId,
      temperature: config?.temperature ?? null,
      thinking_budget: config?.thinkingBudget ?? null,
      max_output_tokens: config?.maxOutputTokens ?? null,
      response_schema: config?.responseSchema ?? null,
      retry_transient_errors: false,
    },
    elapsed_ms: Math.max(0, elapsedMs),
    response,
    error,
  };
}

async function writeCheckpoint(
  path: string,
  checkpoint: BenchmarkCheckpoint,
): Promise<void> {
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(checkpoint)}\n`, {
    mode: 0o600,
  });
  await rename(temporary, path);
}

async function readCheckpoint(
  path: string,
): Promise<BenchmarkCheckpoint | null> {
  try {
    return BenchmarkCheckpointSchema.parse(
      JSON.parse(await readFile(path, 'utf8')),
    );
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return null;
    throw error;
  }
}

async function readResponseAudits(
  path: string,
): Promise<Map<string, PrivateResponseAudit>> {
  try {
    const lines = (await readFile(path, 'utf8')).split('\n').filter(Boolean);
    return new Map(
      lines.map((line) => {
        const audit = JSON.parse(line) as PrivateResponseAudit;
        return [audit.job_key, audit];
      }),
    );
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return new Map();
    throw error;
  }
}

async function replayInterruptedJob(
  provider: AIProvider,
  job: BenchmarkMatrixJob,
  runId: string,
  audit?: PrivateResponseAudit,
) {
  const replay = new BenchmarkReplayProvider(provider, audit);
  let call = 0;
  const now = () => (call++ === 0 ? 0 : (audit?.elapsed_ms ?? 0));
  return runStructuredFinancialCase(
    { provider: replay, contracts: [job.contract], runId, now },
    job.contract,
    job.model,
    job.repetition,
  );
}

function appendResult(
  checkpoint: BenchmarkCheckpoint,
  result: {
    runs: BenchmarkRunRow[];
    metrics: BenchmarkMetricRow[];
  },
): void {
  checkpoint.runs.push(...result.runs);
  checkpoint.metrics.push(...result.metrics);
}

function sortResultRows(checkpoint: BenchmarkCheckpoint): void {
  const identity = (row: BenchmarkRunRow | BenchmarkMetricRow) =>
    [
      row.feature_id,
      row.benchmark_id,
      row.case_id,
      row.repetition,
      row.model_id,
      'metric_id' in row ? row.metric_id : '',
    ].join('\u0000');
  checkpoint.runs.sort((left, right) =>
    identity(left).localeCompare(identity(right)),
  );
  checkpoint.metrics.sort((left, right) =>
    identity(left).localeCompare(identity(right)),
  );
}

export async function executeBenchmarkMatrix(input: {
  plan: BenchmarkMatrixPlan;
  provider: AIProvider;
  runId: string;
  artifactDirectory: string;
  concurrency: number;
  maxCostMicrousd: number;
  resume: boolean;
}): Promise<BenchmarkExecutionResult> {
  if (!Number.isInteger(input.concurrency) || input.concurrency < 1) {
    throw new Error('Benchmark concurrency must be a positive integer');
  }
  if (input.plan.estimatedCostMicrousd > input.maxCostMicrousd) {
    throw new Error(
      `Estimated matrix cost ${input.plan.estimatedCostMicrousd} microusd exceeds cap ${input.maxCostMicrousd} microusd`,
    );
  }
  await mkdir(input.artifactDirectory, { recursive: true, mode: 0o700 });
  const checkpointPath = join(input.artifactDirectory, 'checkpoint.json');
  const responsePath = join(input.artifactDirectory, 'responses.jsonl');
  await appendFile(responsePath, '', { mode: 0o600 });
  const existing = await readCheckpoint(checkpointPath);
  if (input.resume !== Boolean(existing)) {
    throw new Error(
      existing
        ? 'Checkpoint exists; use --resume to continue it'
        : 'No checkpoint exists for --resume',
    );
  }
  const checkpoint: BenchmarkCheckpoint = existing ?? {
    version: 1,
    run_id: input.runId,
    started_job_keys: [],
    completed_job_keys: [],
    runs: [],
    metrics: [],
  };
  if (checkpoint.run_id !== input.runId)
    throw new Error('Checkpoint run ID mismatch');
  const jobs = new Map(input.plan.jobs.map((job) => [job.key, job]));
  const completed = new Set(checkpoint.completed_job_keys);
  if (input.resume && completed.size === input.plan.jobs.length) {
    throw new Error(
      'Checkpoint is already complete; there is nothing to resume',
    );
  }
  const audits = await readResponseAudits(responsePath);
  for (const key of checkpoint.started_job_keys) {
    if (completed.has(key)) continue;
    const job = jobs.get(key);
    if (!job)
      throw new Error(`Checkpoint job is absent from current matrix: ${key}`);
    appendResult(
      checkpoint,
      await replayInterruptedJob(
        input.provider,
        job,
        input.runId,
        audits.get(key),
      ),
    );
    completed.add(key);
    checkpoint.completed_job_keys.push(key);
  }
  sortResultRows(checkpoint);
  await writeCheckpoint(checkpointPath, checkpoint);
  const pending = input.plan.jobs.filter((job) => !completed.has(job.key));
  let nextIndex = 0;
  let reservedInFlight = 0;
  let capStopped = false;
  let io = Promise.resolve();
  const calculatedCost = () =>
    checkpoint.runs.reduce((sum, run) => sum + run.calculated_cost_microusd, 0);
  const workers = Array.from({ length: input.concurrency }, async () => {
    while (true) {
      const job = pending[nextIndex];
      if (!job) return;
      if (
        calculatedCost() + reservedInFlight + job.estimatedCostMicrousd >
        input.maxCostMicrousd
      ) {
        capStopped = true;
        return;
      }
      nextIndex += 1;
      reservedInFlight += job.estimatedCostMicrousd;
      checkpoint.started_job_keys.push(job.key);
      io = io.then(() => writeCheckpoint(checkpointPath, checkpoint));
      await io;
      const capturing = new BenchmarkCapturingProvider(input.provider, job);
      const result = await runStructuredFinancialCase(
        {
          provider: capturing,
          contracts: [job.contract],
          runId: input.runId,
        },
        job.contract,
        job.model,
        job.repetition,
      );
      reservedInFlight -= job.estimatedCostMicrousd;
      io = io.then(async () => {
        if (capturing.audit) {
          await appendFile(
            responsePath,
            `${JSON.stringify(capturing.audit)}\n`,
            { mode: 0o600 },
          );
        }
        appendResult(checkpoint, result);
        completed.add(job.key);
        checkpoint.completed_job_keys.push(job.key);
        sortResultRows(checkpoint);
        await writeCheckpoint(checkpointPath, checkpoint);
      });
      await io;
    }
  });
  await Promise.all(workers);
  return {
    runs: checkpoint.runs,
    metrics: checkpoint.metrics,
    completedCallCount: completed.size,
    calculatedCostMicrousd: calculatedCost(),
    complete: !capStopped && completed.size === input.plan.jobs.length,
  };
}
