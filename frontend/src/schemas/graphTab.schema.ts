import { z } from "zod";

// Mirrors GraphResponse in services/backend/.../schemas/graph_tab_schema.py: one
// channel plotted over time; `channel` is a Penelope `dataTypeName`.
export const GraphSchema = z.object({
  id: z.string(),
  channel: z.string(),
});

// Mirrors GraphTabResponse: one dashboard graph tab, with its graph columns.
export const GraphTabSchema = z.object({
  id: z.string(),
  name: z.string(),
  layout: z.union([z.literal(1), z.literal(2)]),
  graphs: z.array(GraphSchema),
});

export type Graph = z.infer<typeof GraphSchema>;
export type GraphTab = z.infer<typeof GraphTabSchema>;
export type GraphLayout = GraphTab["layout"];

// PROFILE_NAME_MAX_LENGTH in graph_tab_schema.py.
export const PROFILE_NAME_MAX_LENGTH = 50;

// Mirrors ProfileSummaryResponse: a named graph setup, without its tabs.
export const GraphTabProfileSummarySchema = z.object({
  id: z.number(),
  name: z.string(),
  updated_at: z.string(),
});

// Mirrors ProfileResponse: a named graph setup with its tabs, in tab-bar order.
export const GraphTabProfileSchema = GraphTabProfileSummarySchema.extend({
  tabs: z.array(GraphTabSchema),
});

// Mirrors ShareResponse: a frozen copy of a setup, named by a link's ?setup=.
export const GraphTabShareSchema = z.object({
  id: z.string(),
  tabs: z.array(GraphTabSchema),
});

export type GraphTabProfileSummary = z.infer<typeof GraphTabProfileSummarySchema>;
export type GraphTabProfile = z.infer<typeof GraphTabProfileSchema>;
export type GraphTabShare = z.infer<typeof GraphTabShareSchema>;
