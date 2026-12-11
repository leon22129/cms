import type { DashboardActivity, User, UserActivity } from '../shared/types';
import { addDays, addMonths, weekStart } from '../shared/time';
import { pool } from './db';
import { scope, type Filters } from './data';
import { inlineImage } from './media';

export async function dashboardActivity(
  user: User,
  filters: Filters,
  date: string,
  timeZone: string,
): Promise<DashboardActivity> {
  const s = scope(user, filters);
  // Admin activity in the dashboard is reserved for super admins, including
  // the last-work-day calculation and all summary totals.
  if (user.role !== 'SUPER_ADMIN') s.where += " AND o.role<>'ADMIN'";
  const offset = s.values.length;
  const yesterday = addDays(date, -1);
  const weekFrom = weekStart(date);
  const weekTo = addDays(weekFrom, 6);
  const lastWeekFrom = addDays(weekFrom, -7);
  const lastWeekTo = addDays(weekFrom, -1);
  const monthFrom = `${date.slice(0, 7)}-01`;
  const monthUntil = addMonths(monthFrom, 1);
  const monthTo = addDays(monthUntil, -1);
  // Use one completed day for this exact scope. Empty bid entries and cancelled
  // interviews do not make a work day; the search can go beyond the current month.
  const lastWorkDay = (
    await pool.query<{ date: string | null }>(
      `WITH scoped_users AS (SELECT o.id FROM users o WHERE ${s.where})
       SELECT to_char(MAX(work_date),'YYYY-MM-DD') AS date FROM (
         SELECT MAX(b.bid_date) AS work_date
         FROM profile_bids b JOIN profiles p ON p.id=b.profile_id
         JOIN scoped_users u ON u.id=p.owner_id
         WHERE b.count>0 AND b.bid_date<$${offset + 1}::date
         UNION ALL
         SELECT MAX(i.scheduled_date) AS work_date
         FROM interviews i JOIN scoped_users u ON u.id=i.owner_id
         WHERE i.status<>'CANCELLED' AND i.scheduled_date<$${offset + 1}::date
       ) previous_work`,
      [...s.values, date],
    )
  ).rows[0].date;
  // Aggregate each source before joining so multiple profiles and meetings
  // cannot multiply a user's bid totals. Interviews need not have a profile.
  const { rows: users } = await pool.query<UserActivity>(
    `WITH scoped_users AS (
      SELECT o.id, o.name, ${inlineImage('o.avatar')} AS avatar, o.role, o.account_status,
        COALESCE(o.admin_id,o.id) AS admin_id, COALESCE(a.name,o.name) AS admin_name
      FROM users o LEFT JOIN users a ON a.id=o.admin_id WHERE ${s.where}
    ), bid_totals AS (
      SELECT p.owner_id,
        SUM(b.count) FILTER (WHERE b.bid_date=$${offset + 1}::date)::integer AS today,
        SUM(b.count) FILTER (WHERE b.bid_date=$${offset + 2}::date)::integer AS yesterday,
        SUM(b.count) FILTER (WHERE b.bid_date=$${offset + 8}::date)::integer AS last_work_day,
        SUM(b.count) FILTER (WHERE b.bid_date >= $${offset + 3}::date
          AND b.bid_date < $${offset + 4}::date)::integer AS week,
        SUM(b.count) FILTER (WHERE b.bid_date >= $${offset + 5}::date
          AND b.bid_date < $${offset + 3}::date)::integer AS last_week,
        SUM(b.count) FILTER (WHERE b.bid_date >= $${offset + 6}::date
          AND b.bid_date < $${offset + 7}::date)::integer AS month
      FROM profile_bids b JOIN profiles p ON p.id=b.profile_id
      JOIN scoped_users u ON u.id=p.owner_id
      WHERE (b.bid_date >= LEAST($${offset + 5}::date, $${offset + 6}::date)
        AND b.bid_date < GREATEST($${offset + 4}::date, $${offset + 7}::date))
        OR b.bid_date=$${offset + 8}::date
      GROUP BY p.owner_id
    ), interview_totals AS (
      SELECT i.owner_id,
        COUNT(*) FILTER (WHERE i.scheduled_date=$${offset + 1}::date)::integer AS today,
        COUNT(*) FILTER (WHERE i.scheduled_date=$${offset + 2}::date)::integer AS yesterday,
        COUNT(*) FILTER (WHERE i.scheduled_date=$${offset + 8}::date)::integer AS last_work_day,
        COUNT(*) FILTER (WHERE i.scheduled_date >= $${offset + 3}::date
          AND i.scheduled_date < $${offset + 4}::date)::integer AS week,
        COUNT(*) FILTER (WHERE i.scheduled_date >= $${offset + 5}::date
          AND i.scheduled_date < $${offset + 3}::date)::integer AS last_week,
        COUNT(*) FILTER (WHERE i.scheduled_date >= $${offset + 6}::date
          AND i.scheduled_date < $${offset + 7}::date)::integer AS month
      FROM interviews i JOIN scoped_users u ON u.id=i.owner_id
      WHERE i.status<>'CANCELLED'
        AND ((i.scheduled_date >= LEAST($${offset + 5}::date, $${offset + 6}::date)
        AND i.scheduled_date < GREATEST($${offset + 4}::date, $${offset + 7}::date))
        OR i.scheduled_date=$${offset + 8}::date)
      GROUP BY i.owner_id
    )
    SELECT u.id AS "ownerId", u.name AS "ownerName", u.avatar AS "ownerAvatar",
      u.admin_id AS "adminId", u.admin_name AS "adminName", u.role,
      COALESCE(b.today,0) AS "bidsToday", COALESCE(b.week,0) AS "bidsWeek",
      COALESCE(b.yesterday,0) AS "bidsYesterday", COALESCE(b.last_week,0) AS "bidsLastWeek",
      COALESCE(b.last_work_day,0) AS "bidsLastWorkDay",
      COALESCE(b.month,0) AS "bidsMonth", COALESCE(i.today,0) AS "interviewsToday",
      COALESCE(i.yesterday,0) AS "interviewsYesterday", COALESCE(i.last_week,0) AS "interviewsLastWeek",
      COALESCE(i.last_work_day,0) AS "interviewsLastWorkDay",
      COALESCE(i.week,0) AS "interviewsWeek", COALESCE(i.month,0) AS "interviewsMonth"
    FROM scoped_users u LEFT JOIN bid_totals b ON b.owner_id=u.id
      LEFT JOIN interview_totals i ON i.owner_id=u.id
    WHERE (u.account_status='ACTIVE' AND u.role IN ('ADMIN','USER'))
      OR b.owner_id IS NOT NULL OR i.owner_id IS NOT NULL
    ORDER BY u.name, u.id`,
    [
      ...s.values,
      date,
      yesterday,
      weekFrom,
      addDays(weekTo, 1),
      lastWeekFrom,
      monthFrom,
      monthUntil,
      lastWorkDay,
    ],
  );
  return {
    date,
    yesterday,
    lastWorkDay,
    timeZone,
    weekFrom,
    weekTo,
    lastWeekFrom,
    lastWeekTo,
    monthFrom,
    monthTo,
    users,
  };
}
