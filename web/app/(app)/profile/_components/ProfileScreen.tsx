"use client";

/**
 * The Profile tab.
 *
 *   signed out      → sign in / create account
 *   signed in       → who you are, edit profile (WO-21), SCU verification,
 *                     account: privacy, terms, sign out, delete (WO-16)
 *
 * Before this, the tab only rendered the verification flow, which 401'd for a
 * signed-out visitor and gave a signed-in one no way to change anything.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Me } from "@upto/contracts";
import { Banner, Button, Panel, formStyles as s } from "../../create/_shared/form";
import { turnOffPushInThisBrowser } from "../../notifications/_lib/push";
import { currentUser, signOut } from "../_lib/authApi";
import { Avatar } from "./Avatar";
import { DeleteAccount } from "./DeleteAccount";
import { EditProfileForm } from "./EditProfileForm";
import { VerifyFlow } from "./VerifyFlow";
import p from "./profile.module.css";

type State =
  | { kind: "loading" }
  | { kind: "signed_out"; notice?: string }
  | { kind: "error"; message: string }
  | { kind: "signed_in"; user: Me };

export function ProfileScreen() {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [signingOut, setSigningOut] = useState(false);

  async function load() {
    const res = await currentUser();
    if (res.ok) setState({ kind: "signed_in", user: res.data });
    else if (res.error.code === "unauthorized") setState({ kind: "signed_out" });
    else setState({ kind: "error", message: res.error.message });
  }

  useEffect(() => {
    void load();
  }, []);

  async function doSignOut() {
    setSigningOut(true);
    // A shared or borrowed computer should stop getting this person's reminders.
    await turnOffPushInThisBrowser({ tellServer: true });
    await signOut();
    setSigningOut(false);
    setState({ kind: "signed_out" });
    router.refresh();
  }

  if (state.kind === "loading") {
    return (
      <div className={p.stack} aria-busy="true">
        <p className={s.lede}>Loading your profile…</p>
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className={p.stack}>
        <Panel title="Profile">
          <Banner tone="danger">{state.message}</Banner>
          <div className={s.actions}>
            <Button variant="secondary" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        </Panel>
      </div>
    );
  }

  if (state.kind === "signed_out") {
    return (
      <div className={p.stack}>
        <Panel title="Profile" lede="Sign in to RSVP, create Up-Tos and chat.">
          {state.notice ? <Banner tone="success">{state.notice}</Banner> : null}
          <div className={s.actions}>
            <Button onClick={() => router.push("/sign-in?next=/profile")}>Sign in</Button>
            <Button variant="secondary" onClick={() => router.push("/sign-up")}>
              Create account
            </Button>
          </div>
          <LegalLinks />
        </Panel>
      </div>
    );
  }

  const { user } = state;
  const setUser = (next: Me) => setState({ kind: "signed_in", user: next });

  return (
    <div className={p.stack}>
      <header className={p.identity}>
        <Avatar name={user.name} username={user.username} seed={user.avatarSeed} />
        <div className={p.identityText}>
          <h1 className={p.identityName}>{user.name}</h1>
          <p className={p.identityMeta}>
            @{user.username}
            {user.isVerifiedStudent ? ` · SCU${user.classOf ? ` ’${String(user.classOf).slice(-2)}` : ""}` : ""}
          </p>
        </div>
      </header>

      <EditProfileForm key={`${user.name}|${user.avatarSeed ?? ""}`} user={user} onSaved={setUser} />

      {user.isVerifiedStudent ? (
        <Panel title="SCU verification">
          <Banner tone="success" title="Santa Clara student confirmed">
            {user.campusEmail}
            {user.classOf ? ` · Class of ${user.classOf}` : null}
          </Banner>
        </Panel>
      ) : (
        <VerifyFlow onVerified={setUser} onSwitched={setUser} />
      )}

      <Panel title="Account">
        <LegalLinks />
        <div className={s.actions}>
          <Button variant="secondary" onClick={() => void doSignOut()} busy={signingOut} busyLabel="Signing out…">
            Sign out
          </Button>
        </div>
      </Panel>

      <DeleteAccount
        onDeleted={() => {
          setState({ kind: "signed_out", notice: "Your account has been deleted." });
          router.refresh();
        }}
      />
    </div>
  );
}

function LegalLinks() {
  return (
    <ul className={p.links}>
      <li>
        <Link href="/privacy">Privacy policy</Link>
      </li>
      <li>
        <Link href="/terms">Terms of use</Link>
      </li>
      <li>
        <Link href="/notifications">Notification settings</Link>
      </li>
    </ul>
  );
}
