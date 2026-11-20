import type { DashboardActivity, User, UserActivity } from '../shared/types';
import { addDays, addMonths, dayBoundary, weekStart } from '../shared/time';
import { pool } from './db';
import { scope, type Filters } from './data';

export async function dashboardActivity(
  user: User,
  filters: Filters,
  date: string,
  timeZone: string,
): Promise<DashboardActivity> {
  const s = scope(user, filters);
  const offset = s.values.length;
  const weekFrom = weekStart(date);
  const weekTo = addDays(weekFrom, 6);
  const monthFrom = `${date.slice(0, 7)}-01`;
  const monthUntil = addMonths(monthFrom, 1);
  const monthTo = addDays(monthUntil, -1);
  // Aggregate each source before joining so multiple profiles and meetings
  // cannot multiply a user's bid totals. Interviews need not have a profile.
  const { rows: users } = await pool.query<UserActivity>(
    `WITH scoped_users AS (
      SELECT o.id, o.name, o.role, o.account_status, COALESCE(a.name,o.name) AS admin_name
      FROM users o LEFT JOIN users a ON a.id=o.admin_id WHERE ${s.where}
    ), bid_totals AS (
      SELECT p.owner_id, SUM(b.count)::integer AS bids
      FROM profile_bids b JOIN profiles p ON p.id=b.profile_id
      JOIN scoped_users u ON u.id=p.owner_id
      WHERE b.bid_date=$${offset + 1}::date GROUP BY p.owner_id
    ), interview_totals AS (
      SELECT i.owner_id,
        COUNT(*) FILTER (WHERE i.starts_at >= $${offset + 2}::timestamptz
          AND i.starts_at < $${offset + 3}::timestamptz)::integer AS today,
        COUNT(*) FILTER (WHERE i.starts_at >= $${offset + 4}::timestamptz
          AND i.starts_at < $${offset + 5}::timestamptz)::integer AS week,
        COUNT(*) FILTER (WHERE i.starts_at >= $${offset + 6}::timestamptz
          AND i.starts_at < $${offset + 7}::timestamptz)::integer AS month
      FROM interviews i JOIN scoped_users u ON u.id=i.owner_id
      WHERE i.status<>'CANCELLED'
        AND i.starts_at >= LEAST($${offset + 4}::timestamptz, $${offset + 6}::timestamptz)
        AND i.starts_at < GREATEST($${offset + 5}::timestamptz, $${offset + 7}::timestamptz)
      GROUP BY i.owner_id
    )
    SELECT u.id AS "ownerId", u.name AS "ownerName", u.admin_name AS "adminName", u.role,
      COALESCE(b.bids,0) AS "bidsToday", COALESCE(i.today,0) AS "interviewsToday",
      COALESCE(i.week,0) AS "interviewsWeek", COALESCE(i.month,0) AS "interviewsMonth"
    FROM scoped_users u LEFT JOIN bid_totals b ON b.owner_id=u.id
      LEFT JOIN interview_totals i ON i.owner_id=u.id
    WHERE (u.account_status='ACTIVE' AND u.role IN ('ADMIN','USER'))
      OR b.owner_id IS NOT NULL OR i.owner_id IS NOT NULL
    ORDER BY u.name, u.id`,
    [
      ...s.values,
      date,
      dayBoundary(date, timeZone),
      dayBoundary(addDays(date, 1), timeZone),
      dayBoundary(weekFrom, timeZone),
      dayBoundary(addDays(weekTo, 1), timeZone),
      dayBoundary(monthFrom, timeZone),
      dayBoundary(monthUntil, timeZone),
    ],
  );
  return { date, timeZone, weekFrom, weekTo, monthFrom, monthTo, users };
}
