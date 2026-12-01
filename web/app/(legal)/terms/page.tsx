import type { Metadata } from "next";
import Link from "next/link";
import { ContactLine } from "../contact";
import l from "../legal.module.css";

export const metadata: Metadata = { title: "Terms of use · UpTo" };

/** WO-16. Plain language. Update LAST_UPDATED whenever the substance changes. */
const LAST_UPDATED = "November 30, 2026";

export default function TermsPage() {
  return (
    <main className={l.screen}>
      <article className={l.doc}>
        <Link className={l.back} href="/home">
          ← Back to UpTo
        </Link>
        <header>
          <h1 className={l.title}>Terms of use</h1>
          <p className={l.updated}>Last updated {LAST_UPDATED}</p>
        </header>

        <p className={l.summary}>
          <strong>The short version.</strong> Be a decent neighbour. Post real things, don&apos;t harass anyone, and
          remember UpTo is a free student project, not an official SCU service.
        </p>

        <section>
          <h2>Using UpTo</h2>
          <p>
            By creating an account you agree to these terms and to our <Link href="/privacy">privacy policy</Link>. UpTo
            is for Santa Clara University students. Some features, like RSVPing and posting, need a verified @scu.edu
            address. Use your own account, keep your password to yourself, and don&apos;t verify with an address that
            isn&apos;t yours.
          </p>
        </section>

        <section>
          <h2>What you post</h2>
          <p>
            You&apos;re responsible for the Up-Tos, drops, polls and messages you post. You keep ownership of them. By
            posting, you let UpTo store and show them to the people the feature is meant for (for example, a
            published Up-To to anyone with its link). That permission ends when you delete the content or your
            account.
          </p>
          <h3>Don&apos;t post</h3>
          <ul>
            <li>threats, or anything that encourages violence;</li>
            <li>harassment, bullying, or content targeting a specific person;</li>
            <li>hate based on who someone is;</li>
            <li>sexual content;</li>
            <li>spam, scams, or misleading events (a fake &ldquo;free food&rdquo; drop counts);</li>
            <li>someone else&apos;s private information, or anything pretending to be another person or group;</li>
            <li>anything illegal, or that breaks SCU&apos;s student conduct rules.</li>
          </ul>
        </section>

        <section>
          <h2>Reports and moderation</h2>
          <p>
            If you see something that breaks these rules, use the <strong>Report</strong> button on it. A member of the
            UpTo team reviews reports. We may remove content, and suspend or delete accounts that break these terms,
            with or without notice. Events imported from the university calendar are reviewed before they appear.
          </p>
        </section>

        <section>
          <h2>Events and meetups</h2>
          <p>
            UpTo lists events; it doesn&apos;t run them. Event details come from organisers, other students and the
            university&apos;s public calendar, and can be wrong or change. Check with the organiser when it matters.
            Meeting people from the app is your choice: use the same judgement you would anywhere else.
          </p>
        </section>

        <section>
          <h2>No guarantees</h2>
          <p>
            UpTo is a free student project, provided as-is. It may have bugs, go down, or change, and we can&apos;t
            promise it will always be available or that every listing is accurate. To the extent the law allows, the
            UpTo team isn&apos;t liable for losses that come from using it.
          </p>
          <p>
            UpTo is <strong>not run by, affiliated with or endorsed by Santa Clara University</strong>.
          </p>
        </section>

        <section>
          <h2>Leaving</h2>
          <p>
            You can stop using UpTo at any time, and delete your account and its data from your{" "}
            <Link href="/profile">Profile</Link>.
          </p>
        </section>

        <section>
          <h2>Changes and questions</h2>
          <p>
            If we change these terms, we&apos;ll update this page and the date at the top. For questions, <ContactLine />.
          </p>
        </section>

        <nav className={l.footer} aria-label="Legal">
          <Link href="/privacy">Privacy policy</Link>
          <Link href="/home">Back to UpTo</Link>
        </nav>
      </article>
    </main>
  );
}
