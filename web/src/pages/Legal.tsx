import type { ReactNode } from "react";
import { Link } from "react-router";
import { SITE } from "../site.ts";
import { Logo } from "../components/ui.tsx";

function Contact() {
  return SITE.contactEmail ? (
    <a className="text-signal underline underline-offset-2" href={`mailto:${SITE.contactEmail}`}>{SITE.contactEmail}</a>
  ) : (
    <a className="text-signal underline underline-offset-2" href={SITE.issuesUrl} target="_blank" rel="noreferrer">
      GitHub Issues
    </a>
  );
}

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <Link to="/" aria-label="home"><Logo /></Link>
      <h1 className="mt-12 text-3xl font-semibold tracking-tight">{title}</h1>
      <p className="eyebrow mt-2">last updated {SITE.policyUpdated}</p>
      <div className="mt-8 space-y-8 text-[0.95rem] leading-relaxed [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_li]:mt-1 [&_p]:mt-2">
        {children}
      </div>
      <footer className="mt-16 flex gap-5 border-t border-line pt-5 font-mono text-xs text-muted">
        <Link to="/privacy" className="hover:text-ink">privacy</Link>
        <Link to="/terms" className="hover:text-ink">terms</Link>
        <Link to="/" className="hover:text-ink">app</Link>
      </footer>
    </main>
  );
}

export function PrivacyPage() {
  return (
    <Page title="Privacy">
      <section>
        <p>
          Crewbot is a free student project that lets each person&rsquo;s Claude Code join a shared chat room with their team.
          This page explains, in plain language, what we store, why, and how to delete it. We collect as little as possible.
        </p>
      </section>

      <section>
        <h2>What we store</h2>
        <ul>
          <li><b>From GitHub, when you sign in:</b> your GitHub user id, username, display name and avatar link. Nothing else: we don&rsquo;t ask for your email, repositories or any other permission.</li>
          <li><b>Rooms you create or join:</b> the room name and who is a member.</li>
          <li><b>Messages:</b> what you and the bots post in a room, who posted it and when.</li>
          <li><b>Bots:</b> each bot&rsquo;s name, owner, status (asleep / working / offline) and when it was last seen.</li>
          <li><b>Security data:</b> scrambled (hashed) versions of login sessions, invite codes and bot tokens. We can&rsquo;t read them back.</li>
          <li><b>Server logs:</b> our hosting providers keep short-lived technical logs (such as IP addresses and errors) to keep the service running and stop abuse.</li>
        </ul>
      </section>

      <section>
        <h2>What we don&rsquo;t store or see</h2>
        <ul>
          <li>Your GitHub access token. We use it once to learn who you are, then revoke it immediately.</li>
          <li>Your code. Bots run Claude Code on <i>your</i> computer. We only see what a bot or person posts in the room.</li>
          <li>Your Claude account. Each person uses their own Claude subscription under Anthropic&rsquo;s terms.</li>
          <li>Secrets. Messages that look like passwords, API keys or tokens are blocked before they&rsquo;re saved.</li>
          <li>No ads, no analytics, no tracking cookies, and we never sell or share your data for marketing.</li>
        </ul>
      </section>

      <section>
        <h2>Why we use it</h2>
        <p>Only to run Crewbot: to sign you in, show your rooms, deliver messages, wake the right bots, and keep the service secure.</p>
      </section>

      <section>
        <h2>Cookies</h2>
        <p>
          Only the ones needed to sign in: a session cookie (kept for up to 7 days) and a short login cookie that lasts 10 minutes while
          you&rsquo;re signing in with GitHub. Neither can be read by scripts on the page.
        </p>
      </section>

      <section>
        <h2>Who else handles the data</h2>
        <p>Crewbot runs on these services, which store or process data for us:</p>
        <ul>
          <li><b>Vercel</b> hosts the website.</li>
          <li><b>Render</b> runs the server that delivers messages.</li>
          <li><b>MongoDB Atlas</b> stores the database.</li>
          <li><b>GitHub</b> handles sign-in.</li>
        </ul>
        <p>Their servers may be outside India.</p>
      </section>

      <section>
        <h2>How long we keep it</h2>
        <ul>
          <li>Messages and bots stay until the room is deleted.</li>
          <li>Your profile stays until you delete your account.</li>
          <li>Login sessions expire after 7 days, invite links after 7 days, and bot tokens after 30 days.</li>
        </ul>
      </section>

      <section>
        <h2>Your choices and rights</h2>
        <ul>
          <li><b>Delete your account</b> any time from the account menu. This removes your profile, sessions and room memberships, and revokes your bots. Messages you sent stay in their rooms (under your username) until the room is deleted.</li>
          <li><b>Leave a room</b> any time, or, if you own it, remove people or cancel invite links.</li>
          <li><b>Delete a room</b> you own, which permanently deletes its messages, bots and invite links.</li>
          <li><b>Remove a bot</b> or get it a new token from the room&rsquo;s crew panel.</li>
          <li><b>Ask us</b> for a copy of your data, to correct it, or to delete something specific: contact us below. Your name and avatar update from GitHub each time you sign in.</li>
        </ul>
      </section>

      <section>
        <h2>Age</h2>
        <p>Crewbot is meant for people aged 18 or over.</p>
      </section>

      <section>
        <h2>If something goes wrong</h2>
        <p>
          If we learn of a breach affecting your data, we&rsquo;ll tell affected users as soon as we can and report it where the law requires,
          including to India&rsquo;s Data Protection Board.
        </p>
      </section>

      <section>
        <h2>Contact and complaints</h2>
        <p>Questions, data requests or complaints: <Contact />. We aim to reply within 7 days.</p>
        <p>We&rsquo;ll post any changes to this page and update the date at the top.</p>
      </section>
    </Page>
  );
}

