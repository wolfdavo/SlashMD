// Runtime validation schemas for extension host
import { z } from 'zod';

// UI → Host message schemas
// The webview sends its full Markdown text; the host works out the edit. Offsets never cross the
// boundary, because the two sides can disagree about line endings or about pending changes.
export const UpdateTextMessageSchema = z.object({
  type: z.literal('UPDATE_TEXT'),
  text: z.string().max(50_000_000),
});

export const WriteAssetMessageSchema = z.object({
  type: z.literal('WRITE_ASSET'),
  dataUri: z.string().max(50_000_000), // 50MB limit for data URIs
  suggestedName: z.string().max(256).optional(),
});

export const RequestInitMessageSchema = z.object({
  type: z.literal('REQUEST_INIT'),
});

export const RequestSettingsMessageSchema = z.object({
  type: z.literal('REQUEST_SETTINGS'),
});

export const UIToHostMessageSchema = z.discriminatedUnion('type', [
  UpdateTextMessageSchema,
  WriteAssetMessageSchema,
  RequestInitMessageSchema,
  RequestSettingsMessageSchema,
]);

// Type exports
export type UIToHostMessage = z.infer<typeof UIToHostMessageSchema>;
