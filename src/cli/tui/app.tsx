import { useEffect, useState } from 'react';
import { Box, Text, useApp, useInput, useStdout } from 'ink';
import { type CliCatalog } from '../client';
import type { Credentials } from '../contexts';
import { CliError, escapeText } from './cli-modules';
import {
  canReadRecord,
  canReadSection,
  defaultSection,
  readOverview,
  readPage,
  readRecord,
  viewLabels,
  type DashboardOverview,
  type DashboardPage,
  type DashboardRecord,
  type DashboardView,
  type ScriptRunnerSection,
} from './data';
import { ListPanel, OverviewPanel, RecordPanel } from './panels';

type Content =
  | { kind: 'overview'; data: DashboardOverview }
  | { kind: 'list'; data: DashboardPage }
  | { kind: 'record'; data: DashboardRecord }
  | { kind: 'error'; message: string };

export interface DashboardProps {
  credentials: Credentials;
  catalog: CliCatalog;
  context: string;
  views: DashboardView[];
}

const PAGE_SIZE = 12;

export function Dashboard({ credentials, catalog, context, views }: DashboardProps) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [size, setSize] = useState(() => ({
    columns: stdout.columns ?? 80,
    rows: stdout.rows ?? 24,
  }));
  useEffect(() => {
    const resize = () => setSize({ columns: stdout.columns ?? 80, rows: stdout.rows ?? 24 });
    stdout.on('resize', resize);
    return () => {
      stdout.off('resize', resize);
    };
  }, [stdout]);

  const [tab, setTab] = useState(0);
  const [section, setSection] = useState<ScriptRunnerSection>('scripts');
  const [trail, setTrail] = useState<string[]>([]);
  const [selection, setSelection] = useState(0);
  const [detail, setDetail] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [frame, setFrame] = useState<{ key: string; revision: number; content: Content } | null>(
    null
  );
  const view = views[tab];
  const cursor = trail.at(-1);
  const key = JSON.stringify([view, section, cursor, detail]);
  const content = frame?.key === key ? frame.content : null;
  const refreshing = !!content && frame?.revision !== refresh;
  const page = content?.kind === 'list' ? content.data : null;
  const selected = page ? Math.min(selection, Math.max(0, page.rows.length - 1)) : 0;
  const compact = size.columns < 68;
  const tooSmall = size.columns < 40 || size.rows < 20;
  const hasDetails = view !== 'overview' && canReadRecord(catalog, view, section);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    async function load(): Promise<Content> {
      if (view === 'overview') {
        return { kind: 'overview', data: await readOverview(credentials, catalog, signal) };
      }
      if (detail)
        return {
          kind: 'record',
          data: await readRecord(credentials, view, section, detail, signal),
        };
      return {
        kind: 'list',
        data: await readPage(credentials, view, section, { count: PAGE_SIZE, cursor }, signal),
      };
    }
    void load()
      .then((data) => {
        if (!signal.aborted) setFrame({ key, revision: refresh, content: data });
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        if (error instanceof CliError && error.code === 'INVALID_TOKEN') {
          exit(error);
        } else {
          setFrame({
            key,
            revision: refresh,
            content: {
              kind: 'error',
              message: error instanceof CliError ? error.message : 'Could not load this view.',
            },
          });
        }
      });
    return () => controller.abort();
  }, [catalog, credentials, cursor, detail, exit, key, refresh, section, view]);

  useEffect(() => {
    if (view !== 'overview') return;
    const timer = setInterval(() => setRefresh((revision) => revision + 1), 15_000);
    return () => clearInterval(timer);
  }, [view]);

  function selectView(index: number) {
    if (index === tab) return;
    setTab(index);
    if (views[index] === 'scripts') setSection(defaultSection(catalog));
    setTrail([]);
    setSelection(0);
    setDetail(null);
  }

  function toggleSection() {
    if (view !== 'scripts') return;
    const next: ScriptRunnerSection = section === 'scripts' ? 'runs' : 'scripts';
    if (!canReadSection(catalog, next)) return;
    setSection(next);
    setTrail([]);
    setSelection(0);
    setDetail(null);
  }

  useInput((input, pressed) => {
    if (input === 'q') return exit();
    if (input === 'r') return setRefresh((revision) => revision + 1);
    if (pressed.escape) return setDetail(null);
    if (pressed.tab || pressed.leftArrow || pressed.rightArrow) {
      const direction = pressed.shift || pressed.leftArrow ? -1 : 1;
      return selectView((tab + direction + views.length) % views.length);
    }
    if (/^[1-9]$/.test(input) && Number(input) <= views.length)
      return selectView(Number(input) - 1);
    if (input === 't') return toggleSection();
    if (view === 'overview' || detail) return;
    if (pressed.upArrow) return setSelection(Math.max(0, selected - 1));
    if (pressed.downArrow && page)
      return setSelection(Math.min(page.rows.length - 1, selected + 1));
    if (pressed.return && page?.rows[selected] && hasDetails)
      return setDetail(page.rows[selected].id);
    if (input === 'n' && page?.nextCursor) {
      setTrail([...trail, page.nextCursor]);
      setSelection(0);
    }
    if (input === 'p' && trail.length) {
      setTrail(trail.slice(0, -1));
      setSelection(0);
    }
  });

  if (tooSmall)
    return <Text color="yellow">Resize the terminal to at least 40 × 20, or press q to quit.</Text>;

  return (
    <Box flexDirection="column" width={size.columns - 1}>
      <Box
        borderStyle="round"
        borderColor="cyan"
        paddingX={1}
        flexDirection={compact ? 'column' : 'row'}
        justifyContent="space-between"
      >
        <Text bold color="cyan">
          ◆ SERVERMON
        </Text>
        <Text wrap="truncate-end">
          <Text bold>{escapeText(context)}</Text>
          <Text dimColor>
            {' '}
            · {escapeText(credentials.server)}
            {view === 'databases' ? ' · ' + escapeText(credentials.databaseNode ?? 'hub') : ''}
          </Text>
        </Text>
      </Box>
      <Box flexWrap="wrap" gap={1}>
        {views.map((item, index) => (
          <Text
            key={item}
            bold={index === tab}
            color={index === tab ? 'black' : undefined}
            backgroundColor={index === tab ? 'cyan' : undefined}
          >
            {' '}
            {index + 1} {viewLabels[item]}{' '}
          </Text>
        ))}
      </Box>
      {view === 'scripts' && (
        <Box flexWrap="wrap" gap={1}>
          {(['scripts', 'runs'] as const).map((item) => {
            const readable = canReadSection(catalog, item);
            return (
              <Text
                key={item}
                bold={item === section}
                color={item === section ? 'black' : readable ? undefined : 'gray'}
                backgroundColor={item === section ? 'cyan' : undefined}
              >
                {' '}
                {item === 'scripts' ? 'Scripts' : 'Runs'}
                {!readable && ' (no access)'}{' '}
              </Text>
            );
          })}
        </Box>
      )}
      {content?.kind === 'overview' && <OverviewPanel data={content.data} wide={!compact} />}
      {content?.kind === 'list' && view !== 'overview' && (
        <ListPanel
          data={content.data}
          view={view}
          section={section}
          selected={selected}
          width={size.columns}
          visible={Math.max(3, size.rows - (compact ? 13 : 10))}
        />
      )}
      {content?.kind === 'record' && <RecordPanel data={content.data} />}
      {content?.kind === 'error' && (
        <Box borderStyle="round" borderColor="red" flexDirection="column" paddingX={1}>
          <Text bold color="red">
            Could not load {viewLabels[view].toLowerCase()}
          </Text>
          <Text>{escapeText(content.message)}</Text>
        </Box>
      )}
      {!content && (
        <Box borderStyle="round" borderColor="gray" paddingX={1}>
          <Text color="cyan">Loading {detail ? 'details' : viewLabels[view].toLowerCase()}…</Text>
        </Box>
      )}
      {page && (
        <Text dimColor>
          Page {trail.length + 1} · {page.rows.length}{' '}
          {page.rows.length === 1 ? 'record' : 'records'}
          {(page.nextCursor || trail.length > 0) && ' · p/n Pages'}
        </Text>
      )}
      <Box flexWrap="wrap" columnGap={2}>
        <Text dimColor>Tab Views</Text>
        {view === 'scripts' && <Text dimColor>t Scripts/Runs</Text>}
        <Text dimColor>r Refresh</Text>
        {detail && <Text dimColor>Esc Back</Text>}
        {!detail && page && <Text dimColor>↑↓ Select</Text>}
        {!detail && page && hasDetails && <Text dimColor>Enter Details</Text>}
        <Text dimColor>q Quit</Text>
        {refreshing && <Text color="cyan">Refreshing…</Text>}
      </Box>
    </Box>
  );
}
