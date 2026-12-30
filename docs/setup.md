# Setup

One-time setup for the person who runs Team Music Room. Do the steps in order.

The extension ID is `filpafmlpjhcaehfpjaamnmmnngmdgkn` on every computer.

## 1. Connect Supabase to GitHub

Do this before merging the first pull request. Supabase applies database changes
only when something is merged to `main` after the connection exists.

1. Open Supabase > Project Settings > Integrations > GitHub.
2. Authorize GitHub and choose this repo.
3. Set the working directory to `.`
4. Turn on **Deploy to production**, with `main` as the production branch.
5. Leave **Automatic branching** off. It needs a paid plan.

Then merge the pull request. Under Database > Migrations you should see three
migrations.

## 2. Create the Google login client

In [Google Cloud](https://console.cloud.google.com/auth/overview), create or choose a project.

1. **Audience:** choose Internal if everyone is in your Google Workspace.
   Otherwise choose External, then publish the app.
2. **Data access:** only `openid`, `email` and `profile` are needed.
3. **Clients > Create client:** choose **Web application**, not Chrome Extension,
   so the exact redirect address can be registered.
4. Under **Authorized redirect URIs**, add this address, including the last slash:

   ```
   https://filpafmlpjhcaehfpjaamnmmnngmdgkn.chromiumapp.org/
   ```

5. Put the client ID in `googleClientId` in `extension/backend.config.json`. It is
   not a secret. The client secret is not needed by the extension: never commit it.

## 3. Turn on Google login in Supabase

1. Authentication > Sign In / Providers > **Google**: enable it and add the client ID
   under Client IDs. Leave **Skip nonce check** off.
2. In the same list, turn **Email** off. The database refuses password accounts
   anyway, but this closes the door properly.
3. Authentication > Hooks > **Before User Created**: choose Postgres, schema `public`,
   function `before_user_created`. If the hook is not offered on your plan, skip this.
   The database enforces the same rule by itself.
4. Realtime > Settings: turn **Allow public access** off. All our channels are private.

## 4. Approve people

In Supabase > SQL Editor. A company domain lets in everyone who has an address there:

```sql
insert into public.allowed_signups (entry) values ('company.com');
```

A single address lets in one person. Use it for personal Gmail accounts:

```sql
insert into public.allowed_signups (entry) values ('name@gmail.com');
```

To lock someone out, delete their entry. If they got in through a domain, ban or
delete them under Authentication > Users. Both take effect at their next action.

## 5. Install the extension

```
cd extension
npm ci
npm run build
```

In Chrome, open `chrome://extensions`, turn on **Developer mode**, choose
**Load unpacked** and select `extension/dist`.

## Moving to another backend

Create a new Supabase project, repeat steps 1, 3 and 4, and change
`extension/backend.config.json`. Nothing else holds the address.
