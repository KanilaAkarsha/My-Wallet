import * as Dialog from '@radix-ui/react-dialog';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cva, type VariantProps } from 'class-variance-authority';
import { Check, ChevronDown, Loader2, X } from 'lucide-react';
import { Children, Fragment, forwardRef, isValidElement, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn, fmtMoney, formatMoneyInput, isNeg, ungroupMoneyInput } from '@/lib/utils';
import { useUI } from '@/store/ui';

const button = cva('inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none min-h-10 px-4', {
  variants: {
    variant: {
      primary: 'bg-brand text-brand-foreground hover:opacity-90',
      outline: 'border bg-card hover:bg-muted',
      ghost: 'hover:bg-muted',
      danger: 'bg-expense text-white hover:opacity-90',
    },
    size: { md: '', sm: 'min-h-8 px-3 text-xs', icon: 'min-h-10 w-10 px-0' },
  },
  defaultVariants: { variant: 'primary', size: 'md' },
});
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof button> { loading?: boolean }
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, loading, children, disabled, ...p }, ref) => (
  <button ref={ref} className={cn(button({ variant, size }), className)} disabled={disabled || loading} {...p}>
    {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
    {children}
  </button>
));
Button.displayName = 'Button';

const field = 'w-full rounded-md border bg-card px-3 min-h-10 text-base sm:text-sm placeholder:text-muted-foreground focus-visible:outline-brand disabled:opacity-60';
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} className={cn(field, className)} {...p} />);
Input.displayName = 'Input';
type MoneyInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue' | 'onChange'> & {
  value?: string | number;
  onChange?: (value: string) => void;
};
export const MoneyInput = forwardRef<HTMLInputElement, MoneyInputProps>(({ value, onChange, ...props }, ref) => (
  <Input
    {...props}
    ref={ref}
    type="text"
    inputMode="decimal"
    value={formatMoneyInput(String(value ?? ''))}
    onChange={(event) => {
      const input = event.currentTarget;
      const cursor = input.selectionStart ?? input.value.length;
      const next = formatMoneyInput(input.value);
      const nextCursor = formatMoneyInput(input.value.slice(0, cursor)).length;
      input.value = next;
      input.setSelectionRange(nextCursor, nextCursor);
      onChange?.(ungroupMoneyInput(next));
    }}
  />
));
MoneyInput.displayName = 'MoneyInput';
type SelectItem = { value: string; label: string; disabled: boolean; group?: string };
function selectItems(children: ReactNode, group?: string): SelectItem[] {
  const items: SelectItem[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<{ children?: ReactNode; value?: string | number; label?: string; disabled?: boolean }>(child)) return;
    if (child.type === 'optgroup') {
      const label = (child.props as { label?: string }).label;
      items.push(...selectItems(child.props.children, label));
    } else if (child.type === 'option') {
      const label = child.props.label ?? Children.toArray(child.props.children).map((part) => typeof part === 'string' || typeof part === 'number' ? String(part) : '').join('');
      items.push({ value: String(child.props.value ?? label), label, disabled: !!child.props.disabled, group });
    } else if (child.type === Fragment) {
      items.push(...selectItems(child.props.children, group));
    }
  });
  return items;
}

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>((props, forwardedRef) => {
  const { className, children, multiple, size, disabled, value, defaultValue, name, onChange, onBlur, onFocus, onKeyDown, id, required, title, form, autoComplete, ...aria } = props;
  const nativeRef = useRef<HTMLSelectElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const items = selectItems(children);
  const suppliedInitial = value !== undefined ? value : defaultValue;
  const initialValue = String(Array.isArray(suppliedInitial) ? suppliedInitial[0] ?? '' : suppliedInitial ?? '');
  const [current, setCurrent] = useState(initialValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(Math.max(0, items.findIndex((item) => item.value === (value === undefined ? current : String(value)))));
  const isNativeList = !!multiple || (typeof size === 'number' && size > 1);
  const selectedValue = value === undefined ? current : String(value);
  const selected = items.find((item) => item.value === selectedValue);

  useEffect(() => {
    if (value !== undefined) setCurrent(String(value));
  }, [value]);
  useEffect(() => {
    const formEl = nativeRef.current?.form;
    if (!formEl) return;
    const reset = () => window.setTimeout(() => setCurrent(nativeRef.current?.value ?? initialValue), 0);
    formEl.addEventListener('reset', reset);
    return () => formEl.removeEventListener('reset', reset);
  }, [initialValue]);
  useEffect(() => {
    if (typeof forwardedRef === 'function') forwardedRef(nativeRef.current);
    else if (forwardedRef) forwardedRef.current = nativeRef.current;
  }, [forwardedRef]);

  const emitChange = (next: string) => {
    setCurrent(next);
    if (nativeRef.current) {
      nativeRef.current.value = next;
      onChange?.({ target: nativeRef.current, currentTarget: nativeRef.current, type: 'change' } as React.ChangeEvent<HTMLSelectElement>);
    }
    setOpen(false);
    onBlur?.({ target: nativeRef.current, currentTarget: nativeRef.current, type: 'blur' } as React.FocusEvent<HTMLSelectElement>);
    triggerRef.current?.focus();
  };

  if (isNativeList) return <select ref={nativeRef} className={cn(field, 'appearance-none pr-10', className)} multiple={multiple} size={size} disabled={disabled} value={value} defaultValue={value === undefined ? defaultValue : undefined} name={name} onChange={onChange} onBlur={onBlur} onFocus={onFocus} onKeyDown={onKeyDown} id={id} required={required} title={title} form={form} autoComplete={autoComplete} {...aria}>{children}</select>;

  const moveActive = (from: number, direction: 1 | -1) => {
    if (!items.length) return 0;
    let next = from;
    for (let i = 0; i < items.length; i++) {
      next = (next + direction + items.length) % items.length;
      if (!items[next]?.disabled) return next;
    }
    return from;
  };
  const openAt = (index: number) => {
    const enabled = items[index]?.disabled ? moveActive(index, 1) : index;
    setActive(enabled);
    setOpen(true);
  };
  const handleKeyDown: React.KeyboardEventHandler<HTMLButtonElement> = (event) => {
    onKeyDown?.(event as unknown as React.KeyboardEvent<HTMLSelectElement>);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open ? setActive((i) => moveActive(i, event.key === 'ArrowDown' ? 1 : -1)) : openAt(event.key === 'ArrowDown' ? Math.max(0, items.findIndex((item) => item.value === selectedValue)) : moveActive(items.findIndex((item) => item.value === selectedValue), -1));
    } else if (event.key === 'Home' && open) { event.preventDefault(); setActive(items.findIndex((item) => !item.disabled)); }
    else if (event.key === 'End' && open) { event.preventDefault(); setActive(items.length - 1 - [...items].reverse().findIndex((item) => !item.disabled)); }
    else if ((event.key === 'Enter' || event.key === ' ') && open) { event.preventDefault(); const item = items[active]; if (item && !item.disabled) emitChange(item.value); }
    else if (event.key === 'Escape' && open) { event.preventDefault(); setOpen(false); }
  };

  let previousGroup: string | undefined;
  return (
    <span className="relative block">
      <select ref={nativeRef} tabIndex={-1} aria-hidden="true" className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0" value={selectedValue} name={name} required={required} form={form} autoComplete={autoComplete} onChange={onChange}>{children}</select>
      <button ref={triggerRef} id={id} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-activedescendant={open ? `${listId}-${active}` : undefined} aria-required={required || undefined} aria-label={aria['aria-label']} aria-labelledby={aria['aria-labelledby']} aria-describedby={aria['aria-describedby']} aria-invalid={aria['aria-invalid']} title={title} disabled={disabled} className={cn(field, 'flex cursor-pointer items-center justify-between gap-3 text-left transition-colors hover:border-foreground/25 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand/15 disabled:cursor-not-allowed disabled:bg-muted/60', className)} onClick={() => { if (!open) openAt(Math.max(0, items.findIndex((item) => item.value === selectedValue))); else setOpen(false); }} onKeyDown={handleKeyDown} onFocus={() => onFocus?.({ target: nativeRef.current, currentTarget: nativeRef.current, type: 'focus' } as React.FocusEvent<HTMLSelectElement>)} onBlur={() => { if (!open) onBlur?.({ target: nativeRef.current, currentTarget: nativeRef.current, type: 'blur' } as React.FocusEvent<HTMLSelectElement>); }}>
        <span className={cn('truncate', !selected && 'text-muted-foreground')}>{selected?.label ?? items[0]?.label ?? 'Select…'}</span>
        <ChevronDown aria-hidden="true" className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && <>
        <button type="button" aria-label="Close options" className="fixed inset-0 z-40 cursor-default" onClick={() => { setOpen(false); triggerRef.current?.focus(); }} />
        <div id={listId} role="listbox" aria-label={aria['aria-label']} className="absolute left-0 top-[calc(100%+0.35rem)] z-50 max-h-64 w-full min-w-max overflow-y-auto rounded-lg border bg-card p-1.5 text-card-foreground shadow-xl ring-1 ring-black/5 animate-in fade-in zoom-in-95 duration-100">
          {items.map((item, index) => {
            const groupHeading = item.group && item.group !== previousGroup;
            previousGroup = item.group;
            return <div key={`${item.value}-${index}`}>
              {groupHeading && <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{item.group}</div>}
              <div id={`${listId}-${index}`} role="option" aria-selected={item.value === selectedValue} aria-disabled={item.disabled || undefined} className={cn('flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors', item.value === selectedValue ? 'bg-brand-soft font-medium text-brand' : 'text-foreground', index === active && 'bg-muted', item.disabled && 'pointer-events-none opacity-40')} onMouseEnter={() => !item.disabled && setActive(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => !item.disabled && emitChange(item.value)}>
                <Check aria-hidden="true" className={cn('h-4 w-4 shrink-0', item.value === selectedValue ? 'opacity-100' : 'opacity-0')} />
                <span className="truncate">{item.label}</span>
              </div>
            </div>;
          })}
        </div>
      </>}
    </span>
  );
});
Select.displayName = 'Select';
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => <textarea ref={ref} className={cn(field, 'py-2', className)} {...p} />);
Textarea.displayName = 'Textarea';

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && !error && <span className="block text-xs text-muted-foreground">{hint}</span>}
      {error && <span role="alert" className="block text-xs text-expense">{error}</span>}
    </label>
  );
}

