import mongoose, { Schema, Document, Model } from 'mongoose';
import type {
  AIRunnerJobStatus,
  AIRunnerRunStatus,
  AIRunnerTrigger,
} from '@/modules/ai-runner/types';

export interface IAIRunnerRun extends Document {
  submissionKey?: string;
  submissionFingerprint?: string;
  jobId?: mongoose.Types.ObjectId;
  promptId?: mongoose.Types.ObjectId;
  scheduleId?: mongoose.Types.ObjectId;
  autoflowId?: mongoose.Types.ObjectId;
  autoflowItemId?: mongoose.Types.ObjectId;
  agentProfileId: mongoose.Types.ObjectId;
  temporaryCopyEnabled?: boolean;
  workspaceId?: mongoose.Types.ObjectId;
  promptContent: string;
  workingDirectory: string;
  command: string;
  pid?: number;
  status: AIRunnerRunStatus;
  exitCode?: number;
  stdout: string;
  stderr: string;
  rawOutput: string;
  queuedAt?: Date;
  scheduledFor?: Date;
  dispatchedAt?: Date;
  startedAt?: Date;
  finishedAt?: Date;
  durationSeconds?: number;
  triggeredBy: AIRunnerTrigger;
  jobStatus?: AIRunnerJobStatus;
  attemptCount?: number;
  maxAttempts?: number;
  heartbeatAt?: Date;
  lastOutputAt?: Date;
  lastError?: string;
  resourceUsage?: {
    peakCpuPercent: number;
    peakMemoryBytes: number;
    peakMemoryPercent: number;
  };
  artifactDir?: string;
  stdoutPath?: string;
  stderrPath?: string;
  combinedPath?: string;
  exitPath?: string;
  executionRef?: {
    pid?: number;
    processGroupId?: number;
    unitName?: string;
  };
  recoveryState?: string;
  lastRecoveryError?: string;
  worktreePath?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AIRunnerRunSchema = new Schema<IAIRunnerRun>(
  {
    submissionKey: { type: String, unique: true, sparse: true },
    submissionFingerprint: { type: String },
    jobId: { type: Schema.Types.ObjectId, ref: 'AIRunnerJob' },
    promptId: { type: Schema.Types.ObjectId, ref: 'AIRunnerPrompt' },
    scheduleId: { type: Schema.Types.ObjectId, ref: 'AIRunnerSchedule' },
    autoflowId: { type: Schema.Types.ObjectId, ref: 'AIRunnerAutoflow' },
    autoflowItemId: { type: Schema.Types.ObjectId },
    agentProfileId: { type: Schema.Types.ObjectId, ref: 'AIRunnerProfile', required: true },
    temporaryCopyEnabled: { type: Boolean, default: false },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'AIRunnerWorkspace' },
    promptContent: { type: String, required: true, maxlength: 100_000 },
    workingDirectory: { type: String, required: true, trim: true, maxlength: 2000 },
    command: { type: String, required: true, maxlength: 20_000 },
    pid: { type: Number },
    status: {
      type: String,
      required: true,
      enum: [
        'queued',
        'running',
        'retrying',
        'skipped',
        'completed',
        'failed',
        'timeout',
        'killed',
      ],
      index: true,
    },
    exitCode: { type: Number },
    stdout: { type: String, default: '', maxlength: 1_000_000 },
    stderr: { type: String, default: '', maxlength: 1_000_000 },
    rawOutput: { type: String, default: '', maxlength: 1_000_000 },
    queuedAt: { type: Date, index: true },
    scheduledFor: { type: Date },
    dispatchedAt: { type: Date },
    startedAt: { type: Date, index: true },
    finishedAt: { type: Date },
    durationSeconds: { type: Number },
    triggeredBy: { type: String, required: true, enum: ['manual', 'schedule', 'autoflow'] },
    jobStatus: {
      type: String,
      enum: ['queued', 'dispatched', 'running', 'retrying', 'completed', 'failed', 'canceled'],
      index: true,
    },
    attemptCount: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: 1, min: 1 },
    heartbeatAt: { type: Date },
    lastOutputAt: { type: Date },
    lastError: { type: String, maxlength: 10_000 },
    resourceUsage: {
      peakCpuPercent: { type: Number },
      peakMemoryBytes: { type: Number },
      peakMemoryPercent: { type: Number },
    },
    artifactDir: { type: String, maxlength: 2000 },
    stdoutPath: { type: String, maxlength: 2000 },
    stderrPath: { type: String, maxlength: 2000 },
    combinedPath: { type: String, maxlength: 2000 },
    exitPath: { type: String, maxlength: 2000 },
    executionRef: {
      pid: { type: Number },
      processGroupId: { type: Number },
      unitName: { type: String, maxlength: 256 },
    },
    recoveryState: { type: String, maxlength: 120 },
    lastRecoveryError: { type: String, maxlength: 10_000 },
    worktreePath: { type: String, trim: true, maxlength: 2000 },
  },
  { timestamps: true }
);

AIRunnerRunSchema.index({ status: 1, startedAt: -1 });
AIRunnerRunSchema.index({ jobStatus: 1, startedAt: -1 });
AIRunnerRunSchema.index({ promptId: 1, startedAt: -1 });
AIRunnerRunSchema.index({ scheduleId: 1, startedAt: -1 });
AIRunnerRunSchema.index({ workspaceId: 1, startedAt: -1 });
AIRunnerRunSchema.index({ autoflowId: 1, startedAt: -1 });

const AIRunnerRun: Model<IAIRunnerRun> =
  mongoose.models.AIRunnerRun || mongoose.model<IAIRunnerRun>('AIRunnerRun', AIRunnerRunSchema);

export default AIRunnerRun;
