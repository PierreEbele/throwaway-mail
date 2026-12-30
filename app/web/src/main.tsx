import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./index.css";
import { AuthProvider, LiveEvents, useAuth } from "./auth";
import { ToastProvider, Spinner } from "./components/ui";
import { Layout } from "./components/Layout";
import { LoginPage } from "./pages/auth/LoginPage";
import { SetupPage } from "./pages/auth/SetupPage";
import { InvitePage } from "./pages/auth/InvitePage";
import { MailboxPage } from "./pages/mailbox/MailboxPage";
import { AccountPage } from "./pages/settings/AccountPage";
import { DestinationsPage } from "./pages/settings/DestinationsPage";
import { KeysPage } from "./pages/settings/KeysPage";
import { DomainsPage } from "./pages/admin/DomainsPage";
import { UsersPage } from "./pages/admin/UsersPage";
import { AuditPage } from "./pages/admin/AuditPage";
import { HealthPage } from "./pages/admin/HealthPage";
import { SetupCheckPage } from "./pages/admin/SetupCheck";
import { ReviewPage } from "./pages/Review";
import { LaterPage } from "./pages/Later";
import { ParcelsPage } from "./pages/Parcels";
import { AgendaPage } from "./pages/Agenda";
import { DigestPage } from "./pages/Digest";
import { RulesPage } from "./pages/rules/RulesPage";
import { QuarantinePage } from "./pages/rules/QuarantinePage";
import { DeliveriesPage } from "./pages/rules/DeliveriesPage";
import { SharesPage } from "./pages/settings/SharesPage";
import { SharedPage } from "./pages/share/SharedPage";
import { ApiError } from "./api";
import { I18nProvider } from "./i18n";
import { siteFromShare } from "./siteFromShare";

const qc = new QueryClient({
  defaultOptions: {
    queries: { retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2, refetchOnWindowFocus: true, staleTime: 10_000 },
  },
});

function Protected({ children, admin, bare }: { children: ReactNode; admin?: boolean; bare?: boolean }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to={`/login?return_to=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (admin && user.role !== "admin") return <Navigate to="/" replace />;
  return <Layout bare={bare}>{children}</Layout>;
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  if (user) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Target of the system share sheet (manifest share_target) and of the "New address" shortcut. */
function NewFromShare() {
  const [sp] = useSearchParams();
  const site = siteFromShare({ title: sp.get("title"), text: sp.get("text"), url: sp.get("url") });
  return <Navigate to={`/?${new URLSearchParams({ new: "1", site_name: site.name, site_url: site.url })}`} replace />;
}

function App() {
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <PublicOnly>
            <LoginPage />
          </PublicOnly>
        }
      />
      <Route
        path="/setup"
        element={
          <PublicOnly>
            <SetupPage />
          </PublicOnly>
        }
      />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route
        path="/"
        element={
          <Protected bare>
            <MailboxPage />
          </Protected>
        }
      />
      <Route
        path="/new"
        element={
          <Protected bare>
            <NewFromShare />
          </Protected>
        }
      />
      <Route
        path="/addresses/:id"
        element={
          <Protected bare>
            <MailboxPage />
          </Protected>
        }
      />
      <Route
        path="/review"
        element={
          <Protected>
            <ReviewPage />
          </Protected>
        }
      />
      <Route
        path="/later"
        element={
          <Protected>
            <LaterPage />
          </Protected>
        }
      />
      <Route
        path="/parcels"
        element={
          <Protected>
            <ParcelsPage />
          </Protected>
        }
      />
      <Route
        path="/agenda"
        element={
          <Protected>
            <AgendaPage />
          </Protected>
        }
      />
      <Route
        path="/digest"
        element={
          <Protected>
            <DigestPage />
          </Protected>
        }
      />
      <Route
        path="/rules"
        element={
          <Protected>
            <RulesPage />
          </Protected>
        }
      />
      <Route
        path="/quarantine"
        element={
          <Protected>
            <QuarantinePage />
          </Protected>
        }
      />
      <Route
        path="/deliveries"
        element={
          <Protected>
            <DeliveriesPage />
          </Protected>
        }
      />
      <Route
        path="/destinations"
        element={
          <Protected>
            <DestinationsPage />
          </Protected>
        }
      />
      <Route
        path="/shares"
        element={
          <Protected>
            <SharesPage />
          </Protected>
        }
      />
      <Route
        path="/keys"
        element={
          <Protected>
            <KeysPage />
          </Protected>
        }
      />
      <Route
        path="/account"
        element={
          <Protected>
            <AccountPage />
          </Protected>
        }
      />
      <Route
        path="/admin/health"
        element={
          <Protected admin>
            <HealthPage />
          </Protected>
        }
      />
      <Route
        path="/admin/setup-check"
        element={
          <Protected admin>
            <SetupCheckPage />
          </Protected>
        }
      />
      <Route
        path="/admin/domains"
        element={
          <Protected admin>
            <DomainsPage />
          </Protected>
        }
      />
      <Route
        path="/admin/users"
        element={
          <Protected admin>
            <UsersPage />
          </Protected>
        }
      />
      <Route
        path="/admin/audit"
        element={
          <Protected admin>
            <AuditPage />
          </Protected>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

// A share's visitor page stands alone: no session check, no live events, no service worker.
const sharedView = location.pathname === "/s";

createRoot(document.getElementById("root")!).render(
  sharedView ? (
    <StrictMode>
      <I18nProvider>
        <ToastProvider>
          <SharedPage />
        </ToastProvider>
      </I18nProvider>
    </StrictMode>
  ) : (
    <StrictMode>
      <I18nProvider>
        <QueryClientProvider client={qc}>
          <ToastProvider>
            <AuthProvider>
              <BrowserRouter>
                <LiveEvents />
                <App />
              </BrowserRouter>
            </AuthProvider>
          </ToastProvider>
        </QueryClientProvider>
      </I18nProvider>
    </StrictMode>
  ),
);

// Installable app (PWA): the service worker caches the app shell only and shows Web Push notifications.
if ("serviceWorker" in navigator && import.meta.env.PROD && !sharedView) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
