import { getCustomerToken } from './api';

export function trackCustomerActivity({ category = 'shopping', action_type, summary, customer = null, metadata = {} }) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    const token = getCustomerToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    fetch('/api/activity/track', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        category,
        action_type,
        summary,
        customer_name: customer?.full_name || '',
        customer_phone: customer?.phone || '',
        metadata,
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // non-blocking
  }
}
