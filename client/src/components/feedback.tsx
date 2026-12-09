import { createContext, useCallback, useContext, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Icon } from './icons';
import { Button, Field, Modal, inputClass } from './ui';

// ---------- toasts ----------
type ToastKind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}
interface ToastApi {
  success(m: string): void;
  error(m: string): void;
  info(m: string): void;
}

// ---------- dialogs ----------
interface ConfirmOpts {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
}
interface PromptOpts {
  title: string;
  label: string;
  initial?: string;
  confirmLabel?: string;
  validate?: (value: string) => string | null;
}
interface DialogApi {
  confirm(o: ConfirmOpts): Promise<boolean>;
  prompt(o: PromptOpts): Promise<string | null>;
}

const ToastContext = createContext<ToastApi | null>(null);
const DialogContext = createContext<DialogApi | null>(null);

type DialogState =
  | { type: 'confirm'; opts: ConfirmOpts; resolve: (v: boolean) => void }
  | { type: 'prompt'; opts: PromptOpts; resolve: (v: string | null) => void };

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const nextId = useRef(1);

  const push = useCallback((kind: ToastKind, message: string) => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-4), { id, kind, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 4000);
  }, []);

  const toast = useMemo<ToastApi>(
    () => ({ success: (m) => push('success', m), error: (m) => push('error', m), info: (m) => push('info', m) }),
    [push],
  );
  const dialogs = useMemo<DialogApi>(
    () => ({
      confirm: (opts) => new Promise((resolve) => setDialog({ type: 'confirm', opts, resolve })),
      prompt: (opts) => new Promise((resolve) => setDialog({ type: 'prompt', opts, resolve })),
    }),
    [],
  );

  const close = () => setDialog(null);
  const colors: Record<ToastKind, string> = { success: 'border-success/30 text-success', error: 'border-danger/30 text-danger', info: 'border-action/30 text-action' };
  const icons = { success: 'check', error: 'alert', info: 'info' } as const;

  return (
    <ToastContext.Provider value={toast}>
      <DialogContext.Provider value={dialogs}>
        {children}
        <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} className={`anim-in pointer-events-auto flex items-start gap-2.5 rounded-md border bg-white px-3.5 py-3 text-[13px] shadow-pop ${colors[t.kind]}`}>
              <Icon name={icons[t.kind]} size={16} className="mt-0.5 shrink-0" />
              <span className="text-ink">{t.message}</span>
            </div>
          ))}
        </div>
        {dialog?.type === 'confirm' && (
          <Modal
            title={dialog.opts.title}
            onClose={() => {
              dialog.resolve(false);
              close();
            }}
            footer={
              <>
                <Button
                  onClick={() => {
                    dialog.resolve(false);
                    close();
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant={dialog.opts.danger ? 'danger' : 'primary'}
                  data-autofocus
                  onClick={() => {
                    dialog.resolve(true);
                    close();
                  }}
                >
                  {dialog.opts.confirmLabel ?? 'Confirm'}
                </Button>
              </>
            }
          >
            <div className="px-5 py-4 text-[13.5px] text-ink">{dialog.opts.message}</div>
          </Modal>
        )}
        {dialog?.type === 'prompt' && <PromptModal opts={dialog.opts} onDone={(v) => { dialog.resolve(v); close(); }} />}
      </DialogContext.Provider>
    </ToastContext.Provider>
  );
}

function PromptModal({ opts, onDone }: { opts: PromptOpts; onDone: (v: string | null) => void }) {
  const [value, setValue] = useState(opts.initial ?? '');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const err = opts.validate?.(value) ?? (value.trim() ? null : 'Enter a name');
    if (err) return setError(err);
    onDone(value.trim());
  };
  return (
    <Modal
      title={opts.title}
      onClose={() => onDone(null)}
      footer={
        <>
          <Button onClick={() => onDone(null)}>Cancel</Button>
          <Button variant="primary" onClick={submit}>
            {opts.confirmLabel ?? 'Save'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="px-5 py-4">
        <Field label={opts.label} htmlFor="prompt-input">
          <input
            id="prompt-input"
            className={`${inputClass} ${error ? 'border-danger' : ''}`}
            value={value}
            maxLength={180}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            onFocus={(e) => e.currentTarget.select()}
            aria-invalid={!!error}
          />
          {error && <p className="mt-1.5 text-[12px] text-danger">{error}</p>}
        </Field>
      </form>
    </Modal>
  );
}

export function useToast(): ToastApi {
  const v = useContext(ToastContext);
  if (!v) throw new Error('useToast outside FeedbackProvider');
  return v;
}

export function useDialogs(): DialogApi {
  const v = useContext(DialogContext);
  if (!v) throw new Error('useDialogs outside FeedbackProvider');
  return v;
}

/** Client-side name check that mirrors the server (the server remains the authority). */
export function validateNameClient(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Enter a name';
  if (n.length > 180) return 'Name is too long';
  // eslint-disable-next-line no-control-regex
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(n)) return 'Name cannot contain < > : " / \\ | ? *';
  if (n === '.' || n === '..' || n.endsWith('.')) return 'Name is not allowed';
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(n)) return 'That is a reserved Windows name';
  return null;
}
