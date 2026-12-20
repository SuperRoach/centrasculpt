import { z } from "zod";

/** Human-readable layer intent. Relationships continue to use the project graph. */
export const semanticIntentSchema = z.strictObject({
  role: z.enum([
    "structure",
    "support",
    "fastener",
    "opening",
    "connector",
    "clearance",
    "detail",
    "other",
  ]),
  purpose: z
    .string()
    .refine((text) => !/\p{Cc}/u.test(text), "Purpose cannot contain control characters.")
    .trim()
    .min(1)
    .max(240),
});

export type SemanticIntent = z.infer<typeof semanticIntentSchema>;
