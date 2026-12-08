import si, { type Systeminformation } from 'systeminformation';
import type { z } from 'zod';
import type { processListInput } from './contract';

function filesystemUsage(row: Systeminformation.FsSizeData) {
  return {
    mount: row.mount,
    type: row.type,
    totalBytes: row.size,
    usedBytes: row.used,
    availableBytes: row.available,
    usePercent: row.use,
  };
}

export async function listCliDisks() {
  const rows = await si.fsSize();
  return rows.sort((a, b) => a.mount.localeCompare(b.mount)).map(filesystemUsage);
}

export async function getCliDisk(mount: string) {
  const rows = await si.fsSize();
  const row = rows.find((filesystem) => filesystem.mount === mount);
  return row ? filesystemUsage(row) : null;
}

export async function readCliDiskHealth() {
  const rows = await si.diskLayout();
  return rows.map((row) => ({
    device: row.device,
    type: row.type,
    model: row.name,
    totalBytes: row.size,
    smartStatus: row.smartStatus || 'unknown',
    temperatureCelsius: row.temperature,
  }));
}

function processSummary(row: Systeminformation.ProcessesProcessData) {
  // Some platforms derive the name from a process title containing arguments.
  const executable = row.name.trim().split(/\s+/, 1)[0];
  return {
    pid: row.pid,
    parentPid: row.parentPid,
    name: /^[\p{L}\p{N}_.[\]-]{1,128}$/u.test(executable) ? executable : null,
    state: row.state,
    cpuPercent: row.cpu,
    memoryPercent: row.mem,
    residentMemoryBytes: row.memRss * 1024,
  };
}

export async function listCliProcesses({ sort, search, limit }: z.output<typeof processListInput>) {
  const snapshot = await si.processes();
  const metric = sort === 'memory' ? 'residentMemoryBytes' : 'cpuPercent';
  const needle = search?.toLowerCase();
  const rows = snapshot.list
    .filter(({ pid }) => Number.isInteger(pid) && pid > 0)
    .map(processSummary);
  return rows
    .filter(
      ({ pid, name }) => !needle || String(pid) === needle || name?.toLowerCase().includes(needle)
    )
    .sort((a, b) => b[metric] - a[metric] || a.pid - b.pid)
    .slice(0, limit);
}

export async function getCliProcess(pid: number) {
  const snapshot = await si.processes();
  const row = snapshot.list.find((process) => process.pid === pid);
  return row ? processSummary(row) : null;
}

export async function readCliProcessSummary() {
  const { all, running, blocked, sleeping, unknown } = await si.processes();
  return { total: all, running, blocked, sleeping, unknown };
}
