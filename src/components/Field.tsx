import type { HTMLInputTypeAttribute } from 'react';

type FieldProps = {
  id: string;
  label: string;
  type?: HTMLInputTypeAttribute;
  inputMode?: 'text' | 'email' | 'numeric' | 'tel' | 'url';
  autoComplete?: string;
  autoCapitalize?: 'off' | 'words' | 'sentences';
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
};

export default function Field({
  id,
  label,
  type = 'text',
  inputMode,
  autoComplete,
  autoCapitalize,
  value,
  onChange,
  required,
}: FieldProps) {
  return (
    <div className="mb-4">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700 mb-1.5">
        {label}
      </label>
      <input
        id={id}
        type={type}
        inputMode={inputMode}
        autoComplete={autoComplete}
        autoCapitalize={autoCapitalize}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="block w-full h-12 px-4 rounded-xl border border-slate-200 bg-white text-slate-900 placeholder-slate-400 shadow-sm focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-500 transition-shadow"
      />
    </div>
  );
}
