import { z } from 'zod';
import { runIdInput, scriptFolderPatchInput, scriptPatchInput } from '@/lib/script-runner/schemas';
import { patchSavedScript } from '@/lib/script-runner/scripts';
import { findScript, scriptResponse, scriptSummary } from '@/lib/script-runner/store';
import { authorized, body, data, failure, type ById } from '../../_shared';

export const dynamic = 'force-dynamic';

export function GET(request: Request, { params }: ById) {
  return authorized(request, async () => {
    const script = await findScript(runIdInput.parse((await params).id))
      .select('+source +environmentSeal +attachments')
      .lean();
    return script ? data(scriptResponse(script)) : failure('Script not found.', 404);
  });
}

export function PATCH(request: Request, { params }: ById) {
  return authorized(request, async () => {
    const draft = await body(request, z.union([scriptFolderPatchInput, scriptPatchInput]));
    if (!('source' in draft)) {
      const script = await findScript(runIdInput.parse((await params).id))
        .findOneAndUpdate({}, { $set: { folder: draft.folder } }, { returnDocument: 'after' })
        .lean();
      return script ? data(scriptSummary(script)) : failure('Script not found.', 404);
    }
    const id = runIdInput.parse((await params).id);
    const script = await patchSavedScript(id, draft);
    return script ? data(scriptResponse(script)) : failure('Script not found.', 404);
  });
}

export function DELETE(request: Request, { params }: ById) {
  return authorized(request, async () => {
    const result = await findScript(runIdInput.parse((await params).id)).deleteOne();
    return result.deletedCount ? data({ deleted: true }) : failure('Script not found.', 404);
  });
}
