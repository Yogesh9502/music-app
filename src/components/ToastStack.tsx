import { useEffect, useState } from 'react';
import { dismissToast, subscribeToasts, type ToastItem } from '../lib/toast';
import { AppIcon } from './AppIcon';

export function ToastStack() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => subscribeToasts(setToasts), []);

  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map(toast => (
        <button
          key={toast.id}
          type="button"
          className={`toast-item toast-${toast.tone}`}
          onClick={() => dismissToast(toast.id)}
          style={{ '--toast-duration': `${toast.duration}ms` } as React.CSSProperties}
        >
          <span className="toast-icon" aria-hidden="true">
            <AppIcon
              name={toast.tone === 'success' ? 'check' : toast.tone === 'error' ? 'close' : 'music'}
              size={14}
            />
          </span>
          <span className="toast-message">{toast.message}</span>
          <span className="toast-timer" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
