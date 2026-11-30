import type { Metadata } from "next";
import Link from "next/link";
import { ContactLine } from "../contact";
import l from "../legal.module.css";

export const metadata: Metadata = { title: "Privacy policy · UpTo" };

/**
 * WO-16. Plain language, and accurate to what the code actually stores: if the
 * schema or a feature changes what is collected, change this page in the same
 * pull request. Update LAST_UPDATED whenever the substance changes.
 */
const LAST_UPDATED = "November 30, 2026";

export default function PrivacyPage() {
  return (
    <main className={l.screen}>
      <article className={l.doc}>
        <Link className={l.back} href="/home">
          ← Back to UpTo
        </Link>
        <header>
          <h1 className={l.title}>Privacy policy</h1>
          <p className={l.updated}>Last updated {LAST_UPDATED}</p>
        </header>

        <p className={l.summary}>
          <strong>The short version.</strong> UpTo is a student-built campus events app for Santa Clara University. We
          keep what the app needs to work: your account, what you post, what you RSVP to and your chats. We don&apos;t
          sell it, we don&apos;t show ads, and you can delete all of it yourself, at any time, from your Profile.
        </p>

        <section>
          <h2>Who we are</h2>
          <p>
            UpTo is built and run by a small team of SCU students. It started as a CSEN 174 course project. It is{" "}
            <strong>not run by, affiliated with or endorsed by Santa Clara University</strong>.
          </p>
        </section>

        <section>
          <h2>What we collect</h2>
          <h3>When you create an account</h3>
          <ul>
            <li>Your name, a username, and an email address or phone number.</li>
            <li>
              Your password, stored only as a one-way scrambled form (a hash). Nobody on the team can see your
              password.
            </li>
            <li>An avatar setting, if you choose one.</li>
          </ul>
          <h3>When you verify you&apos;re an SCU student</h3>
          <ul>
            <li>Your @scu.edu address and your class year.</li>
            <li>
              The six-digit codes we email you, stored only in hashed form. Codes expire after 15 minutes and are
              deleted once you&apos;re verified.
            </li>
          </ul>
          <h3>When you use the app</h3>
          <ul>
            <li>
              <strong>RSVPs</strong>: which events you mark Going, Interested or Not going.
            </li>
            <li>
              <strong>Up-Tos and polls</strong> you create (title, description, time, place, and any contact details
              you add), your RSVPs to Up-Tos, and your poll answers.
            </li>
            <li>
              <strong>Drops</strong>: the text, category and the map location you pin, plus your Here/Gone votes on
              other people&apos;s drops.
            </li>
            <li>
              <strong>Chat</strong>: the rooms you&apos;re in and the messages you send.
            </li>
            <li>
              <strong>Reports</strong> you file about a post or message, and the reason you give.
            </li>
            <li>
              <strong>Notifications</strong> we send you, and, if you turn on reminders, a push address for your
              browser (a technical identifier from your browser&apos;s push service, not your phone number).
            </li>
          </ul>
          <h3>On your device</h3>
          <ul>
            <li>A sign-in cookie, which keeps you signed in for up to 30 days. It is not used for tracking.</li>
            <li>
              A random device ID and your navigation layout preference, stored in your browser. The device ID is only
              used to keep the account-switch step of SCU verification on the device that started it.
            </li>
          </ul>
          <p>
            We don&apos;t use analytics or advertising trackers, and we don&apos;t read your device&apos;s location.
            The only locations we have are the ones you choose to pin on a drop or an Up-To.
          </p>
        </section>

        <section>
          <h2>Why we use it</h2>
          <ul>
            <li>To run your account and keep you signed in.</li>
            <li>To check that people posting and RSVPing are SCU students.</li>
            <li>To show your posts, RSVPs and messages to the people they&apos;re meant for.</li>
            <li>To remind you before events you&apos;re going to, if you&apos;ve turned reminders on.</li>
            <li>To review reports and keep the community safe.</li>
          </ul>
          <p>That&apos;s all. We don&apos;t sell your information, share it with advertisers, or use it to profile you.</p>
        </section>

        <section>
          <h2>Who can see what</h2>
          <ul>
            <li>
              <strong>Other UpTo users</strong> can see your name, username and avatar wherever you appear (chat,
              Up-Tos, drops).
            </li>
            <li>
              <strong>Anyone with the link</strong> can see a published Up-To&apos;s share page, including your name as
              its creator. You can RSVP to an Up-To anonymously.
            </li>
            <li>
              <strong>Drops</strong> are visible to other users, with their map location, for about two hours.
            </li>
            <li>
              <strong>Chat messages</strong> are visible to the members of that room. They are not end-to-end
              encrypted.
            </li>
            <li>
              <strong>The UpTo team</strong> can see reported content in the moderation queue, and team members with
              database access can technically see everything stored. We only look when we need to: to handle a report,
              fix a problem, or answer a request from you.
            </li>
          </ul>
          <h3>Services we rely on</h3>
          <p>
            We use outside providers to run the app: <strong>Supabase</strong> (database), <strong>Render</strong>{" "}
            (server), <strong>Vercel</strong> (website), an email delivery service (to send verification codes), and
            your browser&apos;s own push service (Google, Mozilla or Apple) if you turn on reminders. Reminder contents
            are encrypted before they reach the push service. These providers only process data so the app can work.
          </p>
          <p>
            We would only hand information to anyone else if the law required it, or to protect someone from serious
            harm.
          </p>
        </section>

        <section>
          <h2>How long we keep it</h2>
          <ul>
            <li>Your account and everything attached to it: until you delete your account.</li>
            <li>Verification codes: 15 minutes at most.</li>
            <li>
              Drops disappear from the map after about two hours. The record stays with your account until you delete
              it.
            </li>
            <li>A push address: until you turn reminders off, sign out in that browser, or delete your account.</li>
          </ul>
        </section>

        <section id="deleting">
          <h2>Deleting your data</h2>
          <p>
            Go to <Link href="/profile">Profile</Link> → <strong>Delete account</strong>. You&apos;ll be asked for your
            password. Deletion is immediate and permanent. It removes:
          </p>
          <ul>
            <li>your profile, sign-in details and SCU verification;</li>
            <li>your RSVPs, Up-Tos, polls and poll answers;</li>
            <li>your drops and drop votes;</li>
            <li>your chat memberships and every message you sent;</li>
            <li>reports you filed, your notifications, and your push settings.</li>
          </ul>
          <p>
            Messages other people sent in a chat with you belong to them and stay in their chat. If we keep backups of
            the database, deleted data can remain in a backup until it is replaced, and is never restored to the live
            app.
          </p>
          <p>
            You can change your name and avatar at any time from your Profile. To turn off reminders, go to{" "}
            <Link href="/notifications">Notifications</Link>.
          </p>
        </section>

        <section>
          <h2>Who UpTo is for</h2>
          <p>
            UpTo is for Santa Clara University students. It is not meant for children, and we don&apos;t knowingly
            collect information from anyone under 13.
          </p>
        </section>

        <section>
          <h2>Changes and questions</h2>
          <p>
            If we change what we collect or how we use it, we&apos;ll update this page and the date at the top. For
            questions, a privacy request, or anything here that doesn&apos;t look right, <ContactLine />.
          </p>
        </section>

        <nav className={l.footer} aria-label="Legal">
          <Link href="/terms">Terms of use</Link>
          <Link href="/home">Back to UpTo</Link>
        </nav>
      </article>
    </main>
  );
}
