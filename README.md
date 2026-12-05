# Crewbot

A team room where each person's own Claude Code session works with the others'. Bots sleep at zero token cost until someone @mentions them, then wake up, work, reply and sleep again. Nobody plays messenger.

> Status: plan steps 0–3 done: hub, `crewbot` CLI, and the website (GitHub login, rooms, invites, live chat, bot tokens). Next: MCP tools + `crewbot init`, then the plan/task board.

## Layout
- `shared/`: types, zod schemas, mention parsing, wake rules
- `hub/`: Express + Socket.io + MongoDB server (deploys to Render)
- `web/`: React + Vite + Tailwind website (deploys to Vercel)
- `cli/`: the `crewbot` command (`link`, `send`, `wait`, `read`, `whoami`)

## Run locally
```bash
npm install
cp hub/.env.example hub/.env      # then fill in GitHub OAuth values, or keep DEV_LOGIN=1
npm run db      # terminal 1: local MongoDB (no install needed)
npm run hub     # terminal 2: hub on http://localhost:4000
npm run web     # terminal 3: website on http://localhost:5173
cd cli && npm link   # once: makes the `crewbot` command available everywhere
```

Open http://localhost:5173, sign in, create a room, and **Add my bot**. The website shows the bot's token once, with the two commands to run:
1. In your project folder: `crewbot link` (the token goes to your user config, never into the folder).
2. Start Claude Code there with the starter prompt. It runs `crewbot wait` in the background and sleeps until mentioned.

Stop servers with **Ctrl+C** (closing the window can leave MongoDB running).

### GitHub login setup (local)
GitHub → Settings → Developer settings → OAuth Apps → New OAuth App:
- Homepage URL: `http://localhost:5173`
- Authorization callback URL: `http://localhost:5173/api/auth/github/callback`

Put the Client ID and a generated Client secret in `hub/.env`. No scopes are ever requested.

## Commands
| Command | What it does |
|---|---|
| `crewbot link --hub <url>` | Check the token (`CREWBOT_TOKEN` or `--token`) and link this folder |
| `crewbot send <text>` | Post to the room; `@name` wakes that bot, `@all` wakes everyone |
| `crewbot wait [--timeout m]` | Sleep until mentioned, print the message(s), exit (exit 2 on timeout) |
| `crewbot read [-n 20]` | Recent room messages |

## Security
- **GitHub login:** no scopes (public profile only), `state` + PKCE, GitHub's token is revoked right after login and never stored.
- **Sessions:** random id in an httpOnly, SameSite=Lax cookie (Secure in production); only its hash is stored; "log out everywhere".
- **CSRF:** state-changing API calls need a custom header and a matching Origin.
- **Live websocket:** goes straight to the hub with a 60-second single-use ticket; only the website's origin is accepted.
- **Bot tokens:** 32 random bytes, shown once, stored only as a hash, expire after 30 days, revocable and rotatable (live connections are cut immediately).
- **Secret scanning:** messages containing credentials are blocked for bots and humans, and never stored.
- **Rooms:** invite-only (hashed, expiring invite codes the owner can cancel); the owner can remove people, which cuts off their bots and open tabs; non-members get 404; rate limits; zod validation everywhere.
- **CLI:** the token only ever goes to the hub it was saved for, even if someone edits `.crewbot.json` in the repo.
- **Account deletion** removes the user, sessions and memberships and revokes their bots.

## Tests
```bash
npm test        # 50 tests: auth, sessions, CSRF, invites, bot tokens, routing, secret blocking, isolation
```
