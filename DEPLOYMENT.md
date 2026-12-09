# Hunar-Setu — Razorpay UPI Payment & Deployment Guide

Hunar-Setu runs with a split deployment:
- **Frontend (Static React + Vite):** GitHub Pages (`https://Anna748842.github.io/Hunar-Setu/`)
- **Backend (Secure Node.js + Express):** Render (recommended via included `render.yaml`), Railway, or Fly.io

All Razorpay secret keys (`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) stay strictly on the backend.

---

## 1. Local Testing in Razorpay Test Mode

1. **Get Razorpay Test Keys**
   - Log into the [Razorpay Dashboard](https://dashboard.razorpay.com/).
   - Switch the toggle at the top to **Test Mode**.
   - Go to **Account & Settings → API Keys → Generate Test Key** and copy `Key ID` (`rzp_test_...`) and `Key Secret`.

2. **Configure Backend Environment**
   ```bash
   cd backend
   cp .env.example .env
   ```
   Fill in `backend/.env`:
   ```env
   PORT=5000
   NODE_ENV=development
   RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxxxx
   RAZORPAY_KEY_SECRET=xxxxxxxxxxxxxxxxxxxx
   RAZORPAY_WEBHOOK_SECRET=your_local_webhook_secret
   ALLOWED_ORIGINS=http://localhost:3000,http://localhost:5173,https://anna748842.github.io
   ```

3. **Start Backend & Frontend**
   - Terminal 1 (Backend):
     ```bash
     cd backend
     npm install
     npm run dev
     ```
   - Terminal 2 (Frontend):
     ```bash
     npm install
     npm run dev
     ```
   - Open `http://localhost:3000`, enter the **Buyer Marketplace**, click any product → **Buy Now** → adjust quantity/tip → click **Pay Now**.
   - In Razorpay Test Checkout, select **UPI**:
     - Test Success UPI ID: `success@razorpay`
     - Test Failure UPI ID: `failure@razorpay`

---

## 2. Deploy the Backend (Render)

1. Push your updated repository to GitHub.
2. Go to [Render](https://dashboard.render.com/) → **New + → Blueprint** (or **Web Service**) and connect your GitHub repository.
   - Render automatically detects `render.yaml` (`rootDir: backend`, `buildCommand: npm install`, `startCommand: npm start`).
3. Set these **Environment Variables** in Render:
   - `RAZORPAY_KEY_ID` = `rzp_test_...` (replace with `rzp_live_...` when going live)
   - `RAZORPAY_KEY_SECRET` = your Razorpay secret key
   - `RAZORPAY_WEBHOOK_SECRET` = a strong random secret you also paste into Razorpay Webhooks
   - `ALLOWED_ORIGINS` = `https://anna748842.github.io` (lowercase origin without trailing slash)
4. Deploy and verify `https://<your-render-service>.onrender.com/api/health` returns:
   ```json
   { "ok": true, "mode": "test", "razorpayConfigured": true, "webhookConfigured": true }
   ```

*(Alternative platforms: On Railway or Fly.io, set the root directory to `backend`, start command to `npm start`, and configure the same environment variables.)*

---

## 3. Configure Razorpay Webhooks

1. In Razorpay Dashboard (**Test Mode** first), go to **Account & Settings → Webhooks → + Add New Webhook**.
2. **Webhook URL:** `https://<your-render-service>.onrender.com/api/payments/webhook`
3. **Secret:** Exact value of `RAZORPAY_WEBHOOK_SECRET` set on Render.
4. **Active Events to enable:**
   - `payment.captured`
   - `payment.authorized`
   - `payment.failed`
   - `order.paid`
5. Save the webhook.

---

## 4. Deploy the Frontend from `main`

GitHub Actions builds the Vite app from `main` and deploys the `dist` artifact to GitHub Pages.

1. In GitHub, open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**. This replaces the old `gh-pages` branch source.
2. In **Settings → Secrets and variables → Actions → Variables**, add `VITE_API_BASE_URL` with the public HTTPS base URL of the deployed backend, for example `https://<your-render-service>.onrender.com`. Do not include an API path or a trailing slash.
3. Push to `main` or run **Actions → Deploy GitHub Pages → Run workflow**. The workflow type-checks and builds the app before deploying it.
4. Open `https://Anna748842.github.io/Hunar-Setu/` and run a complete end-to-end UPI test purchase (`success@razorpay` and `failure@razorpay`), then verify the order status updates in **Admin Portal → Buyer Orders**.

---

## 5. Switching from Test Mode to Live Mode

1. Complete Razorpay KYC & UPI activation in your Razorpay Dashboard.
2. Switch Dashboard to **Live Mode**, generate Live API Keys (`rzp_live_...`), and add your Live Webhook pointing to `/api/payments/webhook`.
3. Update `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` on Render.
4. No frontend rebuild is required when switching keys—the backend automatically serves the active `keyId` and verifies signatures against the active secret.
