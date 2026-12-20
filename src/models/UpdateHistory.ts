import mongoose, { Schema, Document, type Model } from 'mongoose';

export interface IUpdateHistory extends Document {
  timestamp: Date;
  packages: string[];
  count: number;
  success: boolean;
  error?: string;
  osVersion?: string;
}

const UpdateHistorySchema = new Schema<IUpdateHistory>({
  timestamp: { type: Date, default: Date.now, index: true },
  packages: [{ type: String }],
  count: { type: Number, required: true },
  success: { type: Boolean, required: true },
  error: { type: String },
  osVersion: { type: String },
});

const UpdateHistory: Model<IUpdateHistory> =
  (mongoose.models.UpdateHistory as Model<IUpdateHistory>) ||
  mongoose.model<IUpdateHistory>('UpdateHistory', UpdateHistorySchema);

export default UpdateHistory;
