import { useSession } from '../../auth/AuthContext';
import { PageHeader } from '../../components/PageHeader';
import { ApiKeysSection } from './ApiKeysSection';
import { CreditsSection } from './CreditsSection';
import { EmailActivitySection } from './EmailActivitySection';
import { PasswordSection } from './PasswordSection';
import { ProfileSection } from './ProfileSection';
import { WorkspaceSection } from './WorkspaceSection';

export function SettingsPage() {
  const { user, isAdmin } = useSession();

  return (
    <>
      <PageHeader title="Settings" description={`Signed in as ${user.email}`} />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <ProfileSection />
        <PasswordSection />
        <div className="lg:col-span-2">
          <CreditsSection />
        </div>
        {isAdmin && (
          <>
            <WorkspaceSection />
            <ApiKeysSection />
            <div className="lg:col-span-2">
              <EmailActivitySection />
            </div>
          </>
        )}
      </div>
    </>
  );
}
