# Savtech Desk: one online app for everyone

One website, one personal login per person. Inside it:
- **Field Ops** (purchase orders, contracts, visits, invoices, challans, payments, GST)
- **Service Reports** (reports, visits and tasks, PO upload, dashboard)
- **Spares Price Desk** (everyone except engineers)

What happens by itself, once it is set up:
- A change made on one computer or phone shows on everyone else's screen within a few seconds. Nobody presses "sync".
- Assign a visit or task to an engineer and their phone or tablet gets a notification at once.
- Every morning at 8:00 AM each engineer gets one notification listing what is due today and what is overdue.
- New versions of the app reach every device by themselves.
- The app opens even with a weak or no connection, and shares the work when the connection returns.

Who sees what (the server enforces this, not just the screens):

| Role | Service Reports (with Visits & tasks) | Field Ops | Spares Price Desk |
|---|---|---|---|
| Owner | everything | everything, and the only one who can change roles | yes |
| Site in-charge | everything | everything | yes |
| Finance | everything | everything | yes |
| Engineer | yes (reports, visits and tasks) | own visits, check-in and reports only (no invoices, payments or GST) | no |

You need about 30 minutes, once. Everything below is clicking and pasting.

---

## Step 1. Create the database (Supabase)
1. Go to **supabase.com**, create a free account, and press **New project**.
2. Name: `Savtech Desk`. Region: **Mumbai (ap-south-1)**. Set a database password and save it somewhere safe.
3. Wait about two minutes until the project is ready.

## Step 2. Load the rules
1. In Supabase, open **SQL Editor**, then **New query**.
2. Open the file `2-database/1_schema.sql`, copy everything, paste it, press **Run**. It should say success.
3. Optional, to bring in your existing price list: do the same with `2-database/2_optional_load_my_price_data.sql`. Keep that file private: it holds your prices.

## Step 3. Close the door to strangers
1. Open **Authentication**, then **Sign In / Providers** (it may be called **Settings**).
2. Turn **OFF** "Allow new users to sign up". This matters: it means only people you add can ever have a login.

## Step 4. Add people
1. **Authentication**, then **Users**, then **Add user**, then **Create new user**.
2. Type the email and a password. Tick **Auto Confirm User**. Press create.
3. **Create your own login first. The first login becomes the Owner.** Then add each engineer and office person.
4. Names: a person's name is the first part of their email by default. To set a proper name, run this in the SQL Editor (change the two values):
   `update public.profiles set name = 'Ravi Kumar' where id = (select id from auth.users where email = 'ravi@savtech.in');`
5. Roles: only the Owner can change roles. The Owner opens **Field Ops, then Engineers / Users** and picks each person's role from the list.
6. To remove someone: set `active` to false in **Table Editor, then profiles**, or delete the user in Authentication.

## Step 5. Connect the website to the database
1. In Supabase open **Project Settings, then API**.
2. Copy the **Project URL** and the key labelled **anon public**. Never use the `service_role` key.
3. Open `1-website-upload-this-folder/config.js` in Notepad. Replace the two PASTE lines. Save.

## Step 6. Put the website online
1. Go to **netlify.com**, create a free account, then **Add new site, then Deploy manually**.
2. Drag the whole `1-website-upload-this-folder` folder onto the page. Wait a few seconds.
3. Netlify gives you an address such as `something.netlify.app`. That is your app. You can rename it or attach your own domain (for example `desk.savtech.in`) in Netlify's Domain settings.
4. Back in Supabase, **Authentication, then URL Configuration**: set **Site URL** to that address (this makes the "Forgot password" email link work).

## Step 7. Phone notifications and AI photo reading
Skip this step and everything else still works; you just get no notifications and no photo reading.
1. In Supabase open **Edge Functions**, then **Create a new function**. Name it exactly `ai`. Paste the contents of `3-server-functions/ai.ts`. Deploy. In the function's settings switch **Verify JWT** to **OFF**.
2. Do the same for a function named exactly `notify`, using `3-server-functions/notify.ts`. **Verify JWT OFF** here too.
3. Open **Edge Functions, then Secrets**. Add these, copying values from `PRIVATE-keep-secret.txt`: `VAPID_PUBLIC`, `VAPID_PRIVATE`, `VAPID_SUBJECT`, `CRON_SECRET`. Add `ANTHROPIC_API_KEY` with your own key from console.anthropic.com (this is what pays for photo reading).
4. For the 8:00 AM reminder: open `2-database/3_reminders.sql`, replace `YOUR-PROJECT` with your project's address (the part before `.supabase.co`), then run it in the SQL Editor.

## Step 8. Check it works (2 minutes)
1. Open your address and sign in as yourself (the Owner). You should see three tabs.
2. Sign in as an engineer on another browser or phone. They should see only Service Reports and Field Ops, and no invoices.
3. **On each phone or tablet:** open the address, then
   - iPhone or iPad: Share, then **Add to Home Screen**, and open it from the home screen.
   - Android: menu, then **Install app** or **Add to Home screen**.

   Then press **Turn on notifications** at the top and allow it.
4. As Owner, assign a visit to that engineer (Service Reports, Visits & tasks, pick the engineer). The phone should buzz. The app also tells you if the engineer has not turned notifications on yet.

## Bringing in your old data
- **Service Reports:** in the old page press **Back up all (.json)**. In the new app use **Restore / import**. It then shares everything with the team.
- **Field Ops (old Firebase version):** in the Firebase console open Realtime Database, the three dots, **Export JSON**. In the new app: Field Ops, then Engineers / Users, then **Bring in the old Field Ops data**. Visits are matched to engineers by name, so add the logins first.
- **Spares Price Desk:** the optional file in Step 2.

## Updating the app later
Drag the changed folder onto Netlify again. Every device updates itself within about five minutes, or at once when the app is next closed and opened.

## Things to know
- **Test status:** the app was tested end to end against a stand-in for Supabase (logins, two people syncing, roles, notification logic, offline start, price desk). It has not yet run against a real Supabase project, and push delivery was not tested on a real phone. The database rules (SQL) were syntax-checked but not run on a live database. Step 8 is exactly the check for that. If anything fails, send me what you see.
- **The page code is public, the data is not.** Anyone who knows your address can download the app's page, but they cannot read or write any data without a login you created. Do not put the price seed file or the PRIVATE file in the website folder.
- **Backups:** your data lives in Supabase. Check your plan's backup and pause rules in Supabase before relying on it, and download a backup from each module now and then.
- **Photos:** report photos stay on the device that took them, and the PDF or Word report is made on that device. Only report text and data are shared.
- **iPhone/iPad notifications** only work once the app is added to the Home Screen (iOS 16.4 or newer).
- **Field Ops visits and Service Reports visits** are still two separate lists. They share the login, the people and the notifications, but a visit created in one does not appear in the other.
