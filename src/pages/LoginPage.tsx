import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthLayout from '../components/AuthLayout';
import Button from '../components/Button';
import Field from '../components/Field';
import { signIn } from '../lib/auth';

export default function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    const result = await signIn({ email, password });
    if (!result.ok) {
      setError(result.error.message);
      setSubmitting(false);
      return;
    }
    setSubmitting(false);
    navigate('/dashboard', { replace: true });
  }

  return (
    <AuthLayout title="Log in to your gym">
      <form onSubmit={handleSubmit} noValidate>
        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700"
          >
            {error}
          </div>
        )}
        <Field
          id="email"
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="off"
          value={email}
          onChange={setEmail}
        />
        <Field
          id="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
        />
        <div className="mt-2">
          <Button type="submit" loading={submitting}>
            Log in
          </Button>
        </div>
      </form>
      <p className="mt-6 text-center text-sm text-slate-600">
        New to MemberMitra?{' '}
        <Link to="/signup" className="font-medium text-slate-900 hover:underline">
          Create a gym account
        </Link>
      </p>
    </AuthLayout>
  );
}
