import { Box, Text } from 'ink';
import { escapeText } from './cli-modules';
import {
  formatTime,
  formatUptime,
  type DashboardOverview,
  type DashboardPage,
  type DashboardRecord,
  type ListView,
} from './data';

const accent = 'cyan';
const good = 'green';
const warn = 'yellow';
const bad = 'red';

function stateColor(state: string) {
  if (['online', 'ok', 'connected', 'succeeded'].includes(state)) return good;
  if (['failed', 'offline', 'error', 'timed_out', 'disconnected'].includes(state)) return bad;
  if (['degraded', 'queued', 'maintenance', 'interrupted'].includes(state)) return warn;
  return 'cyan';
}

function displayState(state: string) {
  return escapeText(state.replaceAll('_', ' ')).toUpperCase();
}

function MeterBar({ value, color }: { value?: number; color: string }) {
  const filled = value === undefined ? 0 : Math.round(Math.min(100, Math.max(value, 0)) / 10);
  return (
    <Text>
      <Text color={color}>{'━'.repeat(filled)}</Text>
      <Text dimColor>{'─'.repeat(10 - filled)}</Text>
    </Text>
  );
}

function percent(value?: number) {
  return value === undefined ? '—' : value.toFixed(1) + '%';
}

function Meter({ name, value, color }: { name: string; value?: number; color: string }) {
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="gray" paddingX={1} flexGrow={1}>
      <Text dimColor bold>
        {name}
      </Text>
      <Text color={color} bold>
        {percent(value)}
      </Text>
      <MeterBar color={color} value={value} />
    </Box>
  );
}

export function OverviewPanel({ data, wide }: { data: DashboardOverview; wide: boolean }) {
  const { health, worker } = data;
  const healthState = (
    <Text color={stateColor(health.status)} bold>
      ● {health.status === 'ok' ? 'HEALTHY' : 'DEGRADED'}
    </Text>
  );
  const services = (
    <>
      <Text>
        Database{' '}
        <Text color={stateColor(health.database)} bold>
          ● {displayState(health.database)}
        </Text>
      </Text>
      {worker && (
        <Text wrap="truncate-end">
          Script Runner{' '}
          <Text color={worker.online ? good : warn} bold>
            ● {worker.online ? 'ONLINE' : worker.supported ? 'OFFLINE' : 'UNAVAILABLE'}
          </Text>
          {wide && worker.runtimes.length > 0 && (
            <Text dimColor> · {worker.runtimes.map(escapeText).join(', ')}</Text>
          )}
        </Text>
      )}
      <Text dimColor>Snapshot {formatTime(health.timestamp)}</Text>
    </>
  );

  if (!wide) {
    return (
      <Box
        borderStyle="round"
        borderColor={stateColor(health.status)}
        flexDirection="column"
        paddingX={1}
      >
        <Text>
          {healthState} <Text dimColor> · Uptime {formatUptime(health.uptime)}</Text>
        </Text>
        <Text>
          CPU <MeterBar color="cyan" value={health.metrics?.cpu} />{' '}
          <Text bold>{percent(health.metrics?.cpu)}</Text>
        </Text>
        <Text>
          Memory <MeterBar color="magenta" value={health.metrics?.memory} />{' '}
          <Text bold>{percent(health.metrics?.memory)}</Text>
        </Text>
        {services}
      </Box>
    );
  }
  return (
    <Box flexDirection="column" gap={1}>
      <Box gap={1}>
        <Box
          borderStyle="round"
          borderColor={stateColor(health.status)}
          paddingX={1}
          flexGrow={1}
          flexDirection="column"
        >
          <Text bold dimColor>
            INSTANCE HEALTH
          </Text>
          {healthState}
          <Text>
            Uptime <Text bold>{formatUptime(health.uptime)}</Text>
          </Text>
        </Box>
        <Meter name="CPU LOAD" value={health.metrics?.cpu} color="cyan" />
        <Meter name="MEMORY" value={health.metrics?.memory} color="magenta" />
      </Box>
      <Box borderStyle="round" borderColor="gray" flexDirection="column" paddingX={1}>
        <Text bold color={accent}>
          SERVICES
        </Text>
        {services}
      </Box>
    </Box>
  );
}

const headings = {
  databases: ['DATABASE', 'STATUS', 'ENGINE'],
  fleet: ['NODE', 'STATUS', 'LAST SEEN'],
  scripts: ['SCRIPT', 'LANGUAGE', 'FOLDER'],
  runs: ['RUN', 'STATUS', 'CREATED'],
  aiRunner: ['RUN ID', 'STATUS', 'QUEUED'],
} as const;

export function ListPanel({
  data,
  view,
  section,
  selected,
  width,
  visible,
}: {
  data: DashboardPage;
  view: ListView;
  section: 'scripts' | 'runs';
  selected: number;
  width: number;
  visible: number;
}) {
  const wide = width >= 68;
  const secondary = wide ? 14 : 12;
  const offset = Math.max(0, selected - visible + 1);
  const columns = headings[view === 'scripts' ? section : view];
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="gray" paddingX={1}>
      <Box>
        <Box flexGrow={1} flexBasis={0} minWidth={0}>
          <Text bold color={accent}>
            {columns[0]}
          </Text>
        </Box>
        <Box width={secondary}>
          <Text bold color={accent}>
            {columns[1]}
          </Text>
        </Box>
        {wide && (
          <Box width={22}>
            <Text bold color={accent}>
              {columns[2]}
            </Text>
          </Box>
        )}
      </Box>
      {data.rows.length === 0 && <Text dimColor>No records on this page.</Text>}
      {data.rows.slice(offset, offset + visible).map((row, index) => {
        const active = offset + index === selected;
        return (
          <Box key={row.id}>
            <Box flexGrow={1} flexBasis={0} minWidth={0}>
              <Text bold={active} color={active ? accent : undefined} wrap="truncate-end">
                {active ? '▸ ' : '  '}
                {escapeText(row.title)}
              </Text>
            </Box>
            <Box width={secondary}>
              <Text color={stateColor(row.state)} wrap="truncate-end">
                {displayState(row.state)}
              </Text>
            </Box>
            {wide && (
              <Box width={22}>
                <Text dimColor wrap="truncate-end">
                  {escapeText(row.detail)}
                </Text>
              </Box>
            )}
          </Box>
        );
      })}
    </Box>
  );
}

export function RecordPanel({ data }: { data: DashboardRecord }) {
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
      <Text color={accent} bold wrap="truncate-end">
        {escapeText(data.title)}
      </Text>
      {data.fields.map(([key, value]) => (
        <Box key={key}>
          <Box width={18}>
            <Text dimColor>{key}</Text>
          </Box>
          <Box flexGrow={1} flexBasis={0} minWidth={0}>
            <Text wrap="truncate-end">{escapeText(value)}</Text>
          </Box>
        </Box>
      ))}
    </Box>
  );
}
