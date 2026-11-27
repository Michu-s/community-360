import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { io } from 'socket.io-client';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  AreaChart,
  Area,
  Legend
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Eye,
  EyeOff,
  FileCheck2,
  Filter,
  Flame,
  Globe,
  Home,
  Layers,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  TrendingUp,
  Users,
  Wifi,
  WifiOff,
  X
} from 'lucide-react';
import { API_URL, apiFetch } from './api';

const CHART_COLORS = ['#6366f1', '#06b6d4', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#3b82f6', '#14b8a6'];

const TIPO_LABELS = {
  mensaje: 'Mensaje',
  comentario: 'Comentario',
  reaccion: 'Reacción',
  respuesta_encuesta: 'Respuesta de Encuesta',
  rsvp_evento: 'RSVP Evento'
};

const FRANJAS_HORARIAS = ['00-03h', '04-07h', '08-11h', '12-15h', '16-19h', '20-23h'];

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-MX', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatDateShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('es-MX', {
    year: 'numeric',
    month: 'short',
    day: '2-digit'
  });
}

function SentimentBadge({ value }) {
  const num = Number(value ?? 0);
  if (num >= 0.25) {
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
        Positivo ({num.toFixed(2)})
      </span>
    );
  }
  if (num <= -0.25) {
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30">
        Negativo ({num.toFixed(2)})
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
      Neutral ({num.toFixed(2)})
    </span>
  );
}

