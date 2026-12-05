import mongoose, { Schema, Document, Model } from 'mongoose';
import { z } from 'zod';

export const WAHA_DEPLOYMENT_STATUSES = ['pending', 'deploying', 'running', 'failed'] as const;

export const WahaDeploymentZodSchema = z.object({
  managed: z.boolean().default(true),
  bindAddress: z.enum(['127.0.0.1', '0.0.0.0']).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  imageTag: z.string().max(120).optional(),
  dataPath: z.string().max(500).optional(),
  status: z.enum(WAHA_DEPLOYMENT_STATUSES).optional(),
  logs: z.array(z.string()).max(200).default([]),
  deployedAt: z.date().optional(),
});

export const WahaInstanceZodSchema = z.object({
  name: z.string().min(1).max(120).trim(),
  slug: z
    .string()
    .min(1)
    .max(120)
    .trim()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  // Same policy as src/lib/waha/url.ts (kept inline here): http(s) only,
  // no embedded credentials (user:pass@), anchored from the scheme.
  baseUrl: z
    .string()
    .regex(/^https?:\/\/(?!.*@)[^/\s]+/i)
    .max(500),
  apiKey: z.string().min(1).max(500),
  enabled: z.boolean().default(true),
  notes: z.string().max(500).optional(),
  // Last 4 chars of the API key, stored at write time so list endpoints can
  // mask without selecting the raw key. Not secret — no select:false.
  keyLast4: z.string().max(4).optional(),
  // Container names must never start with a dash (docker argv flag confusion).
  containerName: z
    .string()
    .max(120)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)
    .optional(),
  deployment: WahaDeploymentZodSchema.optional(),
  lastHealthAt: z.date().optional(),
  lastHealthy: z.boolean().optional(),
  lastError: z.string().max(1000).optional(),
});

export interface IWahaInstanceDeployment {
  managed: boolean;
  bindAddress?: string;
  port?: number;
  imageTag?: string;
  dataPath?: string;
  status?: (typeof WAHA_DEPLOYMENT_STATUSES)[number];
  logs?: string[];
  deployedAt?: Date;
}

export interface IWahaInstance extends Document {
  name: string;
  slug: string;
  baseUrl: string;
  apiKey: string;
  keyLast4?: string;
  enabled: boolean;
  notes?: string;
  containerName?: string;
  deployment?: IWahaInstanceDeployment;
  lastHealthAt?: Date;
  lastHealthy?: boolean;
  lastError?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const WahaInstanceSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    // Persistence-layer backstop for the slug grammar (mirrored in
    // WahaInstanceZodSchema): a slug like "Bad Slug!" must never persist even
    // when written by a path that skipped the Zod guard.
    slug: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },
    baseUrl: { type: String, required: true, maxlength: 500 },
    apiKey: { type: String, required: true, maxlength: 500, select: false },
    keyLast4: { type: String, maxlength: 4 },
    enabled: { type: Boolean, default: true },
    notes: { type: String, maxlength: 500 },
    containerName: { type: String, maxlength: 120 },
    deployment: {
      type: {
        managed: { type: Boolean, default: true },
        bindAddress: { type: String, enum: ['127.0.0.1', '0.0.0.0'] },
        port: { type: Number },
        imageTag: { type: String, maxlength: 120 },
        dataPath: { type: String, maxlength: 500 },
        status: { type: String, enum: WAHA_DEPLOYMENT_STATUSES },
        logs: { type: [String], default: [] },
        deployedAt: { type: Date },
      },
      default: undefined,
    },
    lastHealthAt: { type: Date },
    lastHealthy: { type: Boolean },
    lastError: { type: String, maxlength: 1000 },
  },
  { timestamps: true }
);

const WahaInstance: Model<IWahaInstance> =
  (mongoose.models.WahaInstance as Model<IWahaInstance>) ||
  mongoose.model<IWahaInstance>('WahaInstance', WahaInstanceSchema);

export function maskApiKey(apiKey: string): string {
  if (apiKey.length <= 4) return '••••';
  return `••••${apiKey.slice(-4)}`;
}

export default WahaInstance;