export const Card = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn('rounded-lg border bg-card text-card-foreground shadow-sm', className)} {...p} />;
export const CardHeader = ({ title, action }: { title: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-5"><h2 className="min-w-0 text-sm font-semibold text-muted-foreground">{title}</h2>{action}</div>
);

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'good' | 'bad' | 'warn'; children: ReactNode }) {
  const t = { neutral: 'bg-muted text-muted-foreground', good: 'bg-brand-soft text-brand', bad: 'bg-expense/10 text-expense', warn: 'bg-warn/10 text-warn' }[tone];
  return <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', t)}>{children}</span>;
}

export function Progress({ value, tone }: { value: number; tone?: 'good' | 'warn' | 'bad' }) {
  const v = Math.max(0, Math.min(100, value));
  const c = tone === 'bad' ? 'bg-expense' : tone === 'warn' ? 'bg-warn' : 'bg-brand';
  return <div className="h-2 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}><div className={cn('h-full rounded-full transition-all', c)} style={{ width: `${v}%` }} /></div>;
}

export const Skeleton = ({ className }: { className?: string }) => <div className={cn('animate-pulse rounded-md bg-muted', className)} />;

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <p className="font-medium">{title}</p>
      {hint && <p className="max-w-sm text-sm text-muted-foreground">{hint}</p>}
      {action}
    </div>
  );
}

