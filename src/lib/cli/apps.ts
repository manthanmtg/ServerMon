import connectDB from '@/lib/db';
import ManagedApp from '@/models/ManagedApp';
import {
  APPS_WORKER_UNAVAILABLE_MESSAGE,
  AppsWorkerUnavailableError,
  enqueueAppOperation,
} from '@/lib/apps/application/enqueue-operation';
import {
  ActiveAppOperationError,
  findAppOperationById,
} from '@/lib/apps/repositories/operation-repository';
import type { AppOperationType } from '@/modules/apps/types';
import { CliError } from './contract';

const queryTimeout = 5000;

interface CliCredential {
  tokenName?: string;
}

export interface CliAppOperationRequest {
  type: AppOperationType;
  slug: string;
  releaseId?: string;
}

interface CliAppRow {
  _id: { toString: () => string };
  slug: string;
}

function requestedByForCli(credential: CliCredential) {
  return {
    username: credential.tokenName ? 'cli:' + credential.tokenName : 'cli:environment',
    role: 'cli',
  };
}

function operationFailure(error: unknown): CliError {
  if (error instanceof ActiveAppOperationError) {
    return new CliError('CONFLICT', 'Another app operation is already active for this app.');
  }
  if (error instanceof AppsWorkerUnavailableError) {
    return new CliError('TRANSPORT_ERROR', APPS_WORKER_UNAVAILABLE_MESSAGE);
  }
  if (error instanceof Error && error.message === 'App not found') {
    return new CliError('RECORD_NOT_FOUND', 'App not found.');
  }
  return new CliError('INTERNAL_ERROR', 'Could not queue the app operation.');
}

export async function enqueueCliAppOperation(
  credential: CliCredential,
  { type, slug, releaseId }: CliAppOperationRequest
) {
  await connectDB();
  const app = (await ManagedApp.findOne({ slug, deletedAt: null }, '_id slug')
    .maxTimeMS(queryTimeout)
    .lean()) as CliAppRow | null;
  if (!app) throw new CliError('RECORD_NOT_FOUND', 'App not found.');
  try {
    const { operation } = await enqueueAppOperation({
      appId: app._id.toString(),
      type,
      ...(releaseId !== undefined && { targetReleaseId: releaseId }),
      requestedBy: requestedByForCli(credential),
    });
    return { data: { operation } };
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw operationFailure(error);
  }
}

export async function getCliAppOperation(operationId: string) {
  await connectDB();
  return findAppOperationById(operationId);
}
