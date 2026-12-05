import { randomUUID } from 'node:crypto';

type Closable = { close(): Promise<void> };
type Entry<T> = { owner: string; resource: T; lastUsed: number };

export class BrowserSessionManager<T extends Closable> {
  private sessions = new Map<string, Entry<T>>();
  private launching = 0;
  constructor(
    private launch: () => Promise<T>,
    private limit = 3
  ) {}

  async start(owner: string): Promise<string> {
    if (this.sessions.size + this.launching >= this.limit)
      throw new Error('Browser session limit reached.');
    this.launching++;
    try {
      const resource = await this.launch();
      const id = randomUUID();
      this.sessions.set(id, { owner, resource, lastUsed: Date.now() });
      return id;
    } finally {
      this.launching--;
    }
  }

  get(id: string, owner: string): T | undefined {
    const entry = this.sessions.get(id);
    if (!entry || entry.owner !== owner) return undefined;
    entry.lastUsed = Date.now();
    return entry.resource;
  }

  async stop(id: string, owner: string): Promise<void> {
    const entry = this.sessions.get(id);
    if (!entry || entry.owner !== owner) return;
    this.sessions.delete(id);
    await entry.resource.close();
  }

  async expire(idleMs: number): Promise<void> {
    const cutoff = Date.now() - idleMs;
    await Promise.all(
      [...this.sessions.entries()]
        .filter(([, entry]) => entry.lastUsed < cutoff)
        .map(([id, entry]) => this.stop(id, entry.owner))
    );
  }
}
