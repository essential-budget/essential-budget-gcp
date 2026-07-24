import { z } from 'zod';
import { BenchmarkMetricRowSchema, BenchmarkRunRowSchema } from './schemas';

export const BenchmarkCheckpointSchema = z
  .object({
    version: z.literal(1),
    run_id: z.string().min(1),
    started_job_keys: z.array(z.string().min(1)),
    completed_job_keys: z.array(z.string().min(1)),
    runs: z.array(BenchmarkRunRowSchema),
    metrics: z.array(BenchmarkMetricRowSchema),
  })
  .strict();

export type BenchmarkCheckpoint = z.infer<typeof BenchmarkCheckpointSchema>;
