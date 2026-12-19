/* API Client + Token Management + Network Error Classification */
window.StudyAPI = (() => {
  'use strict';

  const API_BASE = 'https://api.18.223.31.131.nip.io';
  const TOKEN_KEY = 'estudos_enf_token';

  let onUnauthorized = null;

  function getToken() {
    return localStorage.getItem(TOKEN_KEY) || '';
  }

  function setToken(token) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  }

  function setUnauthorizedHandler(fn) {
    onUnauthorized = fn;
  }

  class NetworkError extends Error {
    constructor(msg) {
      super(msg);
      this.name = 'NetworkError';
      this.isNetwork = true;
    }
  }

  async function request(method, path, body) {
    if (!navigator.onLine) {
      throw new NetworkError('Sem conexão com a internet.');
    }
    const headers = { 'Content-Type': 'application/json' };
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;

    let res;
    try {
      res = await fetch(API_BASE + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch (_) {
      throw new NetworkError('Não foi possível alcançar o servidor.');
    }

    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/v1/auth/session' && path !== '/v1/auth/register' && path !== '/v1/auth/password') {
      setToken('');
      if (onUnauthorized) onUnauthorized();
      throw new Error('Sua sessão expirou. Entre novamente.');
    }
    if (!res.ok) {
      throw new Error((data.error && data.error.message) || `Erro ${res.status}`);
    }
    return data;
  }

  return { API_BASE, getToken, setToken, setUnauthorizedHandler, request, NetworkError };
})();
