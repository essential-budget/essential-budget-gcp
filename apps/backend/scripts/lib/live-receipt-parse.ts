import type { AIResponse } from '../../src/lib/ai-providers/base.provider';
import {
  BenchmarkModelIdSchema,
  type BenchmarkModelId,
} from '../../src/benchmarks/ai-models/model-matrix';
import type { ReceiptParseResult } from '../../src/services/receipt-parse.schema';

export type LiveReceiptParseEnvironment = Readonly<
  Record<string, string | undefined>
>;

export type LiveReceiptParseGuardOptions = {
  liveRequested: boolean;
  optInEnvironmentVariable: string;
  environment: LiveReceiptParseEnvironment;
};

export type LiveReceiptParseInput =
  | {
      kind: 'image';
      imageBase64: string;
      additionalImagesBase64: string[];
    }
  | { kind: 'pdf'; pdfBase64: string };

export type LiveReceiptParseTelemetry = {
  provider: string;
  model: string;
  latencyMs: number;
  tokens: AIResponse['tokens'];
};

export type LiveReceiptParseAttempt =
  | {
      succeeded: true;
      parsed: ReceiptParseResult;
      telemetry: LiveReceiptParseTelemetry;
    }
  | { succeeded: false; telemetry: LiveReceiptParseTelemetry };

export type LiveReceiptParseRunner = {
  provider: string;
  model: string;
  parse(input: LiveReceiptParseInput): Promise<LiveReceiptParseAttempt>;
};

export type LiveReceiptParseRunnerOptions = {
  model?: BenchmarkModelId;
};

export function parseLiveReceiptBenchmarkModel(
  value: string | undefined,
): BenchmarkModelId | undefined {
  return value === undefined ? undefined : BenchmarkModelIdSchema.parse(value);
}

/**
 * Which model the eval calls, in precedence order.
 *
 * The reasoning-level default is a LAST RESORT, not the norm: production's
 * tracked provider resolves the feature's ROUTED model and passes it as
 * `config.model` (`ai-provider-tracked.service.ts:177-182`), so reading the
 * level default measured `GEMINI_MODEL_MEDIUM` while receipt scans actually
 * ran the routed model. Recorded baselines then described a model no user
 * gets. Pure so the precedence is testable without loading a provider.
 */
export function pickLiveReceiptParseModel({
  override,
  routed,
  levelDefault,
}: {
  /** An explicit `--model` (benchmark sweeps compare models deliberately). */
  override?: string;
  /** The feature's production routing, when it has one. */
  routed?: string;
  /** Only reached by a feature with no routing entry at all. */
  levelDefault: () => string;
}): string {
  return override ?? routed ?? levelDefault();
}

function isLiveReceiptEnvironmentEnabled(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}

/**
 * Requires two explicit live-provider signals and fails closed in automated or
 * mocked environments before any provider module can be loaded.
 */
export function validateLiveReceiptParseEnvironment({
  liveRequested,
  optInEnvironmentVariable,
  environment,
}: LiveReceiptParseGuardOptions): void {
  if (!liveRequested) throw new Error('Live evaluation requires --live.');
  if (environment[optInEnvironmentVariable] !== '1') {
    throw new Error('Live evaluation requires explicit provider opt-in.');
  }
  if (
    isLiveReceiptEnvironmentEnabled(environment.CI) ||
    isLiveReceiptEnvironmentEnabled(environment.GITHUB_ACTIONS)
  ) {
    throw new Error('Live evaluation is disabled in CI.');
  }
  if (isLiveReceiptEnvironmentEnabled(environment.TEST_AI_MOCK)) {
    throw new Error('Live evaluation cannot use the test AI mock.');
  }
  if (isLiveReceiptEnvironmentEnabled(environment.E2E_STUB_PARSE)) {
    throw new Error('Live evaluation cannot use the parse stub.');
  }
  if (environment.NODE_ENV?.trim().toLowerCase() === 'test') {
    throw new Error('Live evaluation cannot run in a test environment.');
  }
  if (!environment.GEMINI_API_KEY?.trim()) {
    throw new Error('Live evaluation requires GEMINI_API_KEY.');
  }
}

async function withSuppressedLiveReceiptConsole<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const original = {
    log: console.log,
    warn: console.warn,
    error: console.error,
    info: console.info,
    debug: console.debug,
    stdoutWrite: process.stdout.write,
    stderrWrite: process.stderr.write,
  };
  console.log = () => undefined;
  console.warn = () => undefined;
  console.error = () => undefined;
  console.info = () => undefined;
  console.debug = () => undefined;
  process.stdout.write = (() => true) as typeof process.stdout.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    return await operation();
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
    console.info = original.info;
    console.debug = original.debug;
    process.stdout.write = original.stdoutWrite;
    process.stderr.write = original.stderrWrite;
  }
}

