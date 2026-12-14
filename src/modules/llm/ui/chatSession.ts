import type { ChatMessage, ChatSnapshot } from '@/lib/llm/contract';
import { send } from './shared';

export type Message = ChatMessage;

function initialState() {
  return {
    messages: [] as Message[],
    prompt: '',
    system: '',
    tools: '',
    structured: false,
    image: '',
    params: {} as Record<string, number>,
    error: '',
    retain: false,
    run: null as string | null,
    running: false,
    started: undefined as number | undefined,
    busy: true,
    reconnecting: false,
  };
}

class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

async function request<T>(action: string, data: unknown, id?: string): Promise<T> {
  const response = await send(action, data, id, AbortSignal.timeout(15000));
  const value = await response.json();
  if (!response.ok) throw new RequestError(value.error || 'Request failed', response.status);
  return value;
}

class ChatSession {
  private state = initialState();
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private version = 0;
  private changing = false;
  private unconfirmed?: { turns: Message[]; error: string };
  private retry = 0;
  private connected = false;
  constructor(
    private storage: string,
    private target: string
  ) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  update = (patch: Partial<typeof this.state>) => {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  };
  restore() {
    try {
      const saved = localStorage.getItem(this.storage);
      if (saved) {
        const messages: Message[] = JSON.parse(saved);
        if (!Array.isArray(messages)) throw new Error('Invalid chat history');
        this.update({ messages, retain: true });
      }
    } catch {
      this.update({ error: 'Browser history unavailable' });
    }
  }
  remember(retain: boolean) {
    this.update({ retain });
    try {
      if (retain)
        localStorage.setItem(
          this.storage,
          JSON.stringify(this.state.messages.map((m) => ({ ...m, images: undefined })))
        );
      else localStorage.removeItem(this.storage);
    } catch {
      this.update({
        error: retain
          ? 'Unable to save history in this browser'
          : 'Unable to remove saved history in this browser',
      });
    }
  }
  private schedule(delay: number) {
    clearTimeout(this.timer);
    if (this.connected) this.timer = setTimeout(() => void this.sync(), delay);
  }
  connect = () => {
    this.connected = true;
    const resume = () => {
      if (!document.hidden && !this.changing) void this.sync();
    };
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    resume();
    return () => {
      this.connected = false;
      clearTimeout(this.timer);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  };
  private apply(value: ChatSnapshot) {
    let messages = this.state.messages;
    const pending = this.unconfirmed;
    this.unconfirmed = undefined;
    const advanced = value.run !== this.state.run;
    const accepted =
      pending &&
      advanced &&
      value.history?.length === pending.turns.length &&
      value.history.every(
        (m, i) => m.role === pending.turns[i].role && m.content === pending.turns[i].content
      );
    if (value.answer && (advanced || this.state.running)) {
      const history = accepted ? pending.turns : (value.history ?? messages.slice(0, -1));
      messages = [...history, value.answer];
    } else if (!value.run && this.state.run) messages = [];
    this.retry = 0;
    this.update({
      messages,
      run: value.run,
      running: value.running,
      started: value.started,
      error: value.error || (pending && !accepted ? pending.error : ''),
      ...(accepted && this.state.prompt === pending.turns.at(-1)?.content
        ? { prompt: '', image: '' }
        : {}),
      busy: false,
      reconnecting: false,
    });
    if (value.running) this.schedule(650);
    else if (this.state.retain) this.remember(true);
  }
  private async sync() {
    clearTimeout(this.timer);
    if (this.changing || document.hidden) return;
    const version = ++this.version;
    try {
      const value = await request<ChatSnapshot>('chatControl', {
        operation: 'read',
        target: this.target,
        run: this.state.run,
      });
      if (version === this.version) this.apply(value);
    } catch (err) {
      if (version !== this.version) return;
      if (err instanceof RequestError && err.status < 500 && err.status !== 429) {
        this.update({ error: err.message, reconnecting: false, busy: true });
        return;
      }
      this.update({ reconnecting: true });
      this.schedule(Math.min(8000, 500 * 2 ** this.retry++));
    }
  }
  async start(action: string, data: object, endpoint: string, turns: Message[]) {
    if (this.changing || this.state.running || this.state.busy) return;
    const version = ++this.version;
    this.changing = true;
    const draft = this.state.prompt;
    this.update({ busy: true, error: '', reconnecting: false });
    try {
      const { run } = await request<{ run: string }>(
        action,
        { ...data, previous: this.state.run },
        endpoint || undefined
      );
      if (version !== this.version) return;
      this.update({
        run,
        running: true,
        busy: false,
        prompt: this.state.prompt === draft ? '' : this.state.prompt,
        image: '',
        messages: [...turns, { role: 'assistant', content: '', partial: true }],
      });
      this.schedule(100);
    } catch (err) {
      if (version !== this.version) return;
      if (err instanceof RequestError && err.status < 500 && err.status !== 409) {
        this.update({ busy: false, error: err.message });
      } else {
        // The server may have accepted the turn. Read its state without resending the prompt.
        this.unconfirmed = {
          turns,
          error:
            err instanceof RequestError
              ? err.message
              : 'Message delivery could not be confirmed. Check the chat before sending again.',
        };
        this.update({ reconnecting: true });
        this.schedule(500);
      }
    } finally {
      if (version === this.version) this.changing = false;
    }
  }
  async control(operation: 'stop' | 'clear') {
    if (this.changing) return;
    const version = ++this.version;
    this.changing = true;
    this.update({ busy: true });
    try {
      const snapshot = await request<ChatSnapshot>('chatControl', {
        target: this.target,
        run: this.state.run,
        operation,
      });
      if (version !== this.version) return;
      if (operation === 'clear') {
        this.update({ ...initialState(), busy: false });
        this.remember(false);
      } else this.apply(snapshot);
    } catch (err) {
      if (version !== this.version) return;
      this.update({
        busy: false,
        error:
          err instanceof RequestError
            ? err.message
            : 'Could not confirm ' + operation + '. Check the connection and try again.',
      });
      this.schedule(1200);
    } finally {
      if (version === this.version) this.changing = false;
    }
  }
  dispose() {
    this.version++;
    clearTimeout(this.timer);
    this.connected = false;
    this.unconfirmed = undefined;
    this.update(initialState());
  }
}

const sessions = new Map<string, ChatSession>();
const selections = new Map<string, string>();
export function lastTarget(user: string) {
  try {
    return selections.get(user) ?? localStorage.getItem('servermon:llm:last:' + user);
  } catch {
    return selections.get(user);
  }
}
export function selectTarget(user: string, key: string) {
  selections.set(user, key);
  try {
    localStorage.setItem('servermon:llm:last:' + user, key);
  } catch {
    /* Selection still works in memory. */
  }
}
export function chatSession(user: string, key: string) {
  const storage = 'servermon:llm:' + user + ':' + key;
  let session = sessions.get(storage);
  if (!session) {
    session = new ChatSession(storage, key);
    sessions.set(storage, session);
    session.restore();
  }
  return session;
}
export function forgetChatSessions() {
  for (const session of sessions.values()) session.dispose();
  sessions.clear();
  selections.clear();
}
