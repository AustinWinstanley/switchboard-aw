import { Navigate, Route, Routes } from 'react-router-dom';
import { RequireAuth, RequireRole } from './auth/guards';
import { Layout } from './components/Layout';
import { NotFoundPage } from './pages/ErrorPages';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { AllBookingsPage } from './pages/bookings/AllBookingsPage';
import { MyBookingsPage } from './pages/bookings/MyBookingsPage';
import { NewBookingPage } from './pages/bookings/NewBookingPage';
import { InvoiceDetailPage } from './pages/invoices/InvoiceDetailPage';
import { InvoicesPage } from './pages/invoices/InvoicesPage';
import { MembersPage } from './pages/members/MembersPage';
import { UtilizationPage } from './pages/utilization/UtilizationPage';
import { ResourceCalendarPage } from './pages/resources/ResourceCalendarPage';
import { ResourcesPage } from './pages/resources/ResourcesPage';

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<Layout />}>
          <Route index element={<Navigate to="/resources" replace />} />
          <Route path="overview" element={<OverviewPage />} />
          <Route path="resources" element={<ResourcesPage />} />
          <Route path="resources/:id/calendar" element={<ResourceCalendarPage />} />
          <Route path="bookings" element={<MyBookingsPage />} />
          <Route path="bookings/new" element={<NewBookingPage />} />
          <Route element={<RequireRole role="admin" />}>
            <Route path="members" element={<MembersPage />} />
            <Route path="admin/bookings" element={<AllBookingsPage />} />
            <Route path="invoices" element={<InvoicesPage />} />
            <Route path="invoices/:id" element={<InvoiceDetailPage />} />
            <Route path="utilization" element={<UtilizationPage />} />
          </Route>
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
