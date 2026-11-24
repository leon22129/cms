# Workspace — Candidate Management System

A single-system React + TypeScript application with an Express API and PostgreSQL database named **workspace**. Includes candidate profiles, a weekly interview calendar with Month and Agenda options, team management, registration approvals, placements, equipment tracking, and recurring pay schedules. There is one shared system and no workspace creation flow.

## Run locally

Requirements: Node.js 22.12+, npm, and PostgreSQL 16+.

```powershell
npm install
```

Start your installed PostgreSQL service. The app connects directly to the server specified by `DATABASE_URL`; it does not start a database inside the project folder.

Copy `.env.example` to `.env`, set your PostgreSQL username and password, and set a random `SESSION_SECRET` (at least 32 characters). For the `bidtracker` account and the `workspace` database on port 5432:

```dotenv
DATABASE_URL="postgresql://bidtracker:YOUR_PASSWORD@127.0.0.1:5432/workspace?schema=public"
```

URL-encode reserved characters in the database password. The account needs permission to create `workspace`, or you can create the database yourself first. It also needs permission to create tables in the `public` schema. If `workspace` already exists and the account cannot create tables, connect to **workspace** as its PostgreSQL administrator and run:

```sql
GRANT USAGE, CREATE ON SCHEMA public TO bidtracker;
```

Existing installations can keep their current connection URLs: the legacy `cms` and `cms_test` database names remain supported. Existing accounts keep their email addresses and passwords. Applied migration files retain their original identifiers so their checksums remain valid. Sign in again after upgrading to create a Workspace session.

Then:

```powershell
npm run build
npm run db:setup
npm run dev
```

Open **http://127.0.0.1:5173** and sign in with email and password. The server provisions the initial super admin automatically. Its default email is `superadmin@workspace.com`. Configure `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` (at least 8 characters), and optionally `SUPER_ADMIN_NAME` in `.env` before the first startup. If no local password is configured, a random password is saved in `.local/superadmin-credentials.txt`. Existing super admin accounts and passwords are preserved on restart. There is no public owner registration, setup token, or workspace creation screen.

The super admin creates admins from **Members**. Admins sign in and create users for their teams. Accounts created directly by an authorized manager are active immediately. Admins and users can own candidates and jobs and schedule interviews. An admin's own candidates are shared within that admin's team. Interviews require a candidate when that candidate attends; admins and users can also schedule themselves without a candidate. Jobs require an admin or user owner; a candidate is optional. Admins and users see payment reminders only for jobs they personally own; super admins see reminders across all jobs and are the only role allowed to confirm or reject payments.

Super admins can also create other super admins: **Members → Add team member → Role: Super admin**. Every super admin has global access to accounts and records, can create more super admins, and can approve admin and user registrations. Only the default super admin (the first super admin account) can access interview-step management. Admins and users cannot create super admins, and public registration only offers User and Admin roles.

**Super admin is a global role.** Admin accounts belong to the system and are never assigned to a specific super admin. Every super admin can see and manage every admin, regardless of who created or approved the account. Only users are assigned to admins; both admins and users can own candidates and jobs. The stored approval reviewer is an audit record and never determines ownership or access.

## Registration and approval

- Anyone can choose **Create an account** from the sign-in page.
- A **user** selects an approved admin. The new account stays **Pending** until that selected admin or a super admin approves it.
- An **admin** registers without selecting a team. The account stays **Pending** until the super admin approves it.
- The responsible reviewers see the request in **Members → Pending approval** and can **Approve** or **Reject** it. The same buttons appear in the pending member's table row.
- Pending and rejected accounts cannot sign in, use authenticated APIs, or be selected as record owners. Pending admins do not appear in the registration admin selector.
- Only super admins can approve admin requests; the selected admin or any super admin can approve user requests. Approval decisions are recorded with the reviewer and timestamp, and cannot be applied twice.
- Accounts show Active, Pending, or Rejected in the Members table, with a status filter. A rejected registration can be deleted by an authorized manager before the applicant registers again using the same email.

The API runs on port 4000. Vite proxies `/api` to it. `npm run dev` applies committed Prisma migrations before starting the development servers. `npm start` builds the client, server, and seed script when compiled files are missing or source files have changed, applies committed Prisma migrations, and starts the app. After copying updated source code, stop the running server with Ctrl+C and run `npm start` again. A content fingerprint prevents an existing old build from hiding new features; unchanged builds start without rebuilding.

## Run as a Windows service

The service name is **Workspace**. Once installed, restart it from **PowerShell as Administrator**:

```powershell
Restart-Service Workspace
Get-Service Workspace
```

You can also open `services.msc`, select **Workspace**, and click **Restart**. The service starts automatically after Windows boots and runs `npm start`, so restarting also builds changed source and applies committed migrations. The HTTP health check is `http://127.0.0.1:4000/api/health`; a source rebuild can take a little longer than the Windows service status change.

