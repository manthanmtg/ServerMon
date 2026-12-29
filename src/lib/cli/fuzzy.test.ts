/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import {
  findCliAction,
  getCliActionSuggestions,
  getCliCommandSuggestions,
  getCliResourceSuggestions,
} from './contract';
import { damerauDistance, fuzzyScore, rankFuzzyMatches } from './fuzzy';

describe('CLI fuzzy matching', () => {
  it('treats adjacent transpositions as a single edit', () => {
    expect(damerauDistance('logn', 'login')).toBe(1);
    expect(damerauDistance('reboto', 'reboot')).toBe(1);
    expect(damerauDistance('moduls', 'modules')).toBe(1);
  });

  it('scores prefixes, segments, and multi-token phrases higher than unrelated words', () => {
    expect(fuzzyScore('upd', 'updates')).toBeGreaterThan(0.85);
    expect(fuzzyScore('node', 'fleet.nodes')).toBeGreaterThan(0.75);
    expect(fuzzyScore('update start', 'updates start')).toBeGreaterThan(0.85);
    expect(fuzzyScore('quux', 'modules')).toBeLessThan(0.45);
  });

  it('returns top 3 ranked candidates above minScore', () => {
    const candidates = [
      { item: 'servermon updates status', terms: ['updates status', 'status'] },
      { item: 'servermon updates start', terms: ['updates start', 'start'] },
      { item: 'servermon updates schedule show', terms: ['updates schedule show', 'schedule'] },
      { item: 'servermon modules', terms: ['modules'] },
    ];
    const matches = rankFuzzyMatches('update start', candidates, { limit: 3, minScore: 0.5 });
    expect(matches[0]?.item).toBe('servermon updates start');
    expect(matches.length).toBeLessThanOrEqual(3);
    expect(matches.some((m) => m.item === 'servermon modules')).toBe(false);
  });

  it('suggests ai-runner.bundle preview across bare commands, resource typos, and action typos', () => {
    expect(getCliCommandSuggestions(['preview'])).toContain(
      'servermon run ai-runner.bundle preview --input FILE'
    );
    expect(getCliResourceSuggestions('bundle', 'run', ['preview'])).toContain(
      'servermon run ai-runner.bundle preview --input FILE'
    );
    expect(getCliActionSuggestions('prev', 'ai-runner.bundle')).toContain(
      'servermon run ai-runner.bundle preview --input FILE'
    );
  });

  it('suggests ai-runner.workspaces commands across bare commands, aliases, resource typos, and action typos', () => {
    expect(getCliCommandSuggestions(['workspaces'])).toContain(
      'servermon list ai-runner.workspaces'
    );
    expect(getCliCommandSuggestions(['worktrees'])).toContain(
      'servermon list ai-runner.workspaces'
    );
    expect(getCliCommandSuggestions(['ai-runner', 'workspaces'])[0]).toBe(
      'servermon list ai-runner.workspaces'
    );
    expect(getCliResourceSuggestions('workspace', 'list')).toContain(
      'servermon list ai-runner.workspaces'
    );
    expect(getCliActionSuggestions('dir', 'ai-runner.workspaces')).toContain(
      'servermon run ai-runner.workspaces directories'
    );
    expect(getCliActionSuggestions('detect', 'ai-runner.workspaces')).toContain(
      'servermon run ai-runner.workspaces detect-git --input FILE'
    );
  });

  it('suggests script start and rerun commands with confirmation flags', () => {
    expect(getCliCommandSuggestions(['start', 'script'])).toContain(
      'servermon run script-runner.scripts start SCRIPTID -y'
    );
    expect(getCliActionSuggestions('rerun', 'script-runner.runs')).toContain(
      'servermon run script-runner.runs rerun RERUNOF -y'
    );
  });

  it('suggests script metadata lookup and rename commands for natural aliases', () => {
    expect(getCliCommandSuggestions(['get', 'script'])).toContain(
      'servermon get script-runner.scripts ID'
    );
    expect(getCliCommandSuggestions(['rename', 'script'])).toContain(
      'servermon update script-runner.scripts ID --title TITLE --folder FOLDER'
    );
    expect(getCliCommandSuggestions(['move', 'script'])).toContain(
      'servermon update script-runner.scripts ID --title TITLE --folder FOLDER'
    );
  });

  it('suggests script-runner.runs commands for natural aliases', () => {
    expect(getCliCommandSuggestions(['script', 'runs'])).toContain(
      'servermon list script-runner.runs'
    );
    expect(getCliCommandSuggestions(['script', 'run', 'status'])).toContain(
      'servermon get script-runner.runs ID'
    );
    expect(getCliCommandSuggestions(['show', 'script', 'run'])).toContain(
      'servermon get script-runner.runs ID'
    );
    expect(getCliCommandSuggestions(['script', 'logs'])).toContain(
      'servermon run script-runner.runs output ID'
    );
    expect(getCliCommandSuggestions(['stop', 'run'])).toContain(
      'servermon run script-runner.runs stop ID'
    );
    expect(getCliCommandSuggestions(['rerun', 'script'])).toContain(
      'servermon run script-runner.runs rerun RERUNOF -y'
    );
  });

  it('suggests script-runner schedule commands for natural aliases', () => {
    expect(getCliCommandSuggestions(['script', 'schedule'])).toContain(
      'servermon run script-runner.scripts schedule ID'
    );
    expect(getCliCommandSuggestions(['update', 'script', 'schedule'])).toContain(
      'servermon update script-runner.schedules ID --input FILE'
    );
    expect(getCliCommandSuggestions(['delete', 'script', 'schedule'])).toContain(
      'servermon run script-runner.schedules delete ID -y'
    );
  });

  it('suggests apps rollback with --release and -y across bare commands, resources, and actions', () => {
    expect(getCliCommandSuggestions(['rollback'])).toContain(
      'servermon run apps rollback SLUG --release RELEASE_ID -y'
    );
    expect(getCliResourceSuggestions('app', 'run', ['rollback'])).toContain(
      'servermon run apps rollback SLUG --release RELEASE_ID -y'
    );
    expect(getCliActionSuggestions('rolback', 'apps')).toContain(
      'servermon run apps rollback SLUG --release RELEASE_ID -y'
    );
  });

  it('suggests system reboot across reboot/restart aliases, resource typos, and action typos', () => {
    expect(getCliCommandSuggestions(['restart'])).toContain('servermon run system reboot -y');
    expect(getCliCommandSuggestions(['host', 'reboot'])).toContain(
      'servermon run system reboot -y'
    );
    expect(getCliResourceSuggestions('restart', 'run')).toContain('servermon run system reboot -y');
    expect(getCliActionSuggestions('reboto', 'system')).toContain('servermon run system reboot -y');
  });

  it('suggests ai-runner status for bare ai-runner aliases, typos, and unavailable actions', () => {
    expect(getCliCommandSuggestions(['ai-runner'])).toContain('servermon run ai-runner status');
    expect(getCliCommandSuggestions(['ai-runer'])).toContain('servermon run ai-runner status');
    expect(getCliCommandSuggestions(['runner', 'status'])).toContain(
      'servermon run ai-runner status'
    );
  });

  it('suggests endpoints commands with confirmation and execution flags', () => {
    expect(getCliCommandSuggestions(['webhooks'])).toContain('servermon list endpoints');
    expect(getCliCommandSuggestions(['show', 'endpoint'])).toContain(
      'servermon get endpoints SLUG'
    );
    expect(getCliCommandSuggestions(['add', 'webhook'])).toContain(
      'servermon create endpoints --input FILE'
    );
    expect(getCliCommandSuggestions(['edit', 'endpoint'])).toContain(
      'servermon update endpoints --input FILE'
    );
    expect(getCliCommandSuggestions(['enable', 'endpoint'])).toContain(
      'servermon run endpoints enable SLUG'
    );
    expect(getCliCommandSuggestions(['pause', 'endpoint'])).toContain(
      'servermon run endpoints disable SLUG'
    );
    expect(getCliCommandSuggestions(['clone', 'endpoint'])).toContain(
      'servermon run endpoints duplicate SLUG'
    );
    expect(getCliCommandSuggestions(['endpoint', 'logs'])).toContain(
      'servermon run endpoints logs SLUG'
    );
    expect(getCliActionSuggestions('delet', 'endpoints')).toContain(
      'servermon run endpoints delete SLUG -y'
    );
    expect(getCliActionSuggestions('outpt', 'endpoints')).toContain(
      'servermon run endpoints output SLUG --execution LOG_ID'
    );
  });

  it('suggests list crons for crontab alias and cron action commands', () => {
    expect(getCliCommandSuggestions(['crontab'])).toContain('servermon list crons');
    expect(getCliCommandSuggestions(['delete', 'cron'])).toContain(
      'servermon run crons delete ID -y'
    );
    expect(getCliCommandSuggestions(['delete', 'crons', 'job-id'])).toContain(
      'servermon run crons delete ID -y'
    );
    expect(getCliCommandSuggestions(['start', 'cron'])).toContain(
      'servermon run crons start ID -y'
    );
    expect(getCliCommandSuggestions(['cron', 'logs'])).toContain('servermon run crons runs ID');
    expect(getCliCommandSuggestions(['show', 'cron'])).toContain('servermon get crons ID');
    expect(getCliCommandSuggestions(['add', 'cron'])).toContain(
      'servermon create crons --input FILE'
    );
    expect(getCliCommandSuggestions(['new', 'cron'])).toContain(
      'servermon create crons --input FILE'
    );
    expect(getCliCommandSuggestions(['python', 'env'])).toContain(
      'servermon list python-environments'
    );
    expect(getCliCommandSuggestions(['venv'])).toContain('servermon list python-environments');
    expect(getCliCommandSuggestions(['show', 'python', 'environment'])).toContain(
      'servermon get python-environments ID'
    );
    expect(getCliActionSuggestions('stat', 'ai-runner')).toContain(
      'servermon run ai-runner status'
    );
    expect(() => findCliAction('ai-runner', 'list')).toThrowError(
      'Action "list" is unavailable for ai-runner. Run servermon describe ai-runner.'
    );
    try {
      findCliAction('ai-runner', 'get');
    } catch (error) {
      expect(error).toMatchObject({
        code: 'ACTION_UNKNOWN',
        fields: ['servermon run ai-runner status'],
      });
    }
  });
});
