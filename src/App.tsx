import { AuthProvider, useAuth } from './contexts/AuthContext';
import { UploadProvider } from './contexts/UploadContext';
import { AuthPage } from './pages/AuthPage';
import { SharedPublicPage } from './pages/SharedPublicPage';
import { AppShell } from './layouts/AppShell';

function AppRouter() {
  const { user, isLoading } = useAuth();

  // Check if opened via public share link (?share=TOKEN)
  const shareToken = new URLSearchParams(window.location.search).get('share');
  if (shareToken) {
    return <SharedPublicPage shareToken={shareToken} />;
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-sm text-slate-500">
        Loading MY CLOUD DRIVE...
      </div>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  return (
    <UploadProvider>
      <AppShell />
    </UploadProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRouter />
    </AuthProvider>
  );
}
