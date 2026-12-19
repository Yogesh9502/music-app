export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
  duration: number;
}

type Listener = (items: ToastItem[]) => void;

const listeners = new Set<Listener>();
let items: ToastItem[] = [];

function emit() {
  const snapshot = [...items];
  listeners.forEach(listener => listener(snapshot));
}

export function showToast(message: string, tone: ToastTone = 'info', duration = 2800): void {
  const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const next: ToastItem = { id, message, tone, duration };
  items = [...items.slice(-3), next];
  emit();

  window.setTimeout(() => {
    dismissToast(id);
  }, duration);
}

export function dismissToast(id: string): void {
  const next = items.filter(item => item.id !== id);
  if (next.length === items.length) return;
  items = next;
  emit();
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  listener([...items]);
  return () => {
    listeners.delete(listener);
  };
}