async function loadLiveReceiptParseModules() {
  const [providers, parser, schema, policy, pricing] = await Promise.all([
    import('../../src/lib/ai-providers'),
    import('../../src/services/receipt-parse.service'),
    import('../../src/services/receipt-parse.schema'),
    import('../../src/lib/config/ai-model-policy.config'),
    import('../../src/lib/config/ai-pricing.config'),
  ]);
  return {
    getProvider: providers.getDefaultProvider,
    // Production does NOT call the provider's reasoning-level default: the
    // tracked provider resolves the FEATURE's routed model and passes it as
    // `config.model` (ai-provider-tracked.service.ts:177-182). Reading the
    // level default here measured `GEMINI_MODEL_MEDIUM` (gemini-3.5-flash)
    // while receipt scans actually run gemini-3.5-flash-lite, so the eval
    // scored a stronger model than any user gets. Resolve it the same way
    // production does.
    routedModel: policy.resolveTrackedAIEndpointModel(
      pricing.RECEIPT_SCAN_AI_ENDPOINT,
    ),
    buildImageMessages: parser.buildParseMessagesForEval,
    buildPdfMessages: parser.buildPdfParseMessagesForEval,
    thinkingBudget: parser.RECEIPT_PARSE_THINKING_BUDGET,
    reasoningLevel: parser.RECEIPT_PARSE_REASONING_LEVEL,
    temperature: parser.RECEIPT_PARSE_TEMPERATURE,
    jsonSchema: schema.receiptParseJsonSchema,
    resultSchema: schema.receiptParseResultSchema,
    // Production repairs recoverable model slips (currency symbol, product-code
    // digits, a code leaked into the name) before validating. The eval must run
    // the SAME seam or it scores raw model output nobody ever receives.
    normalizeOutput: schema.normalizeReceiptParseOutput,
  };
}

function buildLiveReceiptParseMessages(
  input: LiveReceiptParseInput,
  modules: Awaited<ReturnType<typeof loadLiveReceiptParseModules>>,
) {
  return input.kind === 'pdf'
    ? modules.buildPdfMessages(input.pdfBase64)
    : modules.buildImageMessages(
        input.imageBase64,
        input.additionalImagesBase64,
      );
}

function toLiveReceiptParseTelemetry(
  response: AIResponse | undefined,
  provider: string,
  model: string,
  latencyMs: number,
): LiveReceiptParseTelemetry {
  return {
    provider: response?.provider ?? provider,
    model: response?.model ?? model,
    latencyMs,
    tokens: response?.tokens ?? {
      prompt: 0,
      completion: 0,
      thinking: 0,
      total: 0,
    },
  };
}

/**
 * Loads the production Gemini provider only after the live guard passes. Each
 * call imports the production receipt prompt, schema, reasoning level,
 * temperature, and thinking budget while exposing no completion text or
 * provider error.
 */
export async function createLiveReceiptParseRunner(
  guard: LiveReceiptParseGuardOptions,
  options: LiveReceiptParseRunnerOptions = {},
): Promise<LiveReceiptParseRunner> {
  validateLiveReceiptParseEnvironment(guard);
  return withSuppressedLiveReceiptConsole(async () => {
    const modules = await loadLiveReceiptParseModules();
    const provider = modules.getProvider();
    if (provider.providerId !== 'gemini') {
      throw new Error('Live evaluation requires the production provider.');
    }
    const model = pickLiveReceiptParseModel({
      override: options.model,
      routed: modules.routedModel,
      levelDefault: () => provider.getModelForLevel(modules.reasoningLevel),
    });
    return {
      provider: provider.providerId,
      model,
      parse: async (input) => {
        const startedAt = Date.now();
        let response: AIResponse | undefined;
        try {
          return await withSuppressedLiveReceiptConsole(async () => {
            const messages = buildLiveReceiptParseMessages(input, modules);
            response = await provider.getCompletion(
              messages,
              modules.reasoningLevel,
              {
                model,
                temperature: modules.temperature,
                responseSchema: modules.jsonSchema,
                thinkingBudget: modules.thinkingBudget,
              },
            );
            return {
              succeeded: true as const,
              parsed: modules.resultSchema.parse(
                modules.normalizeOutput(JSON.parse(response.content)),
              ),
              telemetry: toLiveReceiptParseTelemetry(
                response,
                provider.providerId,
                model,
                Date.now() - startedAt,
              ),
            };
          });
        } catch {
          return {
            succeeded: false,
            telemetry: toLiveReceiptParseTelemetry(
              response,
              provider.providerId,
              model,
              Date.now() - startedAt,
            ),
          };
        }
      },
    };
  });
}
