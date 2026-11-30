import type { CampusEvent } from '@upto/contracts';
import { headers } from 'next/headers';
import { getHomeData } from '@/lib/events';
import { EventRow, JoinButton, SectionHeader, SignupBadge, TimeTile } from '@/components';
import styles from './home.module.css';

const TIME_ZONE = 'America/Los_Angeles';
// Fixture dates are in Fall quarter, which starts Monday, September 21, 2026.
// Contracts and fixtures do not carry the quarter or academic week number.
const FALL_QUARTER_START = '2026-09-21T00:00:00-07:00';

function dateParts(value: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  return Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
}

function pacificDateKey(value: string) {
  const parts = dateParts(value);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function weekNumber(value: string) {
  const day = pacificDateKey(value);
  const current = new Date(`${day}T12:00:00Z`).getTime();
  const startParts = dateParts(FALL_QUARTER_START);
  const start = new Date(`${startParts.year}-${startParts.month}-${startParts.day}T12:00:00Z`).getTime();
  return Math.floor((current - start) / (7 * 24 * 60 * 60 * 1000)) + 1;
}

function dateHeadline(value: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date(value));
}

function LaterCard({ event }: { event: CampusEvent }) {
  return (
    <article className={styles.laterCard}>
      <div className={styles.laterCopy}>
        <TimeTile event={event} inline />
        <h3>{event.title}</h3>
        <p className={styles.location}>{event.location}</p>
        <SignupBadge signup={event.signup} />
      </div>
      <JoinButton event={event} />
    </article>
  );
}

export default async function HomePage() {
  // Reading the request makes Home render per request, as Discover does,
  // instead of a build-time snapshot; the cookie carries the viewer's session.
  const requestHeaders = await headers();
  // Each section is one of the server's event windows (now, today, week), the
  // same ones Discover's WHEN rail uses, in the server's order.
  let data: Awaited<ReturnType<typeof getHomeData>>;
  try {
    data = await getHomeData({ cookie: requestHeaders.get('cookie') ?? undefined });
  } catch (caught) {
    // As Discover does: say what went wrong instead of a server error page.
    const message = caught instanceof Error ? caught.message : 'Could not load events.';
    const today = new Date().toISOString();
    return (
      <div className={styles.page}>
        <div className={styles.content}>
          <header className={styles.pageHeader}>
            <p className={styles.quarter}>Week {weekNumber(today)} · Fall Quarter</p>
            <h1>{dateHeadline(today)}</h1>
          </header>
          <div className={styles.error} role="alert">
            <span>{message}</span>
            <a href="/home">Try again</a>
          </div>
        </div>
      </div>
    );
  }
  const { rightNow, laterToday, thisWeek, now } = data;

  const leftWeek = thisWeek.filter((_, index) => index % 2 === 0);
  const rightWeek = thisWeek.filter((_, index) => index % 2 === 1);

  return (
    <div className={styles.page}>
      <div className={styles.content}>
        <header className={styles.pageHeader}>
          <p className={styles.quarter}>Week {weekNumber(now)} · Fall Quarter</p>
          <h1>{dateHeadline(now)}</h1>
        </header>

        <div className={styles.columns}>
          <div className={styles.mainColumn}>
            <section className={styles.section} aria-label="Right Now">
              <SectionHeader title="Right Now" />
              <div className={styles.liveGrid}>
                {rightNow.map((event) => <EventRow key={event.id} event={event} />)}
              </div>
            </section>

            <section className={styles.section} aria-label="Later today">
              <SectionHeader title="Later today" />
              <div className={styles.laterGrid}>
                {laterToday.map((event) => <LaterCard key={event.id} event={event} />)}
              </div>
            </section>

            <section className={styles.section} aria-label="This week">
              <SectionHeader title="This week" actionLabel="See all" actionHref="/discover" />
              <div className={styles.weekGrid}>
                <div>{leftWeek.map((event) => <EventRow key={event.id} event={event} />)}</div>
                <div>{rightWeek.map((event) => <EventRow key={event.id} event={event} />)}</div>
              </div>
            </section>
          </div>

        </div>
      </div>
    </div>
  );
}
