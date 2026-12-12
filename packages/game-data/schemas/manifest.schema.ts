import { z } from 'zod';

/** 数据包清单 Schema：声明命名空间前缀与数据包版本号。 */
export const PackManifestSchema = z.object({
  namespace: z.string().regex(/^[a-z0-9_]+$/),
  version: z.string().min(1),
}).strict();

export type PackManifest = z.infer<typeof PackManifestSchema>;
