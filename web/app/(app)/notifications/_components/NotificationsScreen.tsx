"use client";

/**
 * WO-14: the Notifications tab.
 *
 *   - A per-browser on/off switch for push. Turning it on is the only thing
 *     that ever triggers the browser's permission prompt.
 *   - The in-app list: the same reminders, kept here whether or not push is on.
 *
 * Today there is one kind of notification: an event you RSVP'd Going to
 * starts within the hour.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Notification } from "@upto/contracts";
import { Banner, Button, Panel, formStyles as s } from "../../create/_shared/form";
import { listNotifications, markAllRead } from "../_lib/notificationsApi";
import { readPushState, turnOffPushInThisBrowser, turnOnPush, type PushState } from "../_lib/push";
import n from "./notifications.module.css";

type ListState =
  | { kind: "loading" }
  | { kind: "signed_out" }
  | { kind: "error"; message: string }
  | { kind: "ready"; notifications: Notification[]; unreadCount: number };

/** Relative, coarse, and only for display: "Just now", "12 min ago", "Yesterday", "Nov 28". */
function ago(iso: string, now: number) {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? "" : "s"} ago`;
  if (hours < 48) return "Yesterday";
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" });
}

const PUSH_COPY: Record<PushState, string> = {
  on: "On in this browser. You'll get a heads-up an hour before events you're going to.",
  off: "Get a heads-up an hour before events you're going to.",
  denied: "Blocked in your browser settings. Allow notifications for this site, then come back.",
  unsupported:
    "This browser can't show notifications. On iPhone, add UpTo to your Home Screen from Safari's Share menu, then open it from there.",
  unavailable: "Push notifications aren't switched on for UpTo yet. Reminders still show up below.",
};

export function NotificationsScreen() {
  const [list, setList] = useState<ListState>({ kind: "loading" });
  const [push, setPush] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  async function loadList() {
    const res = await listNotifications();
    if (res.ok) {
      setList({ kind: "ready", ...res.data });
      setNow(Date.now());
      // Opening the tab reads them.
      if (res.data.unreadCount > 0) void markAllRead();
    } else if (res.error.code === "unauthorized") {
      setList({ kind: "signed_out" });
    } else {
      setList({ kind: "error", message: res.error.message });
    }
  }

  useEffect(() => {
    void loadList();
    void readPushState().then(setPush);
  }, []);

  async function toggle() {
    setPushError(null);
    setPushBusy(true);
    if (push === "on") {
      await turnOffPushInThisBrowser({ tellServer: true });
      setPush(await readPushState());
    } else {
      const res = await turnOnPush();
      if (res.ok) setPush("on");
      else {
        setPush(res.state);
        setPushError(res.message);
      }
    }
    setPushBusy(false);
  }

  if (list.kind === "signed_out") {
    return (
      <div className={n.stack}>
        <Panel title="Notifications" lede="Sign in to get reminders for events you're going to.">
          <div className={s.actions}>
            <Link className={s.link} href="/sign-in?next=/notifications">
              Sign in
            </Link>
          </div>
        </Panel>
      </div>
    );
  }

  const canToggle = push === "on" || push === "off";

  return (
    <div className={n.stack}>
      <Panel title="Notifications">
        <div className={n.toggleRow}>
          <div className={n.toggleText}>
            <span className={n.toggleTitle}>Event reminders</span>
            <span className={n.toggleHint}>{push === null ? "Checking this browser…" : PUSH_COPY[push]}</span>
          </div>
          {canToggle ? (
            <Button
              variant={push === "on" ? "secondary" : "primary"}
              onClick={() => void toggle()}
              busy={pushBusy}
              busyLabel={push === "on" ? "Turning off…" : "Turning on…"}
              aria-pressed={push === "on"}
            >
              {push === "on" ? "Turn off" : "Turn on"}
            </Button>
          ) : null}
        </div>
        {pushError ? <Banner tone="danger">{pushError}</Banner> : null}
      </Panel>

      <Panel title="Recent">
        {list.kind === "loading" ? <p className={n.empty}>Loading…</p> : null}
        {list.kind === "error" ? (
          <>
            <Banner tone="danger">{list.message}</Banner>
            <div className={s.actions}>
              <Button variant="secondary" onClick={() => void loadList()}>
                Try again
              </Button>
            </div>
          </>
        ) : null}
        {list.kind === "ready" && list.notifications.length === 0 ? (
          <p className={n.empty}>Nothing yet. RSVP Going to an event and you&apos;ll get a reminder here an hour before it starts.</p>
        ) : null}
        {list.kind === "ready" && list.notifications.length > 0 ? (
          <ul className={n.list}>
            {list.notifications.map((item) => {
              const content = (
                <>
                  {item.readAt === null ? (
                    <span className={n.dot} role="img" aria-label="Unread" />
                  ) : (
                    <span className={n.dot} aria-hidden />
                  )}
                  <span className={n.itemText}>
                    <span className={n.itemTitle}>{item.title}</span>
                    {item.body ? <span className={n.itemBody}>{item.body}</span> : null}
                    <span className={n.itemTime}>{ago(item.createdAt, now)}</span>
                  </span>
                </>
              );
              return (
                <li key={item.id} className={`${n.item} ${item.readAt === null ? n.unread : ""}`}>
                  {item.href ? (
                    <Link className={n.itemLink} href={item.href}>
                      {content}
                    </Link>
                  ) : (
                    <div className={n.itemLink}>{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
      </Panel>
    </div>
  );
}
