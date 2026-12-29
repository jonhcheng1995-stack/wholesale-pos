(function (global) {
  const TOKEN_KEY = 'wholesale_pos_token';
  let onUnauthorizedCallback = null;

  function getToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || '';
    } catch {
      return '';
    }
  }

  function setToken(token) {
    try {
      if (token) {
        localStorage.setItem(TOKEN_KEY, token);
      } else {
        localStorage.removeItem(TOKEN_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }

  function setOnUnauthorized(fn) {
    onUnauthorizedCallback = fn;
  }

  async function request(path, options = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    const token = getToken();
    if (token && !options.skipAuth) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (res.status === 401 && !options.skipAuth) {
      setToken('');
      if (typeof onUnauthorizedCallback === 'function') {
        onUnauthorizedCallback(data?.error || '登录已失效，请重新登录');
      }
      throw new Error(data?.error || '未授权访问');
    }

    if (!res.ok) {
      throw new Error(data?.error || `请求失败 (${res.status})`);
    }

    return data;
  }

  global.POSApi = {
    getToken,
    setToken,
    setOnUnauthorized,
    login: (password) =>
      request('/api/auth/login', {
        method: 'POST',
        body: { password },
        skipAuth: true,
      }),
    me: () => request('/api/auth/me'),
    getProducts: (q = '') =>
      request(`/api/products${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    createProduct: (payload) =>
      request('/api/products', { method: 'POST', body: payload }),
    updateProduct: (id, payload) =>
      request(`/api/products/${id}`, { method: 'PUT', body: payload }),
    deleteProduct: (id) =>
      request(`/api/products/${id}`, { method: 'DELETE' }),
    getCustomers: (q = '') =>
      request(`/api/customers${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    createCustomer: (payload) =>
      request('/api/customers', { method: 'POST', body: payload }),
    updateCustomer: (id, payload) =>
      request(`/api/customers/${id}`, { method: 'PUT', body: payload }),
    deleteCustomer: (id) =>
      request(`/api/customers/${id}`, { method: 'DELETE' }),
    getOrders: (q = '') =>
      request(`/api/orders${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    getOrder: (idOrNo) => request(`/api/orders/${encodeURIComponent(idOrNo)}`),
    createOrder: (payload) =>
      request('/api/orders', { method: 'POST', body: payload }),
    deleteOrder: (id) =>
      request(`/api/orders/${id}`, { method: 'DELETE' }),
  };
})(window);
