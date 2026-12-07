# MY CLOUD DRIVE

A production-ready cloud storage web application inspired by Google Drive, featuring TUS v1.0.0 resumable chunked uploads, folder hierarchy preservation, rich inline document/media previews, secure sharing links, 100 GB quota enforcement, and an Administrator Panel.

## Architecture

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, Lucide Icons, `tus-js-client`, `mammoth` (DOCX), `xlsx` (XLSX), `jszip` (PPTX), `dompurify`
- **Backend**: Express (`server.ts`) + Node SQLite (`node:sqlite`) + Disk Blob Storage + TUS v1.0.0 Resumable Upload Server (`/api/tus`) + Streaming ZIP (`archiver`)
- **Supabase Production Assets**:
  - `supabase/migrations/001_initial_schema.sql` — All 9 PostgreSQL tables (`profiles`, `folders`, `files`, `file_shares`, `starred_items`, `upload_sessions`, `storage_usage`, `activity_logs`, `user_settings`), indexes, and storage accounting triggers
  - `supabase/migrations/002_storage_and_rls.sql` — Row Level Security policies and private `drive-files` storage bucket policies
  - `supabase/functions/verify-share-link/index.ts` — Edge Function for password-protected & expiring share links

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure any optional keys (leave `ADMIN_BOOTSTRAP_PASSWORD` empty to claim your personal administrator account in the first-run UI):
   ```bash
   cp .env.example .env
   ```
3. Start the full-stack server on port `3000`:
   ```bash
   npm run dev
   ```
4. Build for production:
   ```bash
   npm run build
   npm start
   ```

## Supabase Setup

1. Create a new Supabase project.
2. Run `supabase/migrations/001_initial_schema.sql` and `supabase/migrations/002_storage_and_rls.sql` in the Supabase SQL Editor.
3. Configure Google Sign-In in **Supabase Authentication > Providers > Google**, and add your `APP_URL` (e.g., `http://localhost:3000` or your production URL) to **Authentication > URL Configuration > Redirect URLs** for OAuth and password recovery links.
4. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to your environment variables (or configure `VITE_GOOGLE_CLIENT_ID` for direct Google Identity Services).
5. **Storage Capacity Note**: The default application quota is `100 GB` (`107374182400` bytes). Verify your cloud storage provider subscription, bucket size limit, and monthly bandwidth allowance before offering 100 GB quotas to multi-user accounts.

## Vercel Deployment (Frontend + Direct-to-Storage Uploads)

1. Push the repository to GitHub and import it into Vercel.
2. Set build command to `npm run build` and output directory to `dist`.
3. Add environment variables in Vercel Project Settings (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_CLIENT_ID`).
4. Large files upload directly from the browser via `tus-js-client` to the storage TUS endpoint without passing through Vercel serverless functions.
