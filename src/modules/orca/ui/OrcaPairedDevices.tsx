import { Button } from '@/components/ui/button';

export type Device = { deviceId: string; scope: string; lastSeenAt: number | null };

interface OrcaPairedDevicesProps {
  devices: Device[] | undefined;
  ready: boolean;
  disabled: boolean;
  onList: () => void;
  onRevoke: (deviceId: string) => void;
}

export function OrcaPairedDevices({
  devices,
  ready,
  disabled,
  onList,
  onRevoke,
}: OrcaPairedDevicesProps) {
  return (
    <>
      <h2 className="mb-3 mt-6 font-semibold">Paired devices</h2>
      <Button variant="outline" disabled={!ready || disabled} onClick={onList}>
        List devices
      </Button>
      {devices?.length === 0 && (
        <p className="mt-3 text-sm text-muted-foreground">No paired devices.</p>
      )}
      {devices && devices.length > 0 && (
        <ul aria-label="Paired devices" className="mt-2 divide-y">
          {devices.map((d) => (
            <li
              key={d.deviceId}
              className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
            >
              <span>
                {d.scope} · {d.deviceId.slice(0, 8)} ·{' '}
                {d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : 'Unused offer'}
              </span>
              <Button variant="outline" disabled={disabled} onClick={() => onRevoke(d.deviceId)}>
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
