import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export function getConfig(overrides = {}) {
  const port = Number(overrides.port ?? process.env.PORT ?? 5000);
  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const razorpayKeyId = (overrides.razorpayKeyId ?? process.env.RAZORPAY_KEY_ID ?? '').trim();
  const razorpayKeySecret = (overrides.razorpayKeySecret ?? process.env.RAZORPAY_KEY_SECRET ?? '').trim();
  const rawRazorpayWebhookSecret = (
    overrides.razorpayWebhookSecret ??
    process.env.RAZORPAY_WEBHOOK_SECRET ??
    ''
  ).trim();
  const razorpayWebhookSecret =
    rawRazorpayWebhookSecret === 'your_razorpay_webhook_secret_here'
      ? ''
      : rawRazorpayWebhookSecret;
  const razorpayApiBaseUrl = (
    overrides.razorpayApiBaseUrl ??
    process.env.RAZORPAY_API_BASE_URL ??
    'https://api.razorpay.com/v1'
  ).replace(/\/+$/, '');

  const rawOrigins =
    overrides.allowedOrigins ??
    process.env.ALLOWED_ORIGINS ??
    'http://localhost:3000,http://localhost:5173,https://anna748842.github.io';

  const allowedOrigins = Array.isArray(rawOrigins)
    ? rawOrigins.map((origin) => String(origin).trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean)
    : rawOrigins
        .split(',')
        .map((origin) => origin.trim().toLowerCase().replace(/\/+$/, ''))
        .filter(Boolean);

  const firebaseProjectId = (
    overrides.firebaseProjectId ??
    process.env.FIREBASE_PROJECT_ID ??
    'prefab-gizmo-1pthm'
  ).trim();
  const firebaseDatabaseId = (
    overrides.firebaseDatabaseId ??
    process.env.FIREBASE_DATABASE_ID ??
    'ai-studio-5956e0bf-1564-40e3-9b77-ddc31a100a91'
  ).trim();
  const firebaseApiKey = (overrides.firebaseApiKey ?? process.env.FIREBASE_API_KEY ?? '').trim();

  const isTestMode = razorpayKeyId.startsWith('rzp_test_');
  const isConfigured = Boolean(
    razorpayKeyId &&
      razorpayKeySecret &&
      !razorpayKeyId.includes('your_key_id_here') &&
      !razorpayKeySecret.includes('your_razorpay_key_secret_here')
  );

  return {
    port,
    nodeEnv,
    razorpayKeyId,
    razorpayKeySecret,
    razorpayWebhookSecret,
    razorpayApiBaseUrl,
    allowedOrigins,
    firebaseProjectId,
    firebaseDatabaseId,
    firebaseApiKey,
    isTestMode,
    isConfigured
  };
}
