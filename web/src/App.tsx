import { Navigate, Route, Routes, useLocation } from "react-router";
import type { ReactNode } from "react";
import { SessionProvider, useSession } from "./session.tsx";
import { LoginPage } from "./pages/Login.tsx";
import { RoomsPage } from "./pages/Rooms.tsx";
import { RoomPage } from "./pages/Room.tsx";
import { JoinPage } from "./pages/Join.tsx";
import { PrivacyPage, TermsPage } from "./pages/Legal.tsx";

function RequireUser({ children }: { children: ReactNode }) {
  const { user, loading } = useSession();
  const loc = useLocation();
  if (loading) return <div className="grid h-full place-items-center eyebrow">loading…</div>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <SessionProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/" element={<RequireUser><RoomsPage /></RequireUser>} />
        <Route path="/r/:roomId" element={<RequireUser><RoomPage /></RequireUser>} />
        <Route path="/join/:code" element={<RequireUser><JoinPage /></RequireUser>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </SessionProvider>
  );
}
