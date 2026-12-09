import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/cn";

// form controls that look like boxes on a printed order form

const controlClass =
  "bg-card border-ink w-full rounded-[3px] border-2 px-3 py-2 text-sm placeholder:text-ink-faint focus:shadow-print-sm focus:outline-none disabled:bg-paper-deep disabled:text-ink-faint";

interface FieldProps {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string;
  readonly className?: string;
}

function FieldShell({
  id,
  label,
  hint,
  error,
  className,
  children,
}: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="font-mono text-[11px] font-bold tracking-widest uppercase">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-tomato text-xs font-semibold">{error}</p>
      ) : hint ? (
        <p className="text-ink-faint text-xs">{hint}</p>
      ) : null}
    </div>
  );
}

export function TextField({
  label,
  hint,
  error,
  className,
  ...props
}: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} className={className}>
      <input id={id} {...props} className={controlClass} aria-invalid={Boolean(error)} />
    </FieldShell>
  );
}

export function TextArea({
  label,
  hint,
  error,
  className,
  ...props
}: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} className={className}>
      <textarea id={id} rows={4} {...props} className={cn(controlClass, "ruled leading-9")} />
    </FieldShell>
  );
}

export function SelectField({
  label,
  hint,
  error,
  className,
  options,
  ...props
}: FieldProps &
  SelectHTMLAttributes<HTMLSelectElement> & {
    options: readonly { readonly value: string; readonly label: string }[];
  }) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} className={className}>
      <select id={id} {...props} className={cn(controlClass, "cursor-pointer")}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

export function CheckboxField({
  label,
  className,
  ...props
}: { label: ReactNode; className?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn("flex cursor-pointer items-center gap-2.5 text-sm", className)}
    >
      <input
        id={id}
        type="checkbox"
        {...props}
        className="border-ink accent-cobalt size-4 cursor-pointer rounded-none border-2"
      />
      {label}
    </label>
  );
}

// a bare input for toolbars (search, filters)
export function BareInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(controlClass, className)} />;
}

export function BareSelect({
  className,
  options,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & {
  options: readonly { readonly value: string; readonly label: string }[];
}) {
  return (
    <select {...props} className={cn(controlClass, "w-auto cursor-pointer", className)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
