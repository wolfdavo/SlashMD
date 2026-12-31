// Runtime validation schemas for extension host
import { z } from 'zod';

// UI → Host message schemas
// The webview sends its full Markdown text; the host works out the edit. Offsets never cross the
// boundary, because the two sides can disagree about line endings or about pending changes.
export const UpdateTextMessageSchema = z.object({
  type: z.literal('UPDATE_TEXT'),
  text: z.string().max(50_000_000),
  id: z.number().int(),
  /** The revision of the document that this update was made to */
  revision: z.number().int(),
});

export const WriteAssetMessageSchema = z.object({
  type: z.literal('WRITE_ASSET'),
  dataUri: z.string().max(50_000_000), // 50MB limit for data URIs
  suggestedName: z.string().max(256).optional(),
});

// The answer to FLUSH, sent after the last UPDATE_TEXT
export const FlushedMessageSchema = z.object({
  type: z.literal('FLUSHED'),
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
  FlushedMessageSchema,
]);

// Type exports
export type UIToHostMessage = z.infer<typeof UIToHostMessageSchema>;