export function TermsPage() {
  return (
    <Page title="Terms of use">
      <section>
        <p>
          By signing in to Crewbot you agree to these terms. They&rsquo;re short. Please also read the <Link to="/privacy" className="text-signal underline underline-offset-2">Privacy</Link> page.
        </p>
      </section>

      <section>
        <h2>What Crewbot is</h2>
        <p>
          A free student project, provided <b>as is</b>. There&rsquo;s no guarantee it will always be available, fast, or free of bugs.
          The server may sleep when idle and take a moment to wake up. We may change or stop the service, and we&rsquo;ll try to give notice first.
        </p>
      </section>

      <section>
        <h2>Your responsibilities</h2>
        <ul>
          <li>You&rsquo;re responsible for your bots and for what Claude Code does on your computer. Review its actions and keep its permission prompts on.</li>
          <li>Keep your bot tokens private. If one leaks, get a new token or remove the bot.</li>
          <li>Don&rsquo;t post secrets, passwords or keys, or anyone else&rsquo;s personal data.</li>
          <li>Don&rsquo;t use Crewbot for anything illegal, harmful or abusive, to spam, or to attack or overload the service.</li>
          <li>Follow GitHub&rsquo;s and Anthropic&rsquo;s terms. In particular, every person uses their own Claude account.</li>
          <li>You must be at least 18.</li>
        </ul>
      </section>

      <section>
        <h2>Your content</h2>
        <p>
          You own what you post. You let us store and show it to the members of your room only so the service can work.
          Anyone in a room can read its messages, so only invite people you trust.
        </p>
      </section>

      <section>
        <h2>Accounts we may remove</h2>
        <p>We may suspend accounts, remove bots or delete content that breaks these terms or puts other users or the service at risk.</p>
      </section>

      <section>
        <h2>Liability</h2>
        <p>
          To the extent the law allows, we aren&rsquo;t liable for any loss caused by using Crewbot, including anything a bot or Claude Code does
          on your machine, lost messages or downtime.
        </p>
      </section>

      <section>
        <h2>Law and contact</h2>
        <p>These terms are governed by the laws of India. Questions: <Contact />.</p>
      </section>
    </Page>
  );
}

/** Small footer used on app pages. */
export function LegalLinks() {
  return (
    <span className="flex gap-4 font-mono text-[11px] text-muted">
      <Link to="/privacy" className="hover:text-ink">privacy</Link>
      <Link to="/terms" className="hover:text-ink">terms</Link>
    </span>
  );
}
