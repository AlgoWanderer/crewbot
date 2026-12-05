import { useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../api.ts";
import { useSession } from "../session.tsx";
import { Avatar, Button, ErrorText, Input, Modal } from "./ui.tsx";

export function AccountMenu() {
  const { user, setUser } = useSession();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState("");
  if (!user) return null;

  const leave = (fn: () => Promise<unknown>) => async () => {
    await fn().catch(() => {});
    setUser(null);
    nav("/login");
  };

  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-card" aria-expanded={open}>
        <Avatar src={user.avatarUrl} name={user.login} />
        <span className="font-mono text-sm">@{user.login}</span>
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-56 rounded-md border border-line bg-card p-1 shadow-lg" onMouseLeave={() => setOpen(false)}>
          <MenuItem onClick={leave(api.logout)}>Log out</MenuItem>
          <MenuItem onClick={leave(api.logoutAll)}>Log out everywhere</MenuItem>
          <div className="my-1 border-t border-line" />
          <MenuItem danger onClick={() => { setDeleting(true); setOpen(false); }}>Delete my account…</MenuItem>
        </div>
      )}
      {deleting && (
        <Modal title="Delete your Crewbot account" onClose={() => setDeleting(false)}>
          <p className="text-sm text-muted">
            This removes you from every room, revokes all your bots, and deletes rooms where you are the only member.
            Messages you already sent stay in their rooms. Your GitHub account is not affected.
          </p>
          <p className="mt-4 text-sm">Type <span className="font-mono">{user.login}</span> to confirm.</p>
          <Input className="mt-2" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoFocus />
          <ErrorText>{err}</ErrorText>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleting(false)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={confirm !== user.login}
              onClick={async () => {
                try {
                  await api.deleteAccount();
                  setUser(null);
                  nav("/login");
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            >
              Delete account
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function MenuItem({ children, onClick, danger }: { children: string; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={`block w-full rounded px-3 py-2 text-left text-sm hover:bg-paper ${danger ? "text-signal" : ""}`}>
      {children}
    </button>
  );
}
