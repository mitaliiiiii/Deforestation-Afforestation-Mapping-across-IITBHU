import { useEffect, useState } from 'react';
import axios from 'axios';

export const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:8000';
const http = axios.create({ baseURL: API_BASE });
const get = (url, params) => http.get(url, { params }).then((r) => r.data);

export const getMeta = () => get('/api/meta');
export const getGeometry = (area) => get(`/api/areas/${area}/geometry`);
export const getAnalysis = (area, start, end) => get(`/api/areas/${area}/analysis`, { start, end });
export const getTiles = (area, start, end) => get(`/api/areas/${area}/tiles`, { start, end });
export const getAccuracy = (area) => get(`/api/areas/${area}/accuracy`);
export const getTimeseries = (area) => get(`/api/areas/${area}/timeseries`);

export function errorMessage(err) {
  if (err?.response?.data?.detail) return String(err.response.data.detail);
  if (err?.request && !err.response) {
    return `Cannot reach the backend at ${API_BASE}. Start it with: cd backend; .venv\\Scripts\\python -m uvicorn main:app --port 8000`;
  }
  return err?.message || String(err);
}

/** Fetch on mount / when deps change; ignores responses from stale requests. */
export function useApi(fetcher, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  useEffect(() => {
    let active = true;
    setState({ data: null, error: null, loading: true });
    fetcher()
      .then((data) => active && setState({ data, error: null, loading: false }))
      .catch((err) => active && setState({ data: null, error: errorMessage(err), loading: false }));
    return () => { active = false; };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
