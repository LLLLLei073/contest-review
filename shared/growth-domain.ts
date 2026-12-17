import { z } from 'zod';
import { weeklyGoalSchema } from './weekly.js';

// 旧备份仍可能包含成长记录：只保留校验 schema，不再提供任何入口或派生展示。
export const appearanceIds = [
  'signal',
  'orbit',
  'nova',
  'atlas',
  'observatory',
  'aurora',
  'voyager',
] as const;
export const paletteIds = ['cyan', 'gold', 'coral', 'ice', 'violet', 'teal', 'silver'] as const;
export const equipmentSchema = z
  .object({
    appearance: z.enum(appearanceIds),
    palette: z.enum(paletteIds),
  })
  .strict();
// Rewards remain derived; only preferences, notification state and immutable goal snapshots are saved.
export const growthRecordSchema = z.discriminatedUnion('kind', [
  equipmentSchema.extend({ kind: z.literal('equipment') }).strict(),
  z
    .object({
      kind: z.literal('notice'),
      xp: z.number().int().nonnegative(),
      achievements: z.array(z.string().max(60)).max(256),
      initialized: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('weekly'),
      version: z.literal(1),
      week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      scope: z.string().max(300),
      activatedAt: z.string().datetime(),
      goal: weeklyGoalSchema,
    })
    .strict()
    .refine((r) => r.week === r.goal.week, '周任务目标日期不一致'),
]);
