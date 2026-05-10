import type { ReactNode } from 'react';
import Logo from './Logo';

type AuthLayoutProps = {
  title: string;
  children: ReactNode;
};

export default function AuthLayout({ title, children }: AuthLayoutProps) {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-indigo-50 px-4 py-10 flex items-start sm:items-center justify-center font-sans antialiased">
      <div className="w-full max-w-md">
        <div className="flex items-center justify-center gap-2.5">
          <Logo className="h-10 w-10" />
          <span className="text-2xl font-bold text-slate-900 tracking-tight">
            MemberMitra
          </span>
        </div>
        <h1 className="mt-4 text-xl sm:text-2xl font-semibold text-slate-900 text-center tracking-tight">
          {title}
        </h1>
        <div className="mt-8 rounded-3xl bg-white p-6 sm:p-8 shadow-xl shadow-indigo-100/60 ring-1 ring-slate-100">
          {children}
        </div>
      </div>
    </div>
  );
}
