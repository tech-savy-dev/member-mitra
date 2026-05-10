import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthLayout from '../components/AuthLayout';
import Button from '../components/Button';
import Field from '../components/Field';
import { signUpGymOwner } from '../lib/auth';

export default function SignupPage() {
  const navigate = useNavigate();
  const [gymName, setGymName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    const result = await signUpGymOwner({ email, password, gymName, fullName });
    if (!result.ok) {
      setError(result.error.message);
      setSubmitting(false);
      return;
    }
    setSubmitting(false);
    navigate('/dashboard', { replace: true });
  }

  return (
    <AuthLayout title="Create your gym account">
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
          id="gym-name"
          label="Gym name"
          autoComplete="organization"
          autoCapitalize="words"
          value={gymName}
          onChange={setGymName}
        />
        <Field
          id="full-name"
          label="Your full name"
          autoComplete="name"
          autoCapitalize="words"
          value={fullName}
          onChange={setFullName}
        />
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
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
        />
        <div className="mt-2">
          <Button type="submit" loading={submitting}>
            Create gym account
          </Button>
        </div>
      </form>
      <p className="mt-6 text-center text-sm text-slate-600">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-slate-900 hover:underline">
          Log in
        </Link>
      </p>
    </AuthLayout>
  );
}
