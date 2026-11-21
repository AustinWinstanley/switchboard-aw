import { useState, type SubmitEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { loginSchema } from '@switchboard/shared';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { TextField } from '../components/FormField';
import { PageLoader } from '../components/Spinner';
import { useForm } from '../lib/forms';

export function LoginPage() {
  const { status, login } = useAuth();
  const navigate = useNavigate();
  const form = useForm({ email: '', password: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (status === 'authenticated') {
    return <Navigate to="/resources" replace />;
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const credentials = form.validate(loginSchema, form.values);
    if (!credentials) return;

    setSubmitting(true);
    try {
      await login(credentials);
      navigate('/resources', { replace: true });
    } catch (error) {
      setFormError(errorMessage(error, 'Sign in failed. Please try again.'));
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-brand-600 text-lg font-bold text-white">
            S
          </span>
          <h1 className="mt-4 text-2xl font-semibold text-slate-900">Sign in to Switchboard</h1>
          <p className="mt-1 text-sm text-slate-500">
            Book rooms, desks and equipment in your space.
          </p>
        </div>

        {/* A stored token is still being checked against the API. */}
        {status === 'loading' ? (
          <PageLoader label="Checking your session" />
        ) : (
          <form
            onSubmit={handleSubmit}
            noValidate
            className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
          >
            {formError && <Alert>{formError}</Alert>}
            <TextField
              label="Email"
              type="email"
              autoComplete="username"
              autoFocus
              {...form.field('email')}
            />
            <TextField
              label="Password"
              type="password"
              autoComplete="current-password"
              {...form.field('password')}
            />
            <Button type="submit" className="w-full" loading={submitting}>
              Sign in
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
