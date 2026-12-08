import { applyScriptSchedule } from '@/lib/script-runner/schedules';
import { runIdInput, scheduleInput } from '@/lib/script-runner/schemas';
import { findScript } from '@/lib/script-runner/store';
import { authorized, body, data, failure, type ById } from '../../_shared';

export const dynamic = 'force-dynamic';

export function PUT(request: Request, { params }: ById) {
  return authorized(request, async ({ username }) => {
    const id = runIdInput.parse((await params).id);
    const input = await body(request, scheduleInput);
    const schedule = await applyScriptSchedule(id, input, input.enabled, username);
    return schedule ? data(schedule) : failure('Script not found.', 404);
  });
}

export function DELETE(request: Request, { params }: ById) {
  return authorized(request, async () => {
    const id = runIdInput.parse((await params).id);
    await findScript(id).updateOne({}, { $unset: { schedule: 1 } }, { timestamps: false });
    return data({ deleted: true });
  });
}
