/**
 * Lightweight Firestore REST API helper so the backend can verify product prices
 * and update order payment statuses (including async webhook updates) without requiring
 * a separate service account file.
 */

function toFirestoreValue(value) {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map(toFirestoreValue)
      }
    };
  }
  if (typeof value === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function fromFirestoreValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map(fromFirestoreValue);
  }
  if ('mapValue' in val) {
    const obj = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      obj[k] = fromFirestoreValue(v);
    }
    return obj;
  }
  return undefined;
}

function fromFirestoreDocument(doc) {
  if (!doc || !doc.fields) return null;
  const result = {};
  for (const [k, v] of Object.entries(doc.fields)) {
    result[k] = fromFirestoreValue(v);
  }
  return result;
}

export function createFirestoreSync(config) {
  const { firebaseProjectId, firebaseDatabaseId, firebaseApiKey } = config;
  const enabled = Boolean(firebaseProjectId && firebaseDatabaseId);
  const baseUrl = enabled
    ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseProjectId
      )}/databases/${encodeURIComponent(firebaseDatabaseId)}/documents`
    : '';

  function withKey(url, hasQuery = false) {
    if (!firebaseApiKey) return url;
    return `${url}${hasQuery ? '&' : '?'}key=${encodeURIComponent(firebaseApiKey)}`;
  }

  return {
    async getProduct(productId) {
      if (!enabled || !productId) return null;
      try {
        const res = await fetch(
          withKey(`${baseUrl}/products/${encodeURIComponent(productId)}`)
        );
        if (!res.ok) return null;
        const doc = await res.json();
        return fromFirestoreDocument(doc);
      } catch (err) {
        console.warn('[firestoreSync] getProduct skipped:', err.message);
        return null;
      }
    },

    async getOrder(orderId) {
      if (!enabled || !orderId) return null;
      try {
        const res = await fetch(
          withKey(`${baseUrl}/orders/${encodeURIComponent(orderId)}`)
        );
        if (!res.ok) return null;
        const doc = await res.json();
        return fromFirestoreDocument(doc);
      } catch (err) {
        console.warn('[firestoreSync] getOrder skipped:', err.message);
        return null;
      }
    },

    async patchOrder(orderId, patchFields) {
      if (!enabled || !orderId || !patchFields || Object.keys(patchFields).length === 0) {
        return false;
      }
      try {
        const cleanEntries = Object.entries(patchFields).filter(([, v]) => v !== undefined);
        if (cleanEntries.length === 0) return false;

        const params = cleanEntries
          .map(([k]) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
          .join('&');
        const url = withKey(`${baseUrl}/orders/${encodeURIComponent(orderId)}?${params}`, true);

        const fields = {};
        for (const [k, v] of cleanEntries) {
          fields[k] = toFirestoreValue(v);
        }

        const res = await fetch(url, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields })
        });
        return res.ok;
      } catch (err) {
        console.warn('[firestoreSync] patchOrder skipped:', err.message);
        return false;
      }
    }
  };
}
