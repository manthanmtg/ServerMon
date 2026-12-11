import mongoose, { Model, Schema } from 'mongoose';

export type CliDeviceLoginState = 'pending' | 'approved' | 'denied' | 'consumed';

export interface CliDeviceLoginEntry {
  _id: string;
  deviceDigest: string;
  userCode: string;
  state: CliDeviceLoginState;
  tokenEnvelope: string | null;
  tokenName: string | null;
  createdAt: Date;
  expiresAt: Date;
  approvedAt: Date | null;
}

const schema = new Schema<CliDeviceLoginEntry>(
  {
    _id: { type: String, required: true },
    deviceDigest: { type: String, required: true, unique: true },
    userCode: { type: String, required: true, unique: true },
    state: {
      type: String,
      required: true,
      enum: ['pending', 'approved', 'denied', 'consumed'],
    },
    tokenEnvelope: { type: String, default: null },
    tokenName: { type: String, default: null },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true, index: true },
    approvedAt: { type: Date, default: null },
  },
  { collection: 'cli_device_logins' }
);

const CliDeviceLogin: Model<CliDeviceLoginEntry> =
  mongoose.models.CliDeviceLogin || mongoose.model<CliDeviceLoginEntry>('CliDeviceLogin', schema);

export default CliDeviceLogin;
