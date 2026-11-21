import { Link } from 'react-router-dom';
import { buttonClasses } from '../components/Button';

function ErrorPage({ code, title, message }: { code: string; title: string; message: string }) {
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <p className="text-sm font-semibold text-brand-600">{code}</p>
      <h1 className="mt-2 text-2xl font-semibold text-slate-900">{title}</h1>
      <p className="mt-2 text-sm text-slate-600">{message}</p>
      <Link to="/resources" className={buttonClasses('primary', 'md', 'mt-6')}>
        Back to resources
      </Link>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <ErrorPage
      code="404"
      title="Page not found"
      message="The page you are looking for does not exist or has been moved."
    />
  );
}

export function NotAuthorizedPage() {
  return (
    <ErrorPage
      code="403"
      title="Not authorized"
      message="This page is only available to workspace admins. Ask an admin if you need access."
    />
  );
}
