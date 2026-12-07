import mongoose, { Model, Schema } from 'mongoose';
import {
  CLI_PERMISSIONS,
  type CliPermission,
  type CreateCliTokenInput,
} from '@/lib/cli/token-settings';

export interface CliTokenEntry {
  _id: string;
  name: string;
  revision: string;
  digest?: string;
  createdAt: Date;
  expiresAt: Date;
  lifetimeDays: CreateCliTokenInput['lifetimeDays'];
  permissions?: CliPermission[];
  scriptRunnerRead?: boolean;
  revokedAt: Date | null;
}

const schema = new Schema<CliTokenEntry>(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true },
    revision: { type: String, required: true },
    digest: { type: String, select: false, unique: true, sparse: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    lifetimeDays: { type: Number, required: true, enum: [30, 90] },
    permissions: { type: [{ type: String, enum: [...CLI_PERMISSIONS] }], default: undefined },
    scriptRunnerRead: { type: Boolean, default: false },
    revokedAt: { type: Date, default: null },
  },
  { collection: 'cli_tokens' }
);

const CliToken: Model<CliTokenEntry> =
  mongoose.models.CliToken || mongoose.model<CliTokenEntry>('CliToken', schema);

export default CliToken;
