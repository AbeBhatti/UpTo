-- Real UpTo events in the demo (fixtures/upto-events.ts): each event's flyer,
-- and the two ways UpTo hears about events that the LIVEWHALE/FLYER/MANUAL
-- sources did not cover. Additive only: nothing existing is altered or dropped.
--
-- ALTER TYPE ... ADD VALUE needs PostgreSQL 12 or newer inside a transaction.

-- AlterEnum
ALTER TYPE "EventSourceType" ADD VALUE 'INSTAGRAM';
ALTER TYPE "EventSourceType" ADD VALUE 'EMAIL';

-- AlterTable
ALTER TABLE "CampusEvent" ADD COLUMN "imageUrl" TEXT;
