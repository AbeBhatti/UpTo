/**
 * The slice of the database notifications touch, in Prisma's method shapes so
 * the real PrismaClient and the in-memory fake in the tests both fit. Rows
 * mirror prisma/schema.prisma (Notification, PushSubscription).
 */

type Filter = Record<string, unknown>;
type Count = { count: number };

export interface NotificationRow {
  id: string;
  userId: string;
  kind: string;
  title: string;
  body: string | null;
  href: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface PushSubscriptionRow {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: Date;
}

/** The parts of an Attendance + CampusEvent the reminder job reads. */
export interface DueAttendanceRow {
  userId: string;
  event: { id: string; title: string; location: string; startsAt: Date };
}

export interface NotificationsDb {
  notification: {
    findMany(args: { where: Filter; orderBy: { createdAt: "desc" }; take: number }): Promise<NotificationRow[]>;
    findFirst(args: { where: Filter }): Promise<NotificationRow | null>;
    count(args: { where: Filter }): Promise<number>;
    create(args: { data: Omit<NotificationRow, "id" | "readAt" | "createdAt"> }): Promise<NotificationRow>;
    updateMany(args: { where: Filter; data: { readAt: Date } }): Promise<Count>;
  };
  pushSubscription: {
    findMany(args: { where: { userId: string } }): Promise<PushSubscriptionRow[]>;
    upsert(args: {
      where: { endpoint: string };
      create: { userId: string; endpoint: string; p256dh: string; auth: string };
      update: { userId: string; p256dh: string; auth: string };
    }): Promise<PushSubscriptionRow>;
    deleteMany(args: { where: Filter }): Promise<Count>;
  };
  attendance: {
    findMany(args: {
      where: Filter;
      select: { userId: true; event: { select: { id: true; title: true; location: true; startsAt: true } } };
    }): Promise<DueAttendanceRow[]>;
  };
}