function TipoBadge({ tipo }) {
  const styles = {
    mensaje: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    comentario: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    reaccion: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    respuesta_encuesta: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    rsvp_evento: 'bg-violet-500/15 text-violet-300 border-violet-500/30'
  };
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
        styles[tipo] || styles.mensaje
      }`}
    >
      {TIPO_LABELS[tipo] || tipo}
    </span>
  );
}

function heatColor(val, max) {
  if (!val || val <= 0) return 'rgba(15, 23, 42, 0.75)';
  const ratio = Math.min(1, Math.max(0.15, val / (max || 1)));
  return `rgba(99, 102, 241, ${(0.18 + ratio * 0.72).toFixed(2)})`;
}

export default function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem('c360_token') || '');
  const [adminUser, setAdminUser] = useState(() => sessionStorage.getItem('c360_user') || 'administrador');

  // Login State
  const [loginUser, setLoginUser] = useState('administrador');
  const [loginPass, setLoginPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Navigation & Responsive Sidebar
  const [activeSection, setActiveSection] = useState('inicio');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Health & Real-time WebSocket State
  const [redisHealth, setRedisHealth] = useState({ ok: false, redis: 'checking', redis_json: 'checking' });
  const [socketConnected, setSocketConnected] = useState(false);
  const [realtimeEvents, setRealtimeEvents] = useState([]);
  const [highlightedInteractionId, setHighlightedInteractionId] = useState(null);

  // Notifications
  const [toasts, setToasts] = useState([]);
  const pushToast = useCallback((text, type = 'success') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts(prev => [...prev, { id, text, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4500);
  }, []);

  // Main Statistics (from /api/estadisticas & Socket.IO)
  const [stats, setStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(false);

  // Users Section State (/api/usuarios)
  const [usersData, setUsersData] = useState({ total: 0, offset: 0, limit: 15, data: [] });
  const [usersLoading, setUsersLoading] = useState(false);
  const [userFilters, setUserFilters] = useState({
    search: '',
    plataforma: '',
    interes: '',
    estatus: '',
    consentimiento: ''
  });

  // Interactions Section State (/api/interacciones) - Read-only view updated via REST & Socket.IO
  const [interactionsData, setInteractionsData] = useState({ total: 0, offset: 0, limit: 15, data: [] });
  const [interactionsLoading, setInteractionsLoading] = useState(false);
  const [interactionFilters, setInteractionFilters] = useState({
    search: '',
    canal: '',
    tipo: '',
    desde: '',
    hasta: ''
  });

  // Historical Analysis Section State (/api/historico)
  const [historicoData, setHistoricoData] = useState(null);
  const [historicoLoading, setHistoricoLoading] = useState(false);
  const [historicoFilters, setHistoricoFilters] = useState({
    desde: '',
    hasta: '',
    plataforma: '',
    categoria: ''
  });

  // Data Quality Section State (/api/calidad-datos)
  const [calidadData, setCalidadData] = useState(null);
  const [calidadLoading, setCalidadLoading] = useState(false);
  const [quarantineFilters, setQuarantineFilters] = useState({
    search: '',
    motivo: '',
    offset: 0,
    limit: 15
  });

  const handleLogout = useCallback(() => {
    sessionStorage.removeItem('c360_token');
    sessionStorage.removeItem('c360_user');
    setToken('');
    setSocketConnected(false);
  }, []);

  // Check Redis health
  const checkHealth = useCallback(async () => {
    try {
      const res = await apiFetch('/health/redis');
      setRedisHealth(res || { ok: false });
    } catch {
      setRedisHealth({ ok: false, redis: 'unavailable', redis_json: 'unavailable' });
    }
  }, []);

  useEffect(() => {
    checkHealth();
    const timer = setInterval(checkHealth, 25000);
    return () => clearInterval(timer);
  }, [checkHealth]);

  // Load General Statistics
  const loadStats = useCallback(
    async (forceRefresh = false) => {
      if (!token) return;
      setStatsLoading(true);
      try {
        const path = forceRefresh ? '/api/estadisticas?refresh=true' : '/api/estadisticas';
        const data = await apiFetch(path, { token, onUnauthorized: handleLogout });
        setStats(data);
        if (forceRefresh) pushToast('Indicadores sincronizados desde RedisJSON.');
      } catch (e) {
        pushToast(e.message, 'error');
      } finally {
        setStatsLoading(false);
      }
    },
    [token, handleLogout, pushToast]
  );

  // Load Users with filters
  const loadUsers = useCallback(
    async (offset = 0, filters = userFilters) => {
      if (!token) return;
      setUsersLoading(true);
      try {
        const params = new URLSearchParams({
          limit: '15',
          offset: String(offset)
        });
        if (filters.search) params.set('search', filters.search);
        if (filters.plataforma) params.set('plataforma', filters.plataforma);
        if (filters.interes) params.set('interes', filters.interes);
        if (filters.estatus) params.set('estatus', filters.estatus);
        if (filters.consentimiento) params.set('consentimiento', filters.consentimiento);

        const data = await apiFetch(`/api/usuarios?${params.toString()}`, {
          token,
          onUnauthorized: handleLogout
        });
        setUsersData(data);
      } catch (e) {
        pushToast(e.message, 'error');
      } finally {
        setUsersLoading(false);
      }
    },
    [token, userFilters, handleLogout, pushToast]
  );

  // Load Interactions with filters
  const loadInteractions = useCallback(
    async (offset = 0, filters = interactionFilters) => {
      if (!token) return;
      setInteractionsLoading(true);
      try {
        const params = new URLSearchParams({
          limit: '15',
          offset: String(offset)
        });
        if (filters.search) params.set('search', filters.search);
        if (filters.canal) params.set('canal', filters.canal);
        if (filters.tipo) params.set('tipo', filters.tipo);
        if (filters.desde) params.set('desde', filters.desde);
        if (filters.hasta) params.set('hasta', filters.hasta);

        const data = await apiFetch(`/api/interacciones?${params.toString()}`, {
          token,
          onUnauthorized: handleLogout
        });
        setInteractionsData(data);
      } catch (e) {
        pushToast(e.message, 'error');
      } finally {
        setInteractionsLoading(false);
      }
    },
    [token, interactionFilters, handleLogout, pushToast]
  );

  // Load Historical Analysis with filters
  const loadHistorico = useCallback(
    async (filters = historicoFilters) => {
      if (!token) return;
      setHistoricoLoading(true);
      try {
        const params = new URLSearchParams();
        if (filters.desde) params.set('desde', filters.desde);
        if (filters.hasta) params.set('hasta', filters.hasta);
        if (filters.plataforma) params.set('plataforma', filters.plataforma);
        if (filters.categoria) params.set('categoria', filters.categoria);

        const data = await apiFetch(`/api/historico?${params.toString()}`, {
          token,
          onUnauthorized: handleLogout
        });
        setHistoricoData(data);
      } catch (e) {
        pushToast(e.message, 'error');
      } finally {
        setHistoricoLoading(false);
      }
    },
    [token, historicoFilters, handleLogout, pushToast]
  );

  // Load Data Quality & Quarantine
  const loadCalidad = useCallback(
    async (qFilters = quarantineFilters) => {
      if (!token) return;
      setCalidadLoading(true);
      try {
        const params = new URLSearchParams({
          limit: String(qFilters.limit || 15),
          offset: String(qFilters.offset || 0)
        });
        if (qFilters.motivo) params.set('motivo', qFilters.motivo);
        if (qFilters.search) params.set('search', qFilters.search);

        const data = await apiFetch(`/api/calidad-datos?${params.toString()}`, {
          token,
          onUnauthorized: handleLogout
        });
        setCalidadData(data);
      } catch (e) {
        pushToast(e.message, 'error');
      } finally {
        setCalidadLoading(false);
      }
    },
    [token, quarantineFilters, handleLogout, pushToast]
  );

  // Ref para mantener siempre las funciones y filtros más recientes sin reconectar el socket
  const latestRefreshRef = useRef(null);
  useEffect(() => {
    latestRefreshRef.current = (accion, idInteraccion, updatedStats) => {
      if (updatedStats) {
        setStats(updatedStats);
      } else {
        loadStats(false);
      }
      const nextOffset =
        accion === 'POST'
          ? 0
          : accion === 'DELETE' && interactionsData.data.length <= 1 && interactionsData.offset > 0
          ? Math.max(0, interactionsData.offset - interactionsData.limit)
          : interactionsData.offset;
      loadInteractions(nextOffset, interactionFilters);
      loadHistorico(historicoFilters);
      loadCalidad(quarantineFilters);
      loadUsers(usersData.offset, userFilters);
    };
  }, [
    loadStats,
    loadInteractions,
    loadHistorico,
    loadCalidad,
    loadUsers,
    interactionsData.offset,
    interactionsData.limit,
    interactionsData.data.length,
    interactionFilters,
    historicoFilters,
    quarantineFilters,
    usersData.offset,
    userFilters
  ]);

  // Initial Data Load on Login
  useEffect(() => {
    if (!token) return;
    loadStats(false);
    loadUsers(0, userFilters);
    loadInteractions(0, interactionFilters);
    loadHistorico(historicoFilters);
    loadCalidad(quarantineFilters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Real-time Socket.IO Connection & Reactive Listeners
  useEffect(() => {
    if (!token) return;
    const socket = io(API_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000
    });

    socket.on('connect', () => setSocketConnected(true));
    socket.on('disconnect', () => setSocketConnected(false));
    socket.on('connect_error', () => setSocketConnected(false));

    // Recarga automática de datos en el frontend cuando se crea (POST), edita (PUT) o elimina (DELETE)
    socket.on('estadisticas:actualizadas', updatedStats => {
      setStats(updatedStats);
    });

    socket.on('interacciones:evento', evt => {
      setRealtimeEvents(prev => [evt, ...prev].slice(0, 15));
      if (evt?.id_interaccion) {
        setHighlightedInteractionId(evt.id_interaccion);
        setTimeout(() => setHighlightedInteractionId(null), 6000);
      }

      // Actualización optimista inmediata en la tabla de interacciones antes de completar el re-fetch
      if (evt?.accion === 'PUT' && evt?.interaccion) {
        setInteractionsData(prev => ({
          ...prev,
          data: prev.data.map(item =>
            item.id_interaccion === evt.id_interaccion ? evt.interaccion : item
          )
        }));
      } else if (evt?.accion === 'DELETE' && evt?.id_interaccion) {
        setInteractionsData(prev => ({
          ...prev,
          total: Math.max(0, prev.total - 1),
          data: prev.data.filter(item => item.id_interaccion !== evt.id_interaccion)
        }));
      } else if (evt?.accion === 'POST' && evt?.interaccion) {
        setInteractionsData(prev => ({
          ...prev,
          total: prev.total + 1,
          data: [
            evt.interaccion,
            ...prev.data.filter(item => item.id_interaccion !== evt.id_interaccion)
          ].slice(0, prev.limit)
        }));
      }

      // Recargar automáticamente todas las vistas, tablas, series históricas y tarjetas desde el backend
      if (latestRefreshRef.current) {
        latestRefreshRef.current(evt?.accion, evt?.id_interaccion, evt?.estadisticas);
      }

      const actionLabels = {
        POST: 'Nueva interacción creada — Dashboard actualizado',
        PUT: 'Interacción editada — Dashboard actualizado',
        DELETE: 'Interacción eliminada — Dashboard actualizado'
      };
      pushToast(
        `${actionLabels[evt.accion] || 'Actualización en vivo'}: ${evt.id_interaccion}`,
        evt.accion === 'DELETE' ? 'info' : 'success'
      );
    });

    return () => {
      socket.disconnect();
    };
  }, [token, pushToast]);

  // Login Handler
  const handleLogin = async e => {
    e.preventDefault();
    setLoginError('');
    setLoginLoading(true);
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: { usuario: loginUser.trim(), password: loginPass }
      });
      sessionStorage.setItem('c360_token', res.token);
      sessionStorage.setItem('c360_user', loginUser.trim());
      setAdminUser(loginUser.trim());
      setToken(res.token);
      setLoginPass('');
      pushToast(`Sesión iniciada como ${loginUser.trim()}. WebSockets activos.`);
    } catch (err) {
      setLoginError(err.message || 'Credenciales inválidas.');
    } finally {
      setLoginLoading(false);
    }
  };

  // Copy Helper for Postman Evidence Panel
  const copyToClipboard = (text, label) => {
    navigator.clipboard.writeText(text);
    pushToast(`${label} copiado al portapapeles.`);
  };

  // Data transformations for Recharts (100% derived from RedisJSON backend response)
  const chartPorCanal = useMemo(() => {
    if (!stats?.por_canal) return [];
    return Object.entries(stats.por_canal)
      .map(([nombre, valor]) => ({ nombre, valor }))
      .sort((a, b) => b.valor - a.valor);
  }, [stats]);

  const chartPorTipo = useMemo(() => {
    if (!stats?.por_tipo) return [];
    return Object.entries(stats.por_tipo)
      .map(([key, valor]) => ({
        key,
        nombre: TIPO_LABELS[key] || key,
        valor
      }))
      .sort((a, b) => b.valor - a.valor);
  }, [stats]);

  const chartPorInteres = useMemo(() => {
    if (!stats?.por_interes) return [];
    return Object.entries(stats.por_interes)
      .map(([nombre, usuarios]) => ({ nombre, usuarios }))
      .sort((a, b) => b.usuarios - a.usuarios);
  }, [stats]);

  const chartPorPlataformaUsuario = useMemo(() => {
    if (!stats?.por_plataforma_usuario) return [];
    return Object.entries(stats.por_plataforma_usuario)
      .map(([nombre, usuarios]) => ({ nombre, usuarios }))
      .sort((a, b) => b.usuarios - a.usuarios);
  }, [stats]);

  const chartPorEspecie = useMemo(() => {
    if (!stats?.por_especie) return [];
    return Object.entries(stats.por_especie)
      .map(([nombre, usuarios]) => ({ nombre, usuarios }))
      .sort((a, b) => b.usuarios - a.usuarios)
      .slice(0, 8);
  }, [stats]);

  const chartPorEdad = useMemo(() => {
    if (!stats?.por_rango_edad) return [];
    return Object.entries(stats.por_rango_edad)
      .map(([rango, usuarios]) => ({ rango, usuarios }))
      .sort((a, b) => a.rango.localeCompare(b.rango));
  }, [stats]);

  // Historical Charts Memo
  const activeHist = historicoData || stats;

  const histSerieMensual = useMemo(() => {
    return activeHist?.historico?.serie_mensual || [];
  }, [activeHist]);

  const histHeatmapDiaHora = useMemo(() => {
    return activeHist?.historico?.heatmap_dia_hora || [];
  }, [activeHist]);

  const histHeatmapCanalTipo = useMemo(() => {
    return activeHist?.historico?.heatmap_canal_tipo || [];
  }, [activeHist]);

  const maxHeatDiaHora = useMemo(() => {
    let max = 1;
    for (const row of histHeatmapDiaHora) {
      for (const f of FRANJAS_HORARIAS) {
        if ((row[f] || 0) > max) max = row[f];
      }
    }
    return max;
  }, [histHeatmapDiaHora]);

  const maxHeatCanalTipo = useMemo(() => {
    let max = 1;
    for (const row of histHeatmapCanalTipo) {
      for (const k of ['mensaje', 'comentario', 'reaccion', 'respuesta_encuesta', 'rsvp_evento']) {
        if ((row[k] || 0) > max) max = row[k];
      }
    }
    return max;
  }, [histHeatmapCanalTipo]);

  const histPorDispositivo = useMemo(() => {
    if (!activeHist?.por_dispositivo) return [];
    return Object.entries(activeHist.por_dispositivo)
      .map(([nombre, valor]) => ({ nombre, valor }))
      .sort((a, b) => b.valor - a.valor);
  }, [activeHist]);

  const histPorTema = useMemo(() => {
    if (!activeHist?.por_tema) return [];
    return Object.entries(activeHist.por_tema)
      .map(([nombre, valor]) => ({ nombre, valor }))
      .sort((a, b) => b.valor - a.valor);
  }, [activeHist]);

  // Filter catalogs derived from real RedisJSON stats
  const plataformasList = useMemo(() => {
    const s = new Set([
      ...Object.keys(stats?.por_canal || {}),
      ...Object.keys(stats?.por_plataforma_usuario || {})
    ]);
    return Array.from(s).sort();
  }, [stats]);

  const interesesList = useMemo(() => {
    return Object.keys(stats?.por_interes || {}).sort();
  }, [stats]);

  // LOGIN SCREEN
  if (!token) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-slate-900/80 backdrop-blur-xl border border-slate-800 rounded-2xl p-8 shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-indigo-500 via-cyan-400 to-violet-500" />

          <div className="flex items-center gap-3.5 mb-6">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center text-white shadow-lg shadow-indigo-500/30">
              <Layers size={24} />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-white">COMMUNITY 360</h1>
              <p className="text-xs font-semibold uppercase tracking-wider text-cyan-400">
                Arquitectura NoSQL &amp; Analítica en Tiempo Real
              </p>
            </div>
          </div>

          <p className="text-sm text-slate-400 mb-6 leading-relaxed">
            Acceso exclusivo para administradores. Conectado a <strong>RedisJSON en Railway</strong> con seguridad JWT, hash bcrypt y sincronización reactiva mediante <strong>Socket.IO</strong>.
          </p>

          <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80 mb-6 text-xs">
            <span className="flex items-center gap-2 text-slate-400">
              <Database size={14} className="text-indigo-400" />
              Motor RedisJSON (Railway):
            </span>
            <span className="flex items-center gap-2 font-semibold text-slate-200">
              <span
                className={`w-2 h-2 rounded-full ${
                  redisHealth.ok
                    ? 'bg-emerald-400 shadow-[0_0_8px_#10b981]'
                    : 'bg-rose-500 shadow-[0_0_8px_#f43f5e]'
                }`}
              />
              {redisHealth.ok ? 'Online & Verificado' : 'Verificando...'}
            </span>
          </div>

          {loginError && (
            <div className="mb-5 p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-medium">
              {loginError}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Usuario Administrador
              </label>
              <input
                type="text"
                value={loginUser}
                onChange={e => setLoginUser(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/90 border border-slate-800 text-sm text-white focus:outline-none focus:border-indigo-500"
                placeholder="administrador"
                required
                autoComplete="username"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-300">Contraseña</label>
                <button
                  type="button"
                  onClick={() => setLoginPass('Community360_2026!')}
                  className="text-xs font-semibold text-indigo-400 hover:text-indigo-300 cursor-pointer"
                >
                  Usar credencial configurada
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={loginPass}
                  onChange={e => setLoginPass(e.target.value)}
                  className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-slate-950/90 border border-slate-800 text-sm text-white focus:outline-none focus:border-indigo-500"
                  placeholder="••••••••••••"
                  required
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPass(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 text-white font-semibold text-sm shadow-lg shadow-indigo-600/30 flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
            >
              <Lock size={16} />
              {loginLoading ? 'Verificando firma JWT...' : 'Ingresar al Dashboard'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const navItems = [
    { id: 'inicio', label: 'Inicio', subtitle: 'KPIs & Tiempo Real', icon: Home },
    {
      id: 'usuarios',
      label: 'Usuarios',
      subtitle: `${stats?.usuarios ?? 1068} perfiles`,
      icon: Users
    },
    {
      id: 'interacciones',
      label: 'Interacciones',
      subtitle: `${stats?.interacciones ?? 201} válidas`,
      icon: MessageSquare
    },
    {
      id: 'historico',
      label: 'Análisis Histórico',
      subtitle: 'Series & Mapas de Calor',
      icon: TrendingUp
    },
    {
      id: 'calidad',
      label: 'Calidad de Datos',
      subtitle: 'ETL, Cuarentena & Postman',
      icon: ShieldCheck
    }
  ];

  return (
    <div className="min-h-screen flex bg-[#060913] text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-xs z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* SIDEBAR MENU */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 w-72 bg-slate-950/95 border-r border-slate-800/80 flex flex-col justify-between transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div>
          {/* Brand Header */}
          <div className="p-5 border-b border-slate-800/80 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center text-white shadow-md shadow-indigo-500/25">
                <Layers size={20} />
              </div>
              <div>
                <div className="font-extrabold text-base tracking-tight text-white">
                  COMMUNITY 360
                </div>
                <div className="text-[11px] text-cyan-400 font-semibold uppercase tracking-wider">
                  Cloud NoSQL Dashboard
                </div>
              </div>
            </div>
            <button
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden text-slate-400 hover:text-white"
            >
              <X size={20} />
            </button>
          </div>

          {/* Live System Status Box */}
          <div className="mx-4 mt-4 p-3.5 rounded-xl bg-slate-900/80 border border-slate-800/90 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-400 flex items-center gap-1.5">
                <Database size={13} className="text-indigo-400" /> RedisJSON
              </span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
                <span
                  className={`w-2 h-2 rounded-full ${
                    redisHealth.ok ? 'bg-emerald-400 animate-pulse' : 'bg-rose-500'
                  }`}
                />
                {redisHealth.ok ? 'Railway Online' : 'Offline'}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-400 flex items-center gap-1.5">
                {socketConnected ? (
                  <Wifi size={13} className="text-cyan-400" />
                ) : (
                  <WifiOff size={13} className="text-rose-400" />
                )}
                Socket.IO
              </span>
              <span
                className={`font-semibold ${
                  socketConnected ? 'text-cyan-300' : 'text-rose-400'
                }`}
              >
                {socketConnected ? 'Conectado (En Vivo)' : 'Reconectando...'}
              </span>
            </div>
          </div>

          {/* Navigation Menu */}
          <div className="px-3 py-5">
            <div className="px-3 mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Módulos Analíticos
            </div>
            <nav className="space-y-1.5">
              {navItems.map(item => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveSection(item.id);
                      setSidebarOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3.5 py-3 rounded-xl text-left transition cursor-pointer ${
                      active
                        ? 'bg-gradient-to-r from-indigo-600/25 to-cyan-500/15 text-white border border-indigo-500/40 shadow-md shadow-indigo-500/10'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900/70 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <Icon
                        size={18}
                        className={active ? 'text-indigo-400' : 'text-slate-400'}
                      />
                      <div>
                        <div className="text-sm font-semibold leading-tight">{item.label}</div>
                        <div className="text-[11px] text-slate-400">{item.subtitle}</div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        {/* Sidebar Footer: Admin Profile & Logout */}
        <div className="p-4 border-t border-slate-800/80 bg-slate-950/60">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-300 font-bold text-xs">
                AD
              </div>
              <div>
                <div className="text-xs font-bold text-white">{adminUser}</div>
                <div className="text-[11px] text-slate-400">Rol: Administrador JWT</div>
              </div>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="w-full py-2 px-3 rounded-xl bg-slate-900 hover:bg-rose-500/15 text-slate-300 hover:text-rose-300 border border-slate-800 hover:border-rose-500/30 text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <LogOut size={14} />
            <span>Cerrar Sesión Segura</span>
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT AREA */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Navbar */}
        <header className="sticky top-0 z-30 bg-slate-950/80 backdrop-blur-md border-b border-slate-800/80 px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
            >
              <Menu size={18} />
            </button>
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                {navItems.find(n => n.id === activeSection)?.label}
                <span className="hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                  Fuente: RedisJSON (Sin datos simulados)
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Última actualización matemática:{' '}
                <span className="mono text-slate-300">
                  {formatDateTime(stats?.actualizado_en)}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {realtimeEvents.length > 0 && (
              <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
                <Radio size={14} className="animate-ping" />
                <span>
                  Último evento WS: {realtimeEvents[0].accion} ({realtimeEvents[0].id_interaccion})
                </span>
              </div>
            )}

            <button
              onClick={() => loadStats(true)}
              disabled={statsLoading}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs font-semibold text-slate-200 flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={14} className={statsLoading ? 'animate-spin' : ''} />
              <span>{statsLoading ? 'Sincronizando...' : 'Sincronizar Redis'}</span>
            </button>
          </div>
        </header>

        {/* Page Content */}
        <main className="p-6 space-y-6 max-w-[1440px] w-full mx-auto">
          {/* GLOBAL KPI CARDS */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-400 uppercase tracking-wider">
                <span>Total de Usuarios</span>
                <div className="p-2 rounded-lg bg-indigo-500/15 text-indigo-400">
                  <Users size={18} />
                </div>
              </div>
              <div className="my-2 text-3xl font-extrabold text-white">
                {stats ? stats.usuarios.toLocaleString('es-MX') : '—'}
              </div>
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span className="text-emerald-400 font-semibold">
                  {stats?.consentimiento_privacidad?.con_consentimiento ?? 0} con geolocalización
                </span>
                <span>
                  {stats?.consentimiento_privacidad?.sin_consentimiento_protegidos ?? 0} protegidos
                </span>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-400 uppercase tracking-wider">
                <span>Interacciones Válidas</span>
                <div className="p-2 rounded-lg bg-cyan-500/15 text-cyan-400">
                  <MessageSquare size={18} />
                </div>
              </div>
              <div className="my-2 text-3xl font-extrabold text-white">
                {stats ? stats.interacciones.toLocaleString('es-MX') : '—'}
              </div>
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span className="text-cyan-300 font-semibold">
                  {stats?.participacion?.total_reacciones_interacciones?.toLocaleString('es-MX') ?? 0} reacciones
                </span>
                <span>
                  Prom: {stats?.participacion?.promedio_reacciones_por_interaccion ?? 0} / inter.
                </span>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-400 uppercase tracking-wider">
                <span>Usuarios Activos</span>
                <div className="p-2 rounded-lg bg-emerald-500/15 text-emerald-400">
                  <Activity size={18} />
                </div>
              </div>
              <div className="my-2 flex items-baseline gap-2.5">
                <span className="text-3xl font-extrabold text-white">
                  {stats ? stats.usuarios_activos?.toLocaleString('es-MX') : '—'}
                </span>
                <span className="text-sm font-bold text-emerald-400">
                  ({stats?.tasa_usuarios_activos ?? 0}%)
                </span>
              </div>
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span>Artistas: {stats?.usuarios_artistas ?? 0}</span>
                <span>
                  Con interacciones: {stats?.participacion?.usuarios_con_interacciones ?? 0}
                </span>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-400 uppercase tracking-wider">
                <span>Nivel de Participación</span>
                <div className="p-2 rounded-lg bg-violet-500/15 text-violet-400">
                  <Sparkles size={18} />
                </div>
              </div>
              <div className="my-2 flex items-baseline gap-2">
                <span className="text-3xl font-extrabold text-white">
                  {stats?.participacion?.promedio_mensajes_30d ?? '—'}
                </span>
                <span className="text-xs text-slate-400 font-semibold">msgs / 30d prom.</span>
              </div>
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span>
                  Reacciones 30d: {stats?.participacion?.promedio_reacciones_30d ?? 0}
                </span>
                <span className="text-indigo-300 font-semibold">
                  Sentimiento: {stats?.participacion?.sentimiento_promedio_interacciones ?? 0}
                </span>
              </div>
            </div>
          </section>

          {/* ===================================================================
              SECCIÓN 1: INICIO (RESUMEN EJECUTIVO & TIEMPO REAL)
             =================================================================== */}
          {activeSection === 'inicio' && (
            <div className="space-y-6">
              {/* Row 1: BarChart (Interacciones por Plataforma) & Donut (Tipos de Actividad) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* BarChart: Interacciones por Plataforma */}
                <div className="lg:col-span-7 p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h3 className="text-base font-bold text-white flex items-center gap-2">
                        <Globe size={18} className="text-cyan-400" />
                        Interacciones por Plataforma (Canal)
                      </h3>
                      <p className="text-xs text-slate-400">
                        Volumen de actividad validada en RedisJSON actualizada vía Socket.IO
                      </p>
                    </div>
                  </div>
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartPorCanal} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis dataKey="nombre" stroke="#94a3b8" fontSize={12} />
                        <YAxis stroke="#94a3b8" fontSize={12} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '12px',
                            color: '#f8fafc'
                          }}
                        />
                        <Bar dataKey="valor" name="Interacciones" radius={[6, 6, 0, 0]}>
                          {chartPorCanal.map((_, idx) => (
                            <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Donut Chart: Tipos de Actividad */}
                <div className="lg:col-span-5 p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <div className="mb-4">
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <BarChart3 size={18} className="text-indigo-400" />
                      Distribución por Tipo de Actividad
                    </h3>
                    <p className="text-xs text-slate-400">
                      Proporción de mensajes, comentarios, reacciones y encuestas
                    </p>
                  </div>
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={chartPorTipo}
                          dataKey="valor"
                          nameKey="nombre"
                          cx="50%"
                          cy="50%"
                          innerRadius={58}
                          outerRadius={92}
                          paddingAngle={4}
                          label={({ nombre, percent }) =>
                            `${nombre} (${(percent * 100).toFixed(0)}%)`
                          }
                          labelLine={false}
                        >
                          {chartPorTipo.map((_, idx) => (
                            <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '12px',
                            color: '#f8fafc'
                          }}
                        />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Row 2: Tendencias de Intereses & Monitor Reactivo WebSocket (Postman) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Tendencias de Intereses */}
                <div className="lg:col-span-7 p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <div className="mb-4">
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <TrendingUp size={18} className="text-emerald-400" />
                      Tendencias de Intereses en la Comunidad
                    </h3>
                    <p className="text-xs text-slate-400">
                      Distribución de los {stats?.usuarios ?? 1068} usuarios según su interés principal
                    </p>
                  </div>
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={chartPorInteres}
                        layout="vertical"
                        margin={{ top: 5, right: 25, left: 35, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis type="number" stroke="#94a3b8" fontSize={12} />
                        <YAxis dataKey="nombre" type="category" stroke="#94a3b8" fontSize={11} width={120} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '12px',
                            color: '#f8fafc'
                          }}
                        />
                        <Bar dataKey="usuarios" name="Usuarios" fill="#10b981" radius={[0, 6, 6, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Live WebSocket Event Feed (Postman Demonstration Monitor) */}
                <div className="lg:col-span-5 p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-base font-bold text-white flex items-center gap-2">
                        <Radio size={18} className="text-cyan-400" />
                        Monitor Reactivo Socket.IO (Postman)
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                        Tiempo Real
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mb-4 leading-relaxed">
                      Las operaciones <strong>POST, PUT y DELETE</strong> se ejecutan desde <strong>Postman</strong>. Cada cambio en RedisJSON emite un evento WebSocket que actualiza este dashboard sin recargar la página.
                    </p>

                    {realtimeEvents.length === 0 ? (
                      <div className="p-6 rounded-xl bg-slate-950/70 border border-slate-800/80 text-center space-y-2">
                        <Terminal size={24} className="mx-auto text-indigo-400" />
                        <div className="text-xs font-semibold text-slate-300">
                          Esperando peticiones desde Postman...
                        </div>
                        <p className="text-[11px] text-slate-400">
                          Ejecuta un <code className="mono text-indigo-300">POST</code>,{' '}
                          <code className="mono text-cyan-300">PUT</code> o{' '}
                          <code className="mono text-rose-300">DELETE</code> a{' '}
                          <code className="mono">/api/interacciones</code> en Postman para ver la actualización instantánea aquí.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                        {realtimeEvents.map((ev, i) => (
                          <div
                            key={`${ev.id_interaccion}-${ev.emitido_en}-${i}`}
                            className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between text-xs"
                          >
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`px-2 py-0.5 rounded font-bold mono text-[11px] ${
                                  ev.accion === 'POST'
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                    : ev.accion === 'PUT'
                                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                }`}
                              >
                                {ev.accion}
                              </span>
                              <div>
                                <div className="font-bold text-white mono">
                                  {ev.id_interaccion}{' '}
                                  <span className="text-slate-400 font-normal">
                                    ({ev.interaccion?.canal || 'Canal'} • {ev.interaccion?.tipo || 'Tipo'})
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-400 truncate max-w-[210px]">
                                  Usuario: {ev.interaccion?.id_usuario} — {ev.interaccion?.texto || '(sin texto)'}
                                </div>
                              </div>
                            </div>
                            <span className="text-[11px] text-slate-400 mono">
                              {new Date(ev.emitido_en).toLocaleTimeString('es-MX')}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                    <span className="text-slate-400">¿Necesitas el Token JWT para Postman?</span>
                    <button
                      onClick={() => copyToClipboard(token, 'Token JWT Bearer')}
                      className="px-3 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Copy size={13} />
                      <span>Copiar Token JWT</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ===================================================================
              SECCIÓN 2: USUARIOS (DIRECTORIO, FILTROS & PRIVACIDAD GEOGRÁFICA)
             =================================================================== */}
          {activeSection === 'usuarios' && (
            <div className="space-y-6">
              {/* Charts of User Demographics */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <h3 className="text-sm font-bold text-white mb-1">
                    Usuarios por Plataforma Principal
                  </h3>
                  <p className="text-xs text-slate-400 mb-3">
                    Red preferida declarada en el perfil
                  </p>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartPorPlataformaUsuario}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis dataKey="nombre" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '10px'
                          }}
                        />
                        <Bar dataKey="usuarios" fill="#6366f1" radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <h3 className="text-sm font-bold text-white mb-1">
                    Top Especies (Comunidad)
                  </h3>
                  <p className="text-xs text-slate-400 mb-3">
                    Distribución de perfiles por especie fursona
                  </p>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartPorEspecie}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis dataKey="nombre" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '10px'
                          }}
                        />
                        <Bar dataKey="usuarios" fill="#06b6d4" radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <h3 className="text-sm font-bold text-white mb-1">
                    Distribución por Rango de Edad
                  </h3>
                  <p className="text-xs text-slate-400 mb-3">
                    Segmentación demográfica validada
                  </p>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartPorEdad}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis dataKey="rango" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '10px'
                          }}
                        />
                        <Bar dataKey="usuarios" fill="#8b5cf6" radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Directory Table & Filters */}
              <div className="p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <Users size={18} className="text-cyan-400" />
                      Padron de Usuarios en RedisJSON (<code className="mono text-xs">community360:usuario:*</code>)
                    </h3>
                    <p className="text-xs text-slate-400">
                      Los perfiles con <code className="mono text-rose-300">consentimiento_datos = "no"</code> excluyen país, estado, ciudad, zona horaria y coordenadas antes de guardarse en Redis.
                    </p>
                  </div>
                </div>

                {/* Filters Bar */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 mb-5">
                  <div className="lg:col-span-2 relative">
                    <Search
                      size={15}
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500"
                    />
                    <input
                      type="text"
                      value={userFilters.search}
                      onChange={e => {
                        const next = { ...userFilters, search: e.target.value };
                        setUserFilters(next);
                        loadUsers(0, next);
                      }}
                      placeholder="Buscar por ID, alias, especie, país..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <select
                    value={userFilters.plataforma}
                    onChange={e => {
                      const next = { ...userFilters, plataforma: e.target.value };
                      setUserFilters(next);
                      loadUsers(0, next);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="">Todas las plataformas</option>
                    {plataformasList.map(p => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>

                  <select
                    value={userFilters.interes}
                    onChange={e => {
                      const next = { ...userFilters, interes: e.target.value };
                      setUserFilters(next);
                      loadUsers(0, next);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="">Todos los intereses</option>
                    {interesesList.map(i => (
                      <option key={i} value={i}>
                        {i}
                      </option>
                    ))}
                  </select>

                  <select
                    value={userFilters.estatus}
                    onChange={e => {
                      const next = { ...userFilters, estatus: e.target.value };
                      setUserFilters(next);
                      loadUsers(0, next);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="">Cualquier estatus</option>
                    <option value="activo">Activo</option>
                    <option value="inactivo">Inactivo</option>
                    <option value="suspendido">Suspendido</option>
                  </select>

                  <select
                    value={userFilters.consentimiento}
                    onChange={e => {
                      const next = { ...userFilters, consentimiento: e.target.value };
                      setUserFilters(next);
                      loadUsers(0, next);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="">Consentimiento (Todos)</option>
                    <option value="si">Consentimiento: Sí</option>
                    <option value="no">Consentimiento: No (Protegido)</option>
                  </select>
                </div>

                {/* Table */}
                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/90 text-slate-400 uppercase tracking-wider">
                      <tr>
                        <th className="py-3 px-4">ID</th>
                        <th className="py-3 px-4">Alias</th>
                        <th className="py-3 px-4">Especie &amp; Interés</th>
                        <th className="py-3 px-4">Plataforma</th>
                        <th className="py-3 px-4">Actividad 30d</th>
                        <th className="py-3 px-4">Sentimiento</th>
                        <th className="py-3 px-4">Estatus</th>
                        <th className="py-3 px-4">Consentimiento</th>
                        <th className="py-3 px-4">Geolocalización en RedisJSON</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {usersData.data.map(u => (
                        <tr key={u.id_usuario} className="hover:bg-indigo-500/5">
                          <td className="py-3 px-4 mono font-bold text-cyan-300">
                            {u.id_usuario}
                          </td>
                          <td className="py-3 px-4 font-semibold text-white">
                            {u.alias}
                            {u.es_artista && (
                              <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                                Artista
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-200">{u.especie_fursona}</div>
                            <div className="text-slate-400">
                              {u.interes_principal} • {u.rango_edad}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-200 font-semibold">
                              {u.plataforma_principal}
                            </span>
                          </td>
                          <td className="py-3 px-4 mono text-slate-300">
                            {u.mensajes_30d} msgs / {u.reacciones_30d} reac
                          </td>
                          <td className="py-3 px-4">
                            <SentimentBadge value={u.sentimiento_promedio} />
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                                u.estatus === 'activo'
                                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                              }`}
                            >
                              {u.estatus}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            {u.consentimiento_datos === 'si' ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                Sí
                              </span>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                No
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {u.consentimiento_datos === 'si' && (u.pais || u.ciudad) ? (
                              <span className="text-slate-200">
                                {[u.ciudad, u.estado, u.pais].filter(Boolean).join(', ')}
                              </span>
                            ) : (
                              <span className="text-slate-500 italic flex items-center gap-1">
                                <ShieldAlert size={13} className="text-rose-400" />
                                Excluida por privacidad (ETL)
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
                  <div>
                    Mostrando{' '}
                    <strong className="text-white">
                      {usersData.total === 0 ? 0 : usersData.offset + 1} –{' '}
                      {Math.min(usersData.total, usersData.offset + usersData.data.length)}
                    </strong>{' '}
                    de <strong className="text-white">{usersData.total}</strong> usuarios
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={usersData.offset === 0 || usersLoading}
                      onClick={() =>
                        loadUsers(Math.max(0, usersData.offset - usersData.limit), userFilters)
                      }
                      className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                    >
                      <ChevronLeft size={14} /> Anterior
                    </button>
                    <button
                      disabled={
                        usersData.offset + usersData.limit >= usersData.total || usersLoading
                      }
                      onClick={() =>
                        loadUsers(usersData.offset + usersData.limit, userFilters)
                      }
                      className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                    >
                      Siguiente <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ===================================================================
              SECCIÓN 3: INTERACCIONES (SOLO LECTURA REACTIVA - CRUD VÍA POSTMAN)
             =================================================================== */}
          {activeSection === 'interacciones' && (
            <div className="space-y-6">
              {/* Academic Compliance Banner: Read-Only Dashboard + Postman WebSocket Reactivity */}
              <div className="p-4 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-indigo-500/20 text-indigo-300">
                    <Radio size={20} />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-white">
                      Monitoreo Reactivo de Interacciones (Sincronizado vía Socket.IO)
                    </div>
                    <p className="text-xs text-slate-300">
                      Por especificación arquitectónica, las operaciones <strong>POST, PUT y DELETE</strong> se ejecutan exclusivamente desde <strong>Postman</strong>. Este listado y las gráficas se actualizan automáticamente en tiempo real sin recargar la página.
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => copyToClipboard(token, 'Token JWT para Postman')}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer shadow-md shadow-indigo-600/30"
                >
                  <Copy size={14} />
                  <span>Copiar Token JWT para Postman</span>
                </button>
              </div>

              {/* Filters & Table Panel */}
              <div className="p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <MessageSquare size={18} className="text-indigo-400" />
                      Explorador de Interacciones Válidas (<code className="mono text-xs">community360:interaccion:*</code>)
                    </h3>
                    <p className="text-xs text-slate-400">
                      Filtra por rango de fechas, plataforma, tipo de actividad o búsqueda por contenido y etiquetas
                    </p>
                  </div>
                  {(interactionFilters.search ||
                    interactionFilters.canal ||
                    interactionFilters.tipo ||
                    interactionFilters.desde ||
                    interactionFilters.hasta) && (
                    <button
                      onClick={() => {
                        const clean = { search: '', canal: '', tipo: '', desde: '', hasta: '' };
                        setInteractionFilters(clean);
                        loadInteractions(0, clean);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Filter size={13} />
                      <span>Limpiar filtros</span>
                    </button>
                  )}
                </div>

                {/* Filters Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mb-5">
                  <div className="relative">
                    <Search
                      size={15}
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500"
                    />
                    <input
                      type="text"
                      value={interactionFilters.search}
                      onChange={e => {
                        const next = { ...interactionFilters, search: e.target.value };
                        setInteractionFilters(next);
                        loadInteractions(0, next);
                      }}
                      placeholder="ID, usuario, texto, etiqueta..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <select
                    value={interactionFilters.canal}
                    onChange={e => {
                      const next = { ...interactionFilters, canal: e.target.value };
                      setInteractionFilters(next);
                      loadInteractions(0, next);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="">Todas las plataformas (Canal)</option>
                    {plataformasList.map(c => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>

                  <select
                    value={interactionFilters.tipo}
                    onChange={e => {
                      const next = { ...interactionFilters, tipo: e.target.value };
                      setInteractionFilters(next);
                      loadInteractions(0, next);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="">Todas las categorías (Tipo)</option>
                    <option value="mensaje">Mensaje</option>
                    <option value="comentario">Comentario</option>
                    <option value="reaccion">Reacción</option>
                    <option value="respuesta_encuesta">Respuesta de Encuesta</option>
                    <option value="rsvp_evento">RSVP Evento</option>
                  </select>

                  <input
                    type="date"
                    value={interactionFilters.desde}
                    onChange={e => {
                      const next = { ...interactionFilters, desde: e.target.value };
                      setInteractionFilters(next);
                      loadInteractions(0, next);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200"
                    title="Fecha desde"
                  />

                  <input
                    type="date"
                    value={interactionFilters.hasta}
                    onChange={e => {
                      const next = { ...interactionFilters, hasta: e.target.value };
                      setInteractionFilters(next);
                      loadInteractions(0, next);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200"
                    title="Fecha hasta"
                  />
                </div>

                {/* Read-Only Interactions Table */}
                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/90 text-slate-400 uppercase tracking-wider">
                      <tr>
                        <th className="py-3 px-4">ID Interacción</th>
                        <th className="py-3 px-4">ID Usuario</th>
                        <th className="py-3 px-4">Plataforma</th>
                        <th className="py-3 px-4">Tipo</th>
                        <th className="py-3 px-4">Tema &amp; Contenido</th>
                        <th className="py-3 px-4">Sentimiento</th>
                        <th className="py-3 px-4">Reacciones</th>
                        <th className="py-3 px-4">Etiquetas (JSON Array)</th>
                        <th className="py-3 px-4">Fecha / Hora</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {interactionsData.data.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-8 text-center text-slate-400">
                            {interactionsLoading
                              ? 'Consultando interacciones en RedisJSON...'
                              : 'No hay interacciones que coincidan con los filtros seleccionados.'}
                          </td>
                        </tr>
                      ) : (
                        interactionsData.data.map(item => {
                          const isHighlighted = highlightedInteractionId === item.id_interaccion;
                          return (
                            <tr
                              key={item.id_interaccion}
                              className={`transition ${
                                isHighlighted
                                  ? 'bg-emerald-500/20 animate-pulse'
                                  : 'hover:bg-indigo-500/5'
                              }`}
                            >
                              <td className="py-3 px-4 mono font-bold text-indigo-300">
                                {item.id_interaccion}
                              </td>
                              <td className="py-3 px-4 mono text-cyan-300">{item.id_usuario}</td>
                              <td className="py-3 px-4">
                                <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-200 font-semibold">
                                  {item.canal}
                                </span>
                              </td>
                              <td className="py-3 px-4">
                                <TipoBadge tipo={item.tipo} />
                              </td>
                              <td className="py-3 px-4 max-w-xs">
                                <div className="font-semibold text-white">
                                  {item.tema || 'General'}{' '}
                                  <span className="text-[11px] text-slate-400 font-normal">
                                    ({item.idioma || 'es'} • {item.dispositivo || 'Web'} •{' '}
                                    {item.longitud_texto ?? 0} chars)
                                  </span>
                                </div>
                                <div className="text-slate-400 truncate" title={item.texto}>
                                  {item.texto || '(Sin texto)'}
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <SentimentBadge value={item.sentimiento} />
                              </td>
                              <td className="py-3 px-4 mono font-bold text-center text-slate-200">
                                {item.reacciones_recibidas ?? 0}
                              </td>
                              <td className="py-3 px-4 max-w-[180px]">
                                <div className="flex flex-wrap gap-1">
                                  {Array.isArray(item.etiquetas) && item.etiquetas.length > 0 ? (
                                    item.etiquetas.map((t, idx) => (
                                      <span
                                        key={`${t}-${idx}`}
                                        className="px-2 py-0.5 rounded bg-slate-800/90 text-slate-300 text-[11px]"
                                      >
                                        #{t}
                                      </span>
                                    ))
                                  ) : (
                                    <span className="text-slate-500">—</span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-slate-400 whitespace-nowrap mono">
                                {formatDateTime(item.timestamp)}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
                  <div>
                    Mostrando{' '}
                    <strong className="text-white">
                      {interactionsData.total === 0 ? 0 : interactionsData.offset + 1} –{' '}
                      {Math.min(
                        interactionsData.total,
                        interactionsData.offset + interactionsData.data.length
                      )}
                    </strong>{' '}
                    de <strong className="text-white">{interactionsData.total}</strong> interacciones válidas
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={interactionsData.offset === 0 || interactionsLoading}
                      onClick={() =>
                        loadInteractions(
                          Math.max(0, interactionsData.offset - interactionsData.limit),
                          interactionFilters
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                    >
                      <ChevronLeft size={14} /> Anterior
                    </button>
                    <button
                      disabled={
                        interactionsData.offset + interactionsData.limit >=
                          interactionsData.total || interactionsLoading
                      }
                      onClick={() =>
                        loadInteractions(
                          interactionsData.offset + interactionsData.limit,
                          interactionFilters
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                    >
                      Siguiente <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ===================================================================
              SECCIÓN 4: ANÁLISIS HISTÓRICO (SERIES, MAPAS DE CALOR Y FILTROS)
             =================================================================== */}
          {activeSection === 'historico' && (
            <div className="space-y-6">
              {/* Historical Filters Bar */}
              <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <Calendar size={18} className="text-indigo-400" />
                      Filtros de Consulta Histórica REST (<code className="mono text-xs">GET /api/historico</code>)
                    </h3>
                    <p className="text-xs text-slate-400">
                      Filtra dinámicamente las series históricas, mapas de calor y distribuciones directamente desde RedisJSON
                    </p>
                  </div>
                  {(historicoFilters.desde ||
                    historicoFilters.hasta ||
                    historicoFilters.plataforma ||
                    historicoFilters.categoria) && (
                    <button
                      onClick={() => {
                        const clean = { desde: '', hasta: '', plataforma: '', categoria: '' };
                        setHistoricoFilters(clean);
                        loadHistorico(clean);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                    >
                      Restablecer filtros históricos
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                      Fecha Desde
                    </label>
                    <input
                      type="date"
                      value={historicoFilters.desde}
                      onChange={e => {
                        const next = { ...historicoFilters, desde: e.target.value };
                        setHistoricoFilters(next);
                        loadHistorico(next);
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                      Fecha Hasta
                    </label>
                    <input
                      type="date"
                      value={historicoFilters.hasta}
                      onChange={e => {
                        const next = { ...historicoFilters, hasta: e.target.value };
                        setHistoricoFilters(next);
                        loadHistorico(next);
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                      Plataforma / Canal
                    </label>
                    <select
                      value={historicoFilters.plataforma}
                      onChange={e => {
                        const next = { ...historicoFilters, plataforma: e.target.value };
                        setHistoricoFilters(next);
                        loadHistorico(next);
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                    >
                      <option value="">Todas las plataformas</option>
                      {plataformasList.map(p => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                      Categoría / Tipo de Actividad
                    </label>
                    <select
                      value={historicoFilters.categoria}
                      onChange={e => {
                        const next = { ...historicoFilters, categoria: e.target.value };
                        setHistoricoFilters(next);
                        loadHistorico(next);
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                    >
                      <option value="">Todas las categorías</option>
                      <option value="mensaje">Mensaje</option>
                      <option value="comentario">Comentario</option>
                      <option value="reaccion">Reacción</option>
                      <option value="respuesta_encuesta">Respuesta de Encuesta</option>
                      <option value="rsvp_evento">RSVP Evento</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Historical Time Series Chart */}
              <div className="p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <TrendingUp size={18} className="text-cyan-400" />
                      Evolución Histórica de Interacciones y Reacciones por Periodo
                    </h3>
                    <p className="text-xs text-slate-400">
                      Comportamiento longitudinal calculado sobre {activeHist?.interacciones ?? 0} interacciones filtradas
                    </p>
                  </div>
                </div>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={histSerieMensual} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                      <defs>
                        <linearGradient id="colorInter" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#6366f1" stopOpacity={0.5} />
                          <stop offset="95%" stopColor="#6366f1" stopOpacity={0.0} />
                        </linearGradient>
                        <linearGradient id="colorReac" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.45} />
                          <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis dataKey="periodo" stroke="#94a3b8" fontSize={12} />
                      <YAxis stroke="#94a3b8" fontSize={12} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          borderColor: '#334155',
                          borderRadius: '12px'
                        }}
                      />
                      <Legend />
                      <Area
                        type="monotone"
                        dataKey="interacciones"
                        name="Interacciones"
                        stroke="#6366f1"
                        strokeWidth={2.5}
                        fillOpacity={1}
                        fill="url(#colorInter)"
                      />
                      <Area
                        type="monotone"
                        dataKey="reacciones"
                        name="Reacciones Recibidas"
                        stroke="#06b6d4"
                        strokeWidth={2}
                        fillOpacity={1}
                        fill="url(#colorReac)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Two Heatmaps Row */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Heatmap 1: Día de la Semana x Franja Horaria */}
                <div className="p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <div className="mb-4">
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <Flame size={18} className="text-amber-400" />
                      Mapa de Calor: Día de la Semana × Franja Horaria
                    </h3>
                    <p className="text-xs text-slate-400">
                      Concentración horaria de interacciones reales en RedisJSON
                    </p>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="text-slate-400">
                          <th className="py-2 px-2 text-left">Día</th>
                          {FRANJAS_HORARIAS.map(f => (
                            <th key={f} className="py-2 px-2 text-center mono">
                              {f}
                            </th>
                          ))}
                          <th className="py-2 px-2 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {histHeatmapDiaHora.map(row => (
                          <tr key={row.dia} className="border-t border-slate-800/60">
                            <td className="py-2.5 px-2 font-bold text-slate-200">{row.dia}</td>
                            {FRANJAS_HORARIAS.map(f => {
                              const val = row[f] || 0;
                              return (
                                <td key={f} className="p-1 text-center">
                                  <div
                                    className="py-2 rounded-lg mono font-semibold text-white transition"
                                    style={{
                                      backgroundColor: heatColor(val, maxHeatDiaHora),
                                      border: '1px solid rgba(148, 163, 184, 0.12)'
                                    }}
                                  >
                                    {val}
                                  </div>
                                </td>
                              );
                            })}
                            <td className="py-2.5 px-2 text-right mono font-bold text-indigo-300">
                              {row.total}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Heatmap 2: Plataforma (Canal) x Tipo de Actividad */}
                <div className="p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <div className="mb-4">
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <Flame size={18} className="text-cyan-400" />
                      Mapa de Calor: Plataforma × Categoría de Actividad
                    </h3>
                    <p className="text-xs text-slate-400">
                      Intensidad cruzada entre canal de comunicación y tipo de interacción
                    </p>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="text-slate-400">
                          <th className="py-2 px-2 text-left">Plataforma</th>
                          <th className="py-2 px-2 text-center">Mensaje</th>
                          <th className="py-2 px-2 text-center">Comentario</th>
                          <th className="py-2 px-2 text-center">Reacción</th>
                          <th className="py-2 px-2 text-center">Encuesta</th>
                          <th className="py-2 px-2 text-center">RSVP</th>
                          <th className="py-2 px-2 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {histHeatmapCanalTipo.map(row => (
                          <tr key={row.canal} className="border-t border-slate-800/60">
                            <td className="py-2.5 px-2 font-bold text-slate-200">{row.canal}</td>
                            {['mensaje', 'comentario', 'reaccion', 'respuesta_encuesta', 'rsvp_evento'].map(k => {
                              const val = row[k] || 0;
                              return (
                                <td key={k} className="p-1 text-center">
                                  <div
                                    className="py-2 rounded-lg mono font-semibold text-white"
                                    style={{
                                      backgroundColor: heatColor(val, maxHeatCanalTipo),
                                      border: '1px solid rgba(148, 163, 184, 0.12)'
                                    }}
                                  >
                                    {val}
                                  </div>
                                </td>
                              );
                            })}
                            <td className="py-2.5 px-2 text-right mono font-bold text-cyan-300">
                              {row.total}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Additional Historical Breakdowns: Temas & Dispositivos */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <h3 className="text-base font-bold text-white mb-1">
                    Interacciones por Tema de Conversación
                  </h3>
                  <p className="text-xs text-slate-400 mb-4">
                    Tópicos predominantes en las interacciones filtradas
                  </p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={histPorTema}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis dataKey="nombre" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '10px'
                          }}
                        />
                        <Bar dataKey="valor" name="Interacciones" fill="#10b981" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <h3 className="text-base font-bold text-white mb-1">
                    Distribución por Dispositivo de Acceso
                  </h3>
                  <p className="text-xs text-slate-400 mb-4">
                    Terminales utilizadas en las interacciones registradas
                  </p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={histPorDispositivo}
                          dataKey="valor"
                          nameKey="nombre"
                          cx="50%"
                          cy="50%"
                          innerRadius={50}
                          outerRadius={85}
                          paddingAngle={4}
                        >
                          {histPorDispositivo.map((_, idx) => (
                            <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '10px'
                          }}
                        />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ===================================================================
              SECCIÓN 5: CALIDAD DE DATOS (ETL, CUARENTENA & EVIDENCIAS POSTMAN)
             =================================================================== */}
          {activeSection === 'calidad' && (
            <div className="space-y-6">
              {/* ETL Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <div className="text-xs font-semibold text-slate-400 uppercase">
                    Registros CSV Recibidos
                  </div>
                  <div className="my-2 text-2xl font-extrabold text-white">
                    {(
                      (stats?.calidad_datos?.registros_recibidos?.usuarios ?? 1068) +
                      (stats?.calidad_datos?.registros_recibidos?.interacciones ?? 1000)
                    ).toLocaleString('es-MX')}
                  </div>
                  <div className="text-xs text-slate-400">
                    1,068 usuarios + 1,000 interacciones brutas
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <div className="text-xs font-semibold text-emerald-400 uppercase">
                    Registros Aceptados en Redis
                  </div>
                  <div className="my-2 text-2xl font-extrabold text-white">
                    {(
                      (stats?.calidad_datos?.registros_aceptados?.usuarios ?? 1068) +
                      (stats?.calidad_datos?.registros_aceptados?.interacciones ?? 201)
                    ).toLocaleString('es-MX')}
                  </div>
                  <div className="text-xs text-slate-400">
                    {stats?.usuarios ?? 1068} usuarios y {stats?.interacciones ?? 201} interacciones
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <div className="text-xs font-semibold text-cyan-400 uppercase">
                    Transformaciones &amp; Completado
                  </div>
                  <div className="my-2 text-2xl font-extrabold text-white">
                    {(
                      (stats?.calidad_datos?.transformaciones?.longitudes_corregidas ?? 144) +
                      (stats?.calidad_datos?.transformaciones?.coordenadas_usuarios_completadas ?? 104) +
                      (stats?.calidad_datos?.transformaciones?.etiquetas_completadas ?? 231) +
                      (stats?.calidad_datos?.transformaciones
                        ?.ubicaciones_omitidas_sin_consentimiento ?? 171)
                    ).toLocaleString('es-MX')}
                  </div>
                  <div className="text-xs text-slate-400">
                    144 longitudes + 104 coords + 231 etiquetas + 171 priv.
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <div className="text-xs font-semibold text-rose-400 uppercase">
                    En Cuarentena (Rechazados)
                  </div>
                  <div className="my-2 text-2xl font-extrabold text-rose-300">
                    {(stats?.calidad_datos?.registros_rechazados ?? 793).toLocaleString('es-MX')}
                  </div>
                  <div className="text-xs text-slate-400">
                    793 interacciones sin usuario vinculado en padrón
                  </div>
                </div>
              </div>

              {/* Quarantine Table & Postman Evidence Assistant */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Quarantine Records Table */}
                <div className="lg:col-span-7 p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90">
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div>
                      <h3 className="text-base font-bold text-white flex items-center gap-2">
                        <AlertTriangle size={18} className="text-amber-400" />
                        Registros en Cuarentena (<code className="mono text-xs">community360:rechazado:*</code>)
                      </h3>
                      <p className="text-xs text-slate-400">
                        Bitácora auditable de registros descartados durante el proceso ETL
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                    <input
                      type="text"
                      value={quarantineFilters.search}
                      onChange={e => {
                        const next = { ...quarantineFilters, search: e.target.value, offset: 0 };
                        setQuarantineFilters(next);
                        loadCalidad(next);
                      }}
                      placeholder="Buscar por ID de interacción o usuario..."
                      className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                    />
                    <select
                      value={quarantineFilters.motivo}
                      onChange={e => {
                        const next = { ...quarantineFilters, motivo: e.target.value, offset: 0 };
                        setQuarantineFilters(next);
                        loadCalidad(next);
                      }}
                      className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200"
                    >
                      <option value="">Todos los motivos de rechazo</option>
                      {Object.entries(stats?.calidad_datos?.motivos_rechazo || {}).map(
                        ([motivo, count]) => (
                          <option key={motivo} value={motivo}>
                            {motivo} ({count})
                          </option>
                        )
                      )}
                    </select>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-950/90 text-slate-400 uppercase">
                        <tr>
                          <th className="py-2.5 px-3">Clave Auditoría</th>
                          <th className="py-2.5 px-3">Origen</th>
                          <th className="py-2.5 px-3">ID Registro</th>
                          <th className="py-2.5 px-3">Usuario Ref.</th>
                          <th className="py-2.5 px-3">Motivo de Cuarentena</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {(calidadData?.cuarentena?.data || []).map(r => (
                          <tr key={r.id_registro} className="hover:bg-rose-500/5">
                            <td className="py-2.5 px-3 mono text-slate-400">{r.id_registro}</td>
                            <td className="py-2.5 px-3 capitalize">{r.tipo_origen}</td>
                            <td className="py-2.5 px-3 mono font-bold text-rose-300">
                              {r.identificador}
                            </td>
                            <td className="py-2.5 px-3 mono text-slate-300">
                              {r.id_usuario || '—'}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30 font-semibold text-[11px]">
                                {r.motivo}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Quarantine Pagination */}
                  <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
                    <div>
                      Total en cuarentena:{' '}
                      <strong className="text-white">
                        {calidadData?.cuarentena?.total ?? 799}
                      </strong>
                    </div>
                    <div className="flex gap-2">
                      <button
                        disabled={(quarantineFilters.offset || 0) === 0 || calidadLoading}
                        onClick={() => {
                          const next = {
                            ...quarantineFilters,
                            offset: Math.max(0, quarantineFilters.offset - quarantineFilters.limit)
                          };
                          setQuarantineFilters(next);
                          loadCalidad(next);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 disabled:opacity-40 cursor-pointer"
                      >
                        Anterior
                      </button>
                      <button
                        disabled={
                          (quarantineFilters.offset || 0) + (quarantineFilters.limit || 15) >=
                            (calidadData?.cuarentena?.total || 0) || calidadLoading
                        }
                        onClick={() => {
                          const next = {
                            ...quarantineFilters,
                            offset: quarantineFilters.offset + quarantineFilters.limit
                          };
                          setQuarantineFilters(next);
                          loadCalidad(next);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 disabled:opacity-40 cursor-pointer"
                      >
                        Siguiente
                      </button>
                    </div>
                  </div>
                </div>

                {/* Postman Demonstration Evidence Guide (Read-only helper) */}
                <div className="lg:col-span-5 p-6 rounded-2xl bg-slate-900/75 border border-slate-800/90 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <FileCheck2 size={18} className="text-indigo-400" />
                      Guía de Evidencias para Postman
                    </h3>
                    <button
                      onClick={() => copyToClipboard(token, 'Token JWT Bearer')}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Copy size={13} />
                      <span>Copiar JWT</span>
                    </button>
                  </div>

                  <p className="text-xs text-slate-400 leading-relaxed">
                    Utiliza estos endpoints en <strong>Postman</strong> con el header{' '}
                    <code className="mono text-indigo-300">Authorization: Bearer &lt;JWT&gt;</code> para demostrar las modificaciones en vivo ante el jurado o docente:
                  </p>

                  {/* POST example */}
                  <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-400 mono">
                        1. POST {API_URL}/api/interacciones
                      </span>
                      <button
                        onClick={() =>
                          copyToClipboard(
                            JSON.stringify(
                              {
                                id_interaccion: 'I900501',
                                id_usuario: 'U000001',
                                timestamp: new Date().toISOString(),
                                canal: 'Discord',
                                tipo: 'mensaje',
                                texto: 'Demostración en tiempo real desde Postman hacia RedisJSON',
                                tema: 'Arte Digital',
                                sentimiento: 0.85,
                                idioma: 'es',
                                dispositivo: 'Desktop',
                                reacciones_recibidas: 24,
                                etiquetas: ['postman', 'realtime', 'community360']
                              },
                              null,
                              2
                            ),
                            'JSON POST'
                          )
                        }
                        className="text-[11px] text-indigo-400 hover:text-indigo-300 font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Copy size={12} /> Copiar Body JSON
                      </button>
                    </div>
                    <pre className="text-[11px] mono text-slate-300 overflow-x-auto leading-snug">
{`{
  "id_interaccion": "I900501",
  "id_usuario": "U000001",
  "timestamp": "2026-11-21T20:00:00.000Z",
  "canal": "Discord",
  "tipo": "mensaje",
  "texto": "Demostración en tiempo real desde Postman",
  "tema": "Arte Digital",
  "sentimiento": 0.85,
  "idioma": "es",
  "dispositivo": "Desktop",
  "reacciones_recibidas": 24,
  "etiquetas": ["postman", "realtime"]
}`}
                    </pre>
                  </div>

                  {/* PUT example */}
                  <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-cyan-400 mono">
                        2. PUT {API_URL}/api/interacciones/I900501
                      </span>
                      <button
                        onClick={() =>
                          copyToClipboard(
                            JSON.stringify(
                              {
                                canal: 'Telegram',
                                tipo: 'comentario',
                                texto: 'Interacción actualizada en vivo vía PUT desde Postman',
                                sentimiento: 0.95,
                                reacciones_recibidas: 42
                              },
                              null,
                              2
                            ),
                            'JSON PUT'
                          )
                        }
                        className="text-[11px] text-indigo-400 hover:text-indigo-300 font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Copy size={12} /> Copiar Body JSON
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Actualiza canal, tipo, reacciones o sentimiento y recalcula gráficas al instante (`200 OK`).
                    </p>
                  </div>

                  {/* DELETE example */}
                  <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
                    <div className="text-xs font-bold text-rose-400 mono">
                      3. DELETE {API_URL}/api/interacciones/I900501
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Elimina el documento de RedisJSON (`204 No Content`) y descuenta los indicadores en vivo por WebSocket.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* TOAST NOTIFICATIONS */}
      <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm">
        {toasts.map(t => (
          <div
            key={t.id}
            className={`px-4 py-3 rounded-xl shadow-2xl border backdrop-blur-md flex items-center gap-2.5 text-xs font-semibold ${
              t.type === 'error'
                ? 'bg-rose-950/90 border-rose-500/40 text-rose-200'
                : 'bg-slate-900/95 border-emerald-500/40 text-emerald-200'
            }`}
          >
            <CheckCircle2 size={16} className="shrink-0" />
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