For a new installation, install dependencies and configure `.env` first. Stop any standalone app instance, then run from the project directory in **PowerShell as Administrator**:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-windows-service.ps1
Start-Service Workspace
```

The installer uses [WinSW 2.12.0](https://github.com/winsw/winsw/releases/tag/v2.12.0), verifies its SHA-256 checksum, and runs the app as `NT AUTHORITY\LocalService`. It keeps the service wrapper, configuration, and a dedicated copy of the installed Node.js/npm runtime in `.local/windows-service/`; logs are in `.local/windows-service/logs/`. The dedicated runtime also supports machines using NVM and does not change when you switch your interactive Node version. Keep the project at its installed location. To remove the service, run `Stop-Service Workspace`, then `& .\.local\windows-service\Workspace.exe uninstall` from an administrator PowerShell. Application files and database records are retained. To update the service's Node.js version, remove the service, select the desired Node version, and run the installer again.

## Open the app from another laptop at home

Run the app and PostgreSQL on one laptop. Other devices on the same home network only need a browser.

1. Set `HOST=0.0.0.0` in the host laptop's `.env`.
2. Restart with `npm start`. The terminal prints **Open from another device: http://YOUR_LAN_IP:4000**.
3. Open that address on the other laptop. `localhost` and `127.0.0.1` always refer to the device whose browser you are using.

Keep the host laptop awake and running. The app uses its existing PostgreSQL connection for all devices. For development, `npm run dev` also exposes Vite on port 5173 when `HOST=0.0.0.0`; use the host laptop's LAN address with `:5173`.

If Windows Firewall blocks access, open **PowerShell as Administrator** on the host laptop and allow these two ports from the local subnet:

```powershell
New-NetFirewallRule -DisplayName "Workspace Home Network" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4000,5173 -RemoteAddress LocalSubnet -Profile Private,Public
```

The app prints the current LAN address after every restart. Restart it if the Wi-Fi address changes. Home-network origins are enabled only for the host's own LAN addresses when network listening is enabled; session and CSRF checks remain in place. Production continues to require the explicit HTTPS `APP_ORIGIN`.

## Move the project to another laptop

Copy the source code and `package-lock.json`, install Node.js, and configure `.env` with a PostgreSQL connection the new laptop can reach. Then run:

```powershell
npm install --include=dev
npm start
```

Open **http://127.0.0.1:4000**. Startup builds the missing `dist` files and provisions the first super admin if needed. Configure `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` before the first startup on a fresh database. `127.0.0.1` in `DATABASE_URL` connects to PostgreSQL on that laptop. To share records between laptops, use the same reachable PostgreSQL server address. To move the database to another laptop, export and restore `workspace` with PostgreSQL's backup tools before starting the app. Copying the source code alone does not transfer database records.

The `dist/` directory is generated and excluded from source control. If an older copy reports `Cannot find module ... dist/server/index.js`, run `npm run build` successfully, then `npm start`. The current startup command builds automatically. Run `npm start` from the project root instead of running the compiled file directly.

## Database migrations with Prisma

Prisma Migrate manages the PostgreSQL schema through `prisma/schema.prisma` and the committed SQL files in `prisma/migrations/`. `prisma.config.ts` reads `DATABASE_URL` from `.env`. The API continues to use the `pg` driver for its SQL queries and sessions. `db:setup` and `db:seed` build missing compiled files automatically before seeding. `npm run build` compiles both the server and Prisma's super admin seed script; run it after changing source code to refresh an existing build.

```powershell
npm run db:setup       # Apply migrations and provision the first super admin
npm run db:deploy      # Apply committed migrations
npm run db:status      # Check the migration history
npm run db:validate    # Validate schema.prisma
npm run db:seed        # Provision the first super admin; existing accounts are preserved
```

For new schema changes, edit `prisma/schema.prisma` and create a migration against a development database:

```powershell
npm run db:migrate -- --name describe_the_change
```

Creating migrations requires a shadow database. If your development account cannot create databases, have a separate disposable database provisioned and set `SHADOW_DATABASE_URL`. Applying committed migrations with `db:deploy` does not need a shadow database. Review and commit generated SQL with the schema change. The initial SQL also preserves PostgreSQL CHECK constraints for role ownership, statuses, and pay schedules; maintain those constraints in migration SQL because the Prisma schema does not represent them.

Existing installations use the `0_init` baseline, preserving their records. Prisma tracks subsequent migrations in `_prisma_migrations`; the old `schema_migrations` table is retained for compatibility. Fresh databases apply `0_init` normally. A restored database that includes `_prisma_migrations` also keeps its migration history.

When adopting another copy of the original Workspace database that has tables but no Prisma history, first verify that it matches the baseline, then mark that baseline as already applied:

```powershell
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
npx prisma migrate resolve --applied 0_init
npm run db:setup
```

Run the resolve command only after the comparison reports no differences and the database matches the baseline SQL, including its CHECK constraints. Fresh databases use `db:setup` directly.

## Access rules

| Role        | Candidates                                                                             | Interviews and jobs                                                                  | Team management                            |
| ----------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------ |
| Super admin | All records                                                                            | All records; filter by admin or owner                                                | Create/edit/delete admins and users        |
| Admin       | All candidates owned by users assigned to that admin                                   | Every interview/job owned by those users                                             | Create/edit/delete users in their own team |
| User        | View all candidates in their admin team; create, edit, and delete their own candidates | Manage their own interviews/jobs; choose any candidate belonging to their admin team | No access to the Members page              |

- The API derives scope from the signed-in account on every request. Query parameters cannot expand access.
- The Members page and member directory API are available only to admins and super admins. Users do not see the navigation item, and direct visits to `/users` redirect to Overview. User account settings and same-admin candidate selection remain available.
- When a candidate attends an interview, they must belong to the scheduler's admin team, including when created by the super admin. Jobs are owned by users; if a candidate is linked, it must belong to that owner's admin team.
- **View calendar** on an admin opens all interviews under that admin. On a user, it opens only interviews owned by that user.
- **View calendar** in the Candidates table opens interviews assigned to that candidate, within your existing interview access. The filter stays active across Week, Month, Agenda, and date navigation; **Clear calendar filter** returns to the full calendar.
- Calendar also has visible **Admin**, **Member (scheduler)**, **Interview handler** (All / Candidate / Himself), and **Candidate** filters. Member means the member who scheduled the interview. Admin/member choices respect account access. Candidate choices include shared profiles from the selected member's team. For admins and super admins, choosing a candidate resets Member to All members, showing that candidate's interviews and count across schedulers in the displayed week/month; selecting a member afterward narrows the results. Choosing a candidate selects the candidate handler; choosing Himself or All clears the candidate filter. All filters persist across views, date changes and reloads, and can be cleared together.
- All members of an admin team see the same candidates in the Candidates page and dashboard totals. Users can open teammates' profiles and select active candidates when scheduling interviews. Existing calendar filters and job links retain inactive candidates. Only the owner and authorized admins can edit, deactivate, reactivate, or delete a candidate; other admin teams remain separate.
- Super admins can change **Admin ↔ User** in **Members → Edit → Role**. Promoting a user with records requires choosing another active user in the same team to receive all their candidates, interviews, and jobs. Demoting an admin requires choosing an active admin for that account and its entire team; existing record owners and candidate links are preserved. The form shows the affected record/member counts before saving. Changes are atomic, preserve account approval status and calendar color assignments, and sign affected accounts out. Existing super admin accounts cannot be changed through this control.
- Admins can edit their users' account details but cannot change roles. Moving a user between teams independently is not supported. Candidate ownership can be reassigned by an admin/super admin within the existing team.
- The Members table includes **Reset password** instead of candidate and interview counts. Admins can reset passwords for their users; super admins can reset passwords for admins and users. Enter and confirm a new password to sign the member out of all existing sessions. The member's profile, role, team, and approval status stay unchanged.
- Referenced accounts and candidates cannot be deleted until their dependent records are reassigned or deleted. The super admin cannot be deleted.
- Account passwords are hashed with bcrypt. Sessions are stored in PostgreSQL; cookies are HTTP-only and SameSite=Lax. Mutations require a session-bound CSRF token. Sign-in and registration are rate limited. Resetting a user's password revokes their sessions. Account approval is checked on every authenticated request.

## Fields and behavior

**Appearance:** choose **System default**, **Light**, **Dark**, **Slate**, **Black**, or **Dark Grey** in **Settings → Appearance**, or use the appearance icon beside your avatar in the top bar. Slate uses blue-gray surfaces, brighter text, and clearer borders for easier reading. Black uses a black page background, charcoal panels, bright text, and visible borders. Dark Grey uses deep charcoal surfaces with bright text and clear borders. Existing Grey preferences automatically use Dark Grey. The choice saves automatically to your account and applies across devices. System default follows each device’s light/dark setting, including changes while the app is open. Calendars, forms, tables, and payment reminders support every theme.

**Member avatars:** users, admins, and super admins can upload, replace, or remove their own avatar from **Settings → Change avatar**. In **Members**, click a member's avatar/camera control to update their photo: admins can update users in their team, and super admins can update any member, including another super admin. The add/edit member form also accepts an avatar. Existing account and role editing restrictions still apply.

Avatar uploads have no application-imposed file-size cap or image-format allowlist. Choose an image your browser can display to preview it before saving. Original files, including animated images, are preserved in PostgreSQL and fitted to the avatar frame for display. They persist across reloads and sign-ins and appear in Members, Settings, the sidebar/header, and record-owner avatars. Removing a photo restores the member's initials. Avatar changes do not require a password change or sign anyone out.

**Candidates:** name, location, communication details, position, tech stacks, user owner, verification (`Testing`, `Verified`, `Senior verified`, `Expert verified`), job status (`In interview`, `Hired`), working hours/timezone, and uploaded photo. Choose **Discord**, **Telegram**, or **WhatsApp** and enter the matching username, ID, or number. Use **Add another contact** to save more than one app. Existing WhatsApp and Telegram contacts are preserved; saved contacts appear in candidate profiles, search, and CSV exports. Photos use the same unrestricted image uploads and browser previews as avatars, and original files are stored with the candidate in PostgreSQL.

Candidate interview counts display **M / W / D** for the current calendar month, Monday–Sunday week, and today in the account's timezone. Counts include all interview statuses within the viewer's calendar access. Candidates sort by highest monthly count, then weekly count, then daily count; ties sort by name. CSV exports use the same counts and order.

Use **Deactivate** in a candidate's row to remove them from interview scheduling choices, or **Reactivate** to make them available again. The Activity filter shows active, inactive, or all profiles; newly created and existing candidates start active. Deactivation preserves the profile, verification/job status, jobs, and interview history. The API rejects new interviews, replacement candidate assignments, and rescheduling for inactive candidates, including requests from a form opened before deactivation. Existing interview notes and statuses can still be updated; an inactive candidate already linked to an interview remains visible there as a disabled option.

**Interviews:** name, candidate, owner, interview step, date/time, duration, meeting URL, note, and status (`Scheduled`, `Completed`, `Cancelled`). Week is the default calendar view on desktop and mobile, with Month and Agenda also available. The weekly time grid supports overlapping and overnight interviews. Every role can choose a personal timezone in Calendar or Settings; it saves to their PostgreSQL account and applies across devices. The default follows the device timezone. Interviews are stored as `timestamptz` and displayed/edited in the chosen timezone, including on Overview. Scheduling rejects nonexistent daylight-saving times and lets you choose between repeated times. Daily interview details, meeting links, and owner/admin filters are included.

**Interviews** in the sidebar tracks opportunities by user, company, and role across all calendar dates. The default **In progress** view shows the last past meeting (step, status, date/time, attendee, duration, and notes), plus the next scheduled or ongoing meeting. A completed meeting stays in progress while awaiting the next step; it does not imply a hire. A latest failed meeting moves the opportunity to **Failed** unless another meeting is scheduled. Cancelled meetings remain in history and do not replace the last meeting; opportunities with only cancelled meetings appear under **Cancelled**. Search companies, roles, or people, filter by admin/user, and open an opportunity to view every meeting, edit a meeting, or visit its calendar date. Company and role matching ignores casing and extra spaces; different users and incomplete legacy records stay separate. All records retain the existing interview access rules.

Interviews appear in an expandable user → profile → opportunity tree, matching Profiles. Use **All users** beside search to filter by the responsible user; super admins can also filter by admin team. Users with the same name stay separate. Interviews without a linked profile remain under **No profile linked**. Expand or collapse each user, or all users together. The tree shows 50 opportunities per page; search and totals still cover every opportunity. Profile meeting counts and user opportunity counts describe the entries on the current page. Interview lists, calendar ranges, and dropdown options are reused in memory for up to 15 seconds during navigation. Saves, session reloads, and sign-out clear that cache. Dropdown responses contain only selection fields, without profile photos or record counts. Calendar date formatters and day boundaries are reused to reduce rendering work while preserving timezone and daylight-saving behavior.

Super admins see meetings colored by admin team; admins see them colored by interview owner. Each account has a permanent PostgreSQL color assignment, so filtering, renaming, adding accounts, or changing views never reassigns its color. Week, Month, Agenda, the daily list, and details use the same colors, with a named legend. Regular users retain interview-step colors. Cancelled meetings remain marked as cancelled.

Drag up or down across an empty time range in the weekly grid to open a new interview with that date/time and duration filled in, in 15-minute increments (up to eight hours). Clicking or tapping an empty time does not open the scheduling dialog. On touchscreens, use **Schedule interview**. Selection follows your calendar timezone. Keyboard users can focus a day's time grid, use Up/Down to choose a time, and press Enter. The form still checks candidate availability before saving. Candidate choices show **candidate · candidate owner · position**.

The scheduling dialog records the **Scheduler** (the responsible member), **Company name**, **Role**, and **Interview handler**. Choose **Candidate** to select someone in the scheduler's admin team, or **Myself** to have the member attend personally without a candidate. Admins scheduling for a member see that member's name in the handler option. Candidate availability checks apply when the candidate is attending.

Interview steps are shared options starting with **Phone call**, **Intro**, **Tech**, and **Final**. Only the default super admin sees the **Interview steps** page and management links, and the API restricts adding, editing, and removing steps to that account. All members can select configured steps when scheduling. Renaming a step updates existing interviews. Removing a step hides it from future booking choices while preserving it on existing interviews; adding the same name restores it. Existing step names are preserved during upgrade.

Use **Detail report** in Calendar to choose a **Start date** and **End date**, with both dates included. It defaults to the current Monday–Sunday week in your calendar timezone, regardless of the calendar view or selected date. Counts update automatically when either date changes; **This week** resets the range. The report keeps the calendar's admin, user, candidate, and handler filters and your existing access. The **By user** tab shows each user's **Scheduled interviews**, split into **Caller interviews** (a candidate attends) and **Own interviews** (the scheduling user attends themselves). Every scheduled total equals the caller count plus the own count. The overall total comes first, followed by each admin's subtotal and their users. **Show stage breakdown** is checked by default in **By user**, showing **Phone call**, **Intro**, **Tech**, and **Final** counts separately for each user's caller and own interviews. A Phone call is counted only when that interview's step is **Phone call**, ignoring case and extra spaces. Other step names appear under **Other** in each group. The **By candidate** tab always shows **Phone call**, **Intro**, **Tech**, **Final**, and **Total** for each candidate, with **Other** before Total when custom steps exist. These columns stay visible even if the user breakdown is unchecked. Candidate counts combine across the users in scope and include an overall total; member-attended interviews are excluded. Candidate profiles are grouped by ID, so shared candidates combine across schedulers and different candidates with the same name stay separate. Both tabs include all statuses, and an interview spanning multiple days is counted once per report period.

Click an interview in Week, Month, Agenda, or the daily list to open its details popup, including handler, scheduler, company, and role. Right-click an event and choose **Edit** to change it. On phones, tap the event and use **Edit interview** in the details popup. Choose **Failed** in the edit dialog or use **Mark as failed** directly in interview details. Failed interviews remain on the calendar with a red background, border, and status label across views and details, and are excluded from upcoming interviews. Keyboard users can open details with Enter, open the edit menu with Shift+F10, and dismiss either popup with Escape.

Before creating or rescheduling an interview, the server checks its entire duration against the candidate's **Working hours**, in the timezone recorded there. Outside availability, the dialog offers **Change time** or **Continue anyway**; nothing is saved before confirmation. Missing or unclear hours produce a separate cannot-verify warning. Editing only notes or other details does not repeat the warning. Confirmation never bypasses admin-team or ownership restrictions.

Candidate **Availability** uses repeatable rows with day checkboxes, start/end time selectors, and a timezone selector. Use **Add availability** for split hours, such as 10 AM–12 PM and 2 PM–5 PM in Central Time (`America/Chicago`). Each row may have its own timezone, with daylight saving applied automatically. End times before start times mean overnight availability. A full day uses 12:00 AM to 12:00 AM (end of day). Up to 20 rows are supported; the scheduler checks the entire interview against their combined availability, including breaks.

Existing explicit working hours load into these controls. Unclear legacy text such as `9-5 Eastern` is preserved until **Replace with time ranges** is used; editing other candidate details leaves it intact. Availability remains in PostgreSQL's `working_hours` column, widened by a Prisma migration. API clients may still send explicit schedules such as `Mon-Fri 09:00-12:00, 13:00-17:00, America/New_York`, or separate rows with their own timezone.

**Jobs:** company, role, profile name, employment type (**Contract** or **Employee**), user owner, optional candidate, job status, background-check status, laptop status, current laptop address, start date, note, and pay schedule. **Profile name** selects a saved profile belonging to the job owner; clicking it opens the profile page. Profile renames appear on linked jobs automatically. Profile name and employment type appear in the job list, payday reminders, search, and CSV export. Existing jobs retain their details and show **Not specified** until an employment type is selected. The user owner handles the job and determines who can see it. Jobs can be created, edited, and tracked without any candidate records. An optional candidate must belong to the owner's admin team; selecting **No candidate** removes an existing link. The optional **Bank** field accepts any bank name as text (up to 160 characters), such as Citi Bank or Cross Bank. It is stored in PostgreSQL and included in the job list, payday reminders, search, and CSV export. New candidates default to **In interview**. Candidate job status is either **In interview** or **Hired**. Existing **Available** or unset values become **In interview** after the database upgrade. Candidate job status is explicitly maintained on the candidate profile; creating or deleting a job does not silently overwrite it.

**Assets:** admins manage their own team's brokers and laptops; super admins manage all teams. Other members cannot open the page or its API. Add a broker with a name and location, then add personal laptops on the left and company laptops on the right. Personal laptops can be assigned to a member or candidate from the broker's team. If a company laptop has not been provided, select an optional **Job** in the personal laptop form. The company and role appear inside that personal laptop's card as a **Direct job**, labeled **No company laptop**. Direct jobs appear only on the personal side. Select **No direct job** to remove that link. Company laptops require a job from the same team and show its company name and role. Each company laptop can connect to one personal laptop at the same broker; a personal laptop can connect to several company laptops. Connecting a company laptop for the selected job replaces the inline direct-job link with the company-laptop connection. Lines between the columns show connections between actual personal and company laptops. Edit buttons support reassignment and deletion. Disconnect company laptops before deleting a connected personal laptop, and remove all laptops before deleting their broker. A job linked to any laptop cannot be deleted until that laptop is unlinked, reassigned, or removed.

**Laptop payment reminders:** On Assets, admins and super admins see company laptop payments due today or in the next two days. Each laptop's optional **Setup date** sets its first due date and monthly payment day. If that day does not exist in a month, payment is due on the last day of that month; the original day resumes in later months. Past due dates and laptops without a setup date are hidden from reminders. The list updates at midnight in the account's timezone, stays visible when searching brokers, and opens the laptop's details when its name is selected. Super admins handle the payments.

Use **Upload job image** in the add/edit form to preview, replace, or remove a job's image. The original image is stored with the job and displayed beside the company name. Job images use the same uploads as avatars and candidate photos, without an application-imposed size cap or image-format allowlist. Existing jobs keep their company initial until an image is added.

- **Weekly:** every 7 calendar days from a first/reference payday. Choose **Weekly** in the job's pay schedule and enter the reference date to preview the next payday and include it in reminders.
- **Semi-monthly:** two fixed days of each month, such as 15 and 31.
- **Bi-weekly:** every 14 calendar days from a reference payday.
- **Monthly:** one fixed day each month.
- Day 31 falls on the last day of shorter months. A next payday never precedes the job's start date. Calendar dates do not shift with daylight saving. Pay dates are inclusive of today and do not adjust for bank holidays.

Overview and Jobs highlight **overdue paydays, today, and the next payday within 7 days** for active jobs, using the same reminder list. Payment tracking starts on **November 16, 2026 (Monday)**. Earlier payments are assumed received. This starting date is saved with each job and remains fixed, so an unconfirmed payment from this week carries into later weeks until it is resolved. Unconfirmed paydays on or after the later of the job's start date and the payment tracking start date remain visible as **Payment overdue** until a super admin confirms them; rejecting a payment keeps it visible as **Payment rejected**. Rejected payments appear first, followed by dates closest to today, so yesterday's payment is visible ahead of older unpaid history. All unconfirmed reminders from the tracking start date onward remain in the scrolling list. Job rows show the most recent unresolved due date and its status separately from the next scheduled date. Missed payments remain listed alongside the upcoming payday, including after reloads and later pay cycles. Profile names appear as badges after **Profile:**. Overdue payments and **Payment today** use a red badge and red shading on the reminder and job row; **Payment tomorrow** uses lighter red. Reminders and confirmed payments follow the page's current filters. Today is based on your selected timezone (or device timezone by default); dates and reminders update automatically after midnight.

Use **Confirmed** to record that a payday's payment was processed. That dated payment moves to the green **Confirmed payments** section for the day it was confirmed, showing who recorded it and when. It disappears after midnight in your selected timezone, even when confirmed before or after its payday. The confirmation stays saved, and the next unpaid payday appears in the schedule. Use **Rejected** to record a failed payment: it stays at the top of the reminder list with stronger red shading, including after its due date or a schedule change. Select **Confirmed** when a rejected payment is resolved. **Mark rejected** in the confirmed section corrects an accidental confirmation. These actions record payment outcomes; they do not transfer funds.

Only **super admins** can confirm, reject, or correct a payment outcome. Users and admins can view reminders and payment statuses for the jobs they have access to; they cannot change payment outcomes, including through the API. Decisions are stored in PostgreSQL for each job and payday, so confirming one week does not confirm future payments. They survive reloads and reject conflicting updates from stale pages. Jobs marked **In Background check** or **Ended** do not generate new upcoming reminders; existing rejected payments remain visible until resolved. Deleting a job also deletes its payment records.

Candidate and job tables support search, filters, and CSV export. Account settings allow name and password changes after verifying the current password. There is no email invitation service: admins create accounts and provide credentials through their own secure channel.

## Profiles, bids, and analytics

To remove an unused duplicate, select the trash icon beside its profile or open its details and choose **Delete profile**, then confirm. Users can delete their own profiles, admins can delete profiles within their team, and super admins can delete profiles across all teams. Profiles with saved bids, interviews (including cancelled rounds), or jobs cannot be deleted; set their status to **Deprecated** to preserve that history.

The Profiles page groups profiles beneath their owners in an expandable tree. **Current profiles** shows only profiles with Active, Linkedin issue, or Phone issue status; the separate **Other** tab shows Deprecated, Hired, and any older custom statuses in the same tree. Each tab shows its count and supports search and owner/admin filters. Each owner shows a profile count; expand or collapse one owner or all owners together. Profile rows retain status, Origin DL, Hired, bidder use, job counts, and editing. Interview counts are shown in the date-filtered **Bid & interview counts** report on Bids. Search and filters show matching branches and open them automatically. Select a profile name to open its details.

Set **Uses bidder** to Yes or No on each profile. Existing profiles default to No. Bids shows each profile's bidder badge and separate daily totals for **Uses bidder** and **No bidder**. Use **Filter by bidder use** to focus on either group in daily entry and the date-range report. Reports use each profile's current setting, so changing this setting reclassifies its past activity without changing the recorded bids or interviews.

Calendar Week and Month events show the selected profile name, with a link in interview details; Agenda and the daily list also link directly to it. Use **Filter by profile** in Calendar or **View calendar** on a profile to see its interviews. New interviews opened from a profile calendar preselect that profile and its owner. Calendar detail reports retain the profile filter. For an existing interview without a profile, open its details and choose **Link a profile**.

**Profiles** stores multiple profiles for each admin or user, with name, address, date of birth, Origin DL (Yes/No), note, status, and Hired (Yes/No). Status is selected from Active, Deprecated, Hired, Linkedin issue, and Phone issue. An older custom status stays visible until the profile is edited, when one of these options must be selected. Users manage their own profiles, admins manage their team's profiles, and super admins can manage all teams. These profiles are separate from the shared candidate directory and account settings.

Select the owner's **Profile name** when adding or editing a job or interview. Job names and calendar detail links open the profile page, where its details, interview links, linked jobs, and date-filtered analytics are available. Renaming a profile updates its displayed name everywhere. Existing nonempty job profile names become saved profiles during migration, grouped by owner and trimmed name. Existing interviews remain unassigned until edited; analytics explicitly reports their excluded count. Interview opportunities are grouped by owner, profile, company, and role so separate profiles never merge into the same opportunity.

**Bids** opens on today's counts in the account's timezone. Admins and users see **Today's bids** only for profiles assigned directly to them, in an expandable owner tree. Team members' profiles do not appear in daily entry. Expand or collapse individual owners or all owners together. Owner headers show profile counts and bid totals; each branch shows the profile's status and a prominent **Uses bidder** or **No bidder** badge beside its name. Positive bid counts are green, and zero is red. The entry status badge shows **Entered** for saved counts and **0** when no entry has been recorded. Profiles without an entry display **0**, with **Add bids** available to their owner until a count is saved. Click **+ Add bids** to enter the number of bids submitted for that profile that day. Each profile has one saved total per date; **Edit** replaces the total and accepts zero for corrections. The date picker supports past dates, and **Today** returns to the current day. Concurrent edits show a conflict rather than silently replacing someone else's count. Profiles with other statuses retain their historical bids and analytics, but cannot accept bid changes until reactivated.

Only the profile's owner can add or edit its bids. Admins can enter bids for their own active profiles and review their team's counts in **Bid & interview counts**. Owner and admin filters apply to that report, never to the daily-entry list. The daily-entry API returns only the signed-in admin's or user's profiles; super admins receive no daily entries. Bid writes enforce the same ownership rule. On Bids, super admins see profiles owned by all admins and users across all teams, without the daily-entry section. The report's profile counts, bid totals, and interview totals use that same scope, with admin, owner, bidder-use, and date filters available.

**Bid payments:** A super admin selects one active admin or user under **Members → Finance member**. This designation adds financial access without changing the member's existing role or team. Only super admins can edit or delete the selected member's account or reset their password; the member can still change their own password in Settings. Replacing or clearing the selection revokes the previous member's financial access; existing sessions recheck permissions on every API request and refresh their navigation when the window regains focus.

Admins and users submit **Request bid payment** on their **Financial** page, entering their amount, currency, wallet network, wallet address, and reason. **+ Add member** adds another active teammate and their amount to the same request. The total is calculated exactly from all amounts. Their signed-in name and email identify the requester. **My bid payment requests** shows requests submitted by the member or including that member, with their share and the processing status. Requesters can edit their own pending requests, including member amounts, or remove them after confirmation. Processed and denied requests cannot be edited or removed. Requests remain pending if no finance member has been selected.

Only the selected finance member sees **Bid payment reminders** on **Financial** across all teams. A combined request appears once, with a member-by-member breakdown in its details. After sending the total externally, finance clicks **Process**, optionally enters a transaction hash/reference, and confirms that it was sent. This records the payment; it does not transfer funds. Processing creates one database transaction per included member, with their amount and a shared request and payment reference. The requester remains identified on every record. Finance can also choose **Reject**, which requires a note explaining the denial. The reminders and their API are restricted to the selected finance member. Super admins retain access to transaction history. Either decision removes the request from reminders; only processed requests create payment transactions. All member transactions and notifications are saved together, with retry and concurrency protection against duplicate, partial, or conflicting outcomes.

The notification bell appears immediately before the user avatar in the header, with an unread count. Each included member receives a notification with their amount when the payment is **Processed** or **Denied**, including the finance member's rejection note for a denial. The decision and note also remain in **My bid payment requests**. Notifications and read status survive reloads and sign-ins. Opening a notification marks it as read and opens Financial; **Mark all as read** clears the member's unread count. Members can only read or mark their own notifications. The bell checks for updates every 15 seconds while visible and when returning to the app.

**Financial** appears in every member's sidebar. Admins and users see their own payment requests and status. Admins also see searchable **Group payment history** for themselves and members currently assigned to their group. This includes each member's processed payment amount, currency/network, reason, wallet, processor, processing time, reference, and record ID. Combined payments show a separate record per member, and the API restricts all amounts and member breakdowns to the admin's group. Super admins and the selected finance member retain transaction history across all groups. Other members cannot access the transaction-history API. Request and processor names are saved with the transaction history, so later account changes do not rewrite it. Payment amounts retain up to 18 decimal places. Pending queues, personal request status, and transaction history refresh every 30 seconds while visible and when returning to the window. Apply the committed migration with `npm run db:deploy` and restart the server after upgrading; `npm start` also applies migrations.

**Bid & interview counts** defaults to yesterday and charts members on the horizontal axis with counts on the vertical axis. Each member has a blue bid bar split into **Own bids** and **Bidder's bids**, and a red interview bar split into **Self interviews** and **Candidate interviews**. Interview bars default to **20x height** for readability; **Interview bar scale** offers 1x, 10x, and 20x and stays selected when dates or filters change. The scale is labeled beside the chart, while bar labels, totals, and percentages retain actual counts. Segment percentages use that member's total for the corresponding bar. Select or focus a member to see all four counts and percentages, including small segments and zero totals. Bid sources use each profile's current bidder setting; interview sources use the recorded handler. The **Start date** and **End date** include both dates, with **Yesterday**, **This week**, **Last week**, and **This month** shortcuts. This range is separate from **Bid date**. Each non-cancelled interview round counts by its scheduled start date in the selected timezone; future interviews count only within the selected range. The chart includes linked, non-deprecated profiles within the existing access and report filters.

**Overview** switches between **Interviews by user** and **Bids by user** in the same team-grouped tiles. Super admins see all teams, admins see themselves and their team, and users see themselves. Each tile displays the user's saved avatar, falling back to initials when none is set. **Today / This week / This month** applies to both views and their summary cards, covering today, Monday–Sunday, or the full calendar month. Bids use entered calendar dates across all of the user's profiles. Interviews use scheduled dates in the viewer's timezone; interviews without a profile also count, and cancelled interviews are excluded. Teams and users sort by the selected count, highest first. Active admins and users remain visible with zero counts; other accounts appear if they have activity in the selected dates. Counts are green above zero and red at zero. Admin/user filters apply to the tiles and summary cards, and the current date advances automatically at midnight. Payment reminders remain below the activity tiles.

The Bids page, each profile page, and the super admin's **Analytics** page retain profile reports with date ranges and bidder-use filters. **Analytics** groups user tiles by team; each tile lists the user's profiles with bid counts, interview counts, and the rate in bids per interview. Teams and users are sorted by interview count, highest first. Profiles within each user's table are sorted by rate, lowest first, with profiles without interviews last. User, team, and overall rates use combined counts, with a dash when there are no interviews. The super admin's **Analytics** and **Bids** pages can filter across all admins and owners. Other roles keep their usual access limits. Weeks start Monday, and both selected dates are included.

Bid counts use the entered calendar date. Interviews use their scheduled start date in the viewer's selected timezone; cancelled interviews are excluded, while scheduled, completed, and failed interviews count. Each interview round counts once. **Scheduling rate** is interviews divided by bids, multiplied by 100; **Bids / interview** is bids divided by interviews. These compare activity in the selected period and are not attribution to a particular bid, so rates may exceed 100%. A dash indicates a zero denominator. Changing profile status or hired status does not erase history.

## Optional demo data

Demo data is never loaded automatically. To populate a new, empty development database with fictional candidates, two admin teams, interviews, and jobs, run this before the first server startup or `db:setup`:

```powershell
$env:DEMO_PASSWORD = 'choose-your-own-private-demo-password'
npm run db:demo
```

Sign in as `superadmin@workspace.local` with the password you chose. Other demo accounts: `maya@workspace.local` and `oliver@workspace.local` (admins), `nora@workspace.local`, `eli@workspace.local`, `sofia@workspace.local`, and `james@workspace.local` (users). All use your chosen demo password. The seed refuses a nonempty database and refuses production mode.

## Verification

```powershell
npm run build
npm test
```

`npm test` runs pay-date tests. With `TEST_DATABASE_URL` set to a separate database named **workspace_test**, it also runs API integration tests and, after a build, browser workflows. Integration tests and browser checks create their own unique schemas, deploy the real Prisma migration history into them, and drop only those schemas afterward. They do not modify `workspace` or other test schemas. The test database account must be able to create schemas in `workspace_test`.

Browser checks use installed Chrome or Edge on Windows. Set `BROWSER_PATH` for a different executable; on other platforms install Playwright Chromium (`npx playwright install chromium`). The suite exercises the provisioned super admin login, admin and user registration approvals, candidate creation/editing, same-team candidate selection, admin/user calendar links, placements and pay schedules, direct user creation, session persistence, and mobile layouts. Screenshots are saved under `.tmp/browser/`.

```powershell
npm run test:integration
npm run test:browser
npm run typecheck
```

## Production

```sh
npm ci --include=dev
npm run build
npm start
```

Deploy the Node server and PostgreSQL together or use managed PostgreSQL. The server serves the compiled frontend and `/api` from the same origin. Configure `DATABASE_URL`, `SESSION_SECRET`, `NODE_ENV=production`, and an HTTPS `APP_ORIGIN` in your host's environment. Set `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` to provision the first super admin in production. These never overwrite an existing account. Do not set `NODE_ENV=development` in `.env`, because Vite builds should use production React.

The Prisma CLI is a development dependency needed by the migration step, so include development dependencies when building and using this startup command. If your deployment runs the compiled Node entry point directly, run `npm run db:deploy` in the release step first.

The server listens on loopback by default. Set `HOST=0.0.0.0` on container hosting that requires it. Terminate HTTPS at a reverse proxy; set `TRUST_PROXY=1` only when exactly one trusted proxy sits in front of the server. Production session cookies require HTTPS. Use `DATABASE_SSL=true` only when your database requires TLS; certificate verification remains enabled. Provider-supplied `sslmode` connection options can also be used.

Back up the PostgreSQL database, including candidate photos. Keep `.env` and `.local/` private. No code deployment or external publication is performed by local setup.

## Layout

```text
src/                  React pages, forms, styling, and API client
server/app.ts         Authentication, authorization, and CRUD API
server/bootstrap.ts   Server-side provisioning of the initial super admin
server/data.ts        Tenant-scoped queries and ownership checks
prisma/schema.prisma  PostgreSQL models and relations
prisma/migrations/    Versioned SQL migrations, including the existing Workspace baseline
prisma.config.ts      Prisma connection and super admin seed configuration
server/validation.ts  Validated request schemas
shared/               Types, status labels, and pay-date calculations
tests/                Payroll, API, and browser verification
scripts/              Browser verification helpers
```
