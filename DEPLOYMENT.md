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

## 4. Deploy the Frontend to GitHub Pages

1. In the repository root, create `.env.production` (ignored by git via `.gitignore`) with your deployed backend URL:
   ```env
   VITE_API_BASE_URL=https://<your-render-service>.onrender.com
   ```
2. Build and deploy to GitHub Pages:
   ```bash
   npm run deploy
   ```
   (`predeploy` runs `vite build` with `base: '/Hunar-Setu/'` and `VITE_API_BASE_URL` baked in, then `gh-pages -d dist` publishes to `gh-pages`.)
3. Open `https://Anna748842.github.io/Hunar-Setu/` and run a complete end-to-end UPI test purchase (`success@razorpay` and `failure@razorpay`), then verify the order status updates in **Admin Portal → Buyer Orders**.

---

## 5. Switching from Test Mode to Live Mode

1. Complete Razorpay KYC & UPI activation in your Razorpay Dashboard.
2. Switch Dashboard to **Live Mode**, generate Live API Keys (`rzp_live_...`), and add your Live Webhook pointing to `/api/payments/webhook`.
3. Update `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` on Render.
4. No frontend rebuild is required when switching keys—the backend automatically serves the active `keyId` and verifies signatures against the active secret.
