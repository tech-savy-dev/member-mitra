import type { ReactNode } from 'react';

type AuthLayoutProps = {
  title: string;
  children: ReactNode;
};

export default function AuthLayout({ title, children }: AuthLayoutProps) {
  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 flex items-start sm:items-center justify-center">
      <div className="w-full max-w-md">
        <h1 className="text-3xl font-bold text-slate-900 text-center">MemberMitra</h1>
        <p className="mt-2 text-base text-slate-600 text-center">{title}</p>
        <div className="mt-8 bg-white rounded-2xl shadow-sm border border-slate-200 p-6 sm:p-8">
          {children}
        </div>
      </div>
    </div>
  );
}
