import { useEffect, useEffectEvent, useState } from 'react';

type Draft = { templateId: string; hostPort: number };
type PortCheck = {
  draft?: Draft;
  host: string;
  gatewayId?: string;
  value: string;
  state:
    | 'automatic'
    | 'available'
    | 'busy'
    | 'error'
    | 'suggesting'
    | 'checking'
    | 'invalid'
    | 'offline';
  defaultDataRoot?: string;
};

function validPort(port: number, gatewayId?: string) {
  return Number.isInteger(port) && port >= (gatewayId ? 1024 : 1) && port <= 65535;
}

export function useDatabasePort(
  host: string,
  value: string,
  online: boolean,
  onSuggest: (value: string) => void,
  gatewayId?: string,
  draft?: Draft
) {
  const initial: PortCheck = {
    host,
    gatewayId,
    draft,
    value,
    state: !online
      ? 'offline'
      : gatewayId && value === ''
        ? 'automatic'
        : validPort(Number(value), gatewayId)
          ? 'checking'
          : 'invalid',
  };
  const [check, setCheck] = useState(initial);
  // Invalidate the previous verdict before rendering, even when the user
  // switches away and back within the debounce window.
  if (
    check.gatewayId !== gatewayId ||
    check.draft?.templateId !== draft?.templateId ||
    !Object.is(check.draft?.hostPort, draft?.hostPort) ||
    check.host !== host ||
    check.value !== value ||
    (check.state === 'offline') !== !online
  ) {
    setCheck({
      ...initial,
      defaultDataRoot: check.host === host ? check.defaultDataRoot : undefined,
    });
  }
  const applySuggestion = useEffectEvent(onSuggest);
  useEffect(() => {
    if (check.state !== 'checking' && check.state !== 'suggesting') return;
    const suggest = check.state === 'suggesting';
    const controller = new AbortController();
    const { signal } = controller;
    async function probe() {
      try {
        const path =
          check.gatewayId && !check.draft
            ? encodeURIComponent(check.gatewayId) + '/action'
            : 'port';
        const response = await fetch(
          '/api/modules/databases/' + path + '?nodeId=' + encodeURIComponent(check.host),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...(check.gatewayId ? { action: 'gateway-port', ...check.draft } : {}),
              ...(!suggest ? { port: Number(check.value) } : {}),
            }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
          }
        );
        const data = await response.json();
        if (signal.aborted) return;
        if (
          !response.ok ||
          !validPort(data.port, check.gatewayId) ||
          typeof data.available !== 'boolean' ||
          (suggest ? !data.available : data.port !== Number(check.value))
        )
          throw new Error();
        const nextValue = suggest ? String(data.port) : check.value;
        if (suggest) applySuggestion(nextValue);
        setCheck({
          host: check.host,
          gatewayId: check.gatewayId,
          draft: check.draft,
          value: nextValue,
          state: data.available ? 'available' : 'busy',
          defaultDataRoot: data.defaultDataRoot,
        });
      } catch {
        if (!signal.aborted) setCheck({ ...check, state: 'error' });
      }
    }
    const timer = suggest ? undefined : setTimeout(probe, 300);
    if (suggest) void probe();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [check]);

  return {
    state: check.state,
    suggest: () => setCheck({ ...check, state: 'suggesting' }),
    retry: () =>
      setCheck({
        ...check,
        state: validPort(Number(value), gatewayId) ? 'checking' : 'suggesting',
      }),
    defaultDataRoot: check.defaultDataRoot,
  };
}
