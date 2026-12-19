# PANDAOX Admin Panel (Vercel-Ready)

Standalone administration dashboard for monitoring and managing the **PANDAOX** platform (users, storage usage, daily conversation limits, billing plans, payments, Resume Builder controls, and the Smart Career Path Knowledge Advisor).

## Local Preview

```bash
# 1. Start the main PANDAOX backend on port 5500 (from the parent folder)
# 2. Serve admin-panel on port 5501
cd admin-panel
python3 -m http.server 5501 --bind 127.0.0.1
```

Open `http://127.0.0.1:5501/` and sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD` from the backend `.env`.

## Deploy to Vercel

1. Push the `admin-panel/` folder to GitHub (either as its own repo, or set **Root Directory** to `admin-panel` in your Vercel project settings).
2. In Vercel → **Add New Project**:
   - **Framework Preset:** `Other`
   - **Root Directory:** `admin-panel` (if deploying from the same repo)
   - **Build Command:** `node build.js` *(auto-read from `vercel.json`)*
   - **Output Directory:** `.`
3. Add these **Environment Variables** in Vercel (no secrets!):
   | Key | Value |
   | --- | --- |
   | `API_BASE_URL` | `https://aiagent-is2z.onrender.com` |
   | `PUBLIC_APP_URL` | `https://aiagent-is2z.onrender.com` |
4. Ensure your Render backend (`https://aiagent-is2z.onrender.com`) has these **Environment Variables**:
   | Key | Value |
   | --- | --- |
   | `ADMIN_EMAIL` | `panda` |
   | `ADMIN_PASSWORD` | Your admin password |
   | `CORS_ORIGINS` | `*` *(or your exact Vercel URL `https://<your-admin>.vercel.app`)* |
   | `APP_TZ_OFFSET_MINUTES` | `330` *(12:00 AM IST daily reset)* |
