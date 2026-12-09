import { z } from 'zod';

export const PackManifestSchema = z.object({
  namespace: z.string().regex(/^[a-z0-9_]+$/),
  version: z.string().min(1),
}).strict();
