import type { Stats } from '@/lib/llm/contract';

export type Message = {
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  thinking?: string;
  tools?: unknown[];
  metrics?: Stats;
  partial?: boolean;
};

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
    controller: null as AbortController | null,
  };
}

// A stream belongs to the signed-in user's target, independent of mounted views.
class ChatSession {
  private state = initialState();
  private listeners = new Set<() => void>();
  constructor(private storage: string) {}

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
  reset() {
    this.state.controller?.abort();
    this.update(initialState());
  }
}

const sessions = new Map<string, ChatSession>();
const selections = new Map<string, string>();
export function lastTarget(user: string) {
  return selections.get(user);
}
export function selectTarget(user: string, key: string) {
  selections.set(user, key);
}
export function chatSession(user: string, key: string) {
  const storage = 'servermon:llm:' + user + ':' + key;
  let session = sessions.get(storage);
  if (!session) {
    session = new ChatSession(storage);
    sessions.set(storage, session);
    session.restore();
  }
  return session;
}
export function forgetChatSessions() {
  for (const session of sessions.values()) session.reset();
  sessions.clear();
  selections.clear();
}
