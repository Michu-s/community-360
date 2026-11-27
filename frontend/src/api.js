function resolveApiUrl() {
  const raw = (import.meta.env.VITE_API_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
  if (!raw) return 'http://localhost:3000';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('localhost') || raw.startsWith('127.0.0.1')) return `http://${raw}`;
  return `https://${raw}`;
}

export const API_URL = resolveApiUrl();

export async function apiFetch(path, { token, method = 'GET', body, onUnauthorized } = {}) {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new Error(`No se pudo conectar con el servidor backend en ${API_URL}. Verifica VITE_API_URL y que el backend esté activo.`);
  }

  if (res.status === 204) {
    return null;
  }

  let data = null;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await res.json().catch(() => null);
  } else {
    const text = await res.text().catch(() => '');
    data = text ? { error: text } : null;
  }

  if (res.status === 401) {
    if (onUnauthorized) onUnauthorized();
    throw new Error(data?.error || 'Sesión expirada o credenciales inválidas.');
  }

  if (!res.ok) {
    throw new Error(data?.error || `Error HTTP ${res.status}`);
  }

  return data;
}