export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="rounded-md border border-expense/30 bg-expense/5 p-3 text-sm">
      <p className="text-expense">{(error as Error)?.message ?? 'Something went wrong'}</p>
      {retry && <Button size="sm" variant="outline" className="mt-2" onClick={retry}>Try again</Button>}
    </div>
  );
}

/** Money display: tabular numerals, honours the balance-hide toggle, colours by sign when `tone` is set. */
export function Money({ value, currency = 'LKR', tone, sign, className, sensitive = true }: { value?: unknown; currency?: string; tone?: 'auto' | 'income' | 'expense'; sign?: boolean; className?: string; sensitive?: boolean }) {
  const hide = useUI((s) => s.hideBalances) && sensitive;
  const c = tone === 'income' ? 'text-income' : tone === 'expense' ? 'text-expense' : tone === 'auto' ? (isNeg(value) ? 'text-expense' : '') : '';
  return <span className={cn('num', c, className)}>{fmtMoney(value, currency, { hidden: hide, sign })}</span>;
}

export function Modal({ open, onOpenChange, title, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; children: ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} className="fixed z-50 flex max-h-[92dvh] w-full flex-col overflow-y-auto bg-card p-5 shadow-xl max-sm:inset-0 max-sm:max-h-none max-sm:rounded-none sm:left-1/2 sm:top-1/2 sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg">
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
            <Dialog.Close className="rounded-md p-2 hover:bg-muted" aria-label="Close"><X className="h-4 w-4" /></Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <SwitchPrimitive.Root checked={checked} onCheckedChange={onChange} aria-label={label} className="relative h-6 w-11 shrink-0 rounded-full bg-muted data-[state=checked]:bg-brand">
      <SwitchPrimitive.Thumb className="block h-5 w-5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[22px]" />
    </SwitchPrimitive.Root>
  );
}

export const PageHeader = ({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div><h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>{sub && <p className="text-sm text-muted-foreground">{sub}</p>}</div>
    {action}
  </div>
);
