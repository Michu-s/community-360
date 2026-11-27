require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const {
  client,
  connect,
  getLastRedisError,
  key,
  indexes,
  get,
  put,
  refreshStats,
  memCache,
  ensureHydrated,
  computeAnalyticsFromDocs
} = require('./shared');

const app = express();
const server = http.createServer(app);
const FRONTEND = process.env.CLIENT_URL || 'http://localhost:5173';
const JWT_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32
    ? process.env.JWT_SECRET
    : '6f3f7175573cde6360ac221379873359f5d24fed97193b6c16eb55c785e796e8';

const allowedOrigins = FRONTEND.split(',')
  .map(u => u.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const corsOriginHandler = (origin, callback) => {
  if (!origin) return callback(null, true);
  const cleanOrigin = origin.replace(/\/+$/, '');
  if (
    allowedOrigins.includes('*') ||
    allowedOrigins.includes(cleanOrigin) ||
    cleanOrigin.endsWith('.vercel.app') ||
    cleanOrigin === 'http://localhost:5173'
  ) {
    return callback(null, true);
  }
  return callback(null, true);
};

app.use(cors({ origin: corsOriginHandler }));
app.use(express.json({ limit: '64kb' }));

const io = new Server(server, { cors: { origin: corsOriginHandler } });
const tokenUser = token => jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });

function auth(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const claims = tokenUser(token);
    if (claims.role !== 'admin') return res.status(403).json({ error: 'Sin permiso' });
    req.user = claims;
    next();
  } catch {
    return res.status(401).json({ error: 'Token inválido o vencido' });
  }
}

io.use((socket, next) => {
  try {
    const rawToken =
      socket.handshake.auth?.token ||
      (socket.handshake.headers?.authorization || '').replace(/^Bearer\s+/i, '') ||
      socket.handshake.query?.token;
    const u = tokenUser(rawToken);
    if (u.role !== 'admin') throw Error();
    socket.user = u;
    next();
  } catch {
    next(new Error('No autorizado'));
  }
});

io.on('connection', socket => {
  socket.join('administradores');
});

app.get('/health', (req, res) => res.json({ ok: true, service: 'community360' }));

app.get('/health/redis', async (req, res) => {
  try {
    await connect();
    const pong = await client.ping();
    const jsonSupport = await client.sendCommand(['COMMAND', 'INFO', 'JSON.SET']);
    const ok = pong === 'PONG' && Array.isArray(jsonSupport) && jsonSupport[0] !== null;
    res.status(ok ? 200 : 503).json({
      ok,
      redis: pong === 'PONG' ? 'connected' : 'unavailable',
      redis_json: ok ? 'available' : 'unavailable'
    });
  } catch (e) {
    console.error('Redis health:', e.message);
    res.status(503).json({
      ok: false,
      redis: 'unavailable',
      error: e.message,
      last_error: getLastRedisError()
    });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { usuario, password } = req.body || {};
  if (typeof usuario !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Credenciales requeridas' });
  }
  await connect();
  const admin = await get('admin', usuario);
  if (!admin || !(await bcrypt.compare(password, admin.password_hash))) {
    return res.status(401).json({ error: 'Credenciales inválidas' });
  }
  const token = jwt.sign({ sub: usuario, role: 'admin' }, JWT_SECRET, {
    expiresIn: '4h',
    algorithm: 'HS256'
  });
  res.json({ token, expires_in: '4h' });
});

app.use('/api', auth);

// Estadísticas generales e indicadores dinámicos
app.get('/api/estadisticas', async (req, res) => {
  if (req.query.refresh === 'true') {
    await ensureHydrated(true);
    return res.json(await refreshStats());
  }
  await ensureHydrated(false);
  const cached = await get('estadisticas', 'general');
  if (cached && cached.participacion && cached.historico && cached.calidad_datos) {
    return res.json(cached);
  }
  res.json(await refreshStats());
});

// Consulta histórica filtrable por fechas, plataformas y categorías
app.get('/api/historico', async (req, res) => {
  await ensureHydrated(false);
  const { desde, hasta, plataforma, categoria, tema } = req.query;

  let interactions = Array.from(memCache.interactions.values());
  let users = Array.from(memCache.users.values());

  if (desde) {
    const dDesde = new Date(`${desde}T00:00:00.000Z`);
    if (!Number.isNaN(dDesde.getTime())) {
      interactions = interactions.filter(x => new Date(x.timestamp) >= dDesde);
      users = users.filter(u => new Date(u.fecha_ingreso) >= dDesde);
    }
  }
  if (hasta) {
    const dHasta = new Date(`${hasta}T23:59:59.999Z`);
    if (!Number.isNaN(dHasta.getTime())) {
      interactions = interactions.filter(x => new Date(x.timestamp) <= dHasta);
      users = users.filter(u => new Date(u.fecha_ingreso) <= dHasta);
    }
  }
  if (plataforma) {
    interactions = interactions.filter(x => x.canal === plataforma);
    users = users.filter(u => u.plataforma_principal === plataforma);
  }
  if (categoria) {
    interactions = interactions.filter(x => x.tipo === categoria);
  }
  if (tema) {
    interactions = interactions.filter(x => x.tema === tema);
  }

  const computed = computeAnalyticsFromDocs(
    users,
    interactions,
    Array.from(memCache.rejected.values()),
    memCache.latestEtl
  );

  res.json({
    filtros_aplicados: {
      desde: desde || null,
      hasta: hasta || null,
      plataforma: plataforma || null,
      categoria: categoria || null,
      tema: tema || null
    },
    ...computed
  });
});

// Calidad de datos, bitácora ETL y cuarentena
app.get('/api/calidad-datos', async (req, res) => {
  await ensureHydrated(false);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const motivoFilter = (req.query.motivo || '').trim();
  const search = (req.query.search || '').trim().toLowerCase();

  let rejectedList = Array.from(memCache.rejected.entries()).map(([id_registro, doc]) => ({
    id_registro,
    ...doc
  }));

  if (motivoFilter) {
    rejectedList = rejectedList.filter(r => r.motivo === motivoFilter);
  }
  if (search) {
    rejectedList = rejectedList.filter(r =>
      `${r.identificador || ''} ${r.id_usuario || ''} ${r.motivo || ''} ${r.tipo_origen || ''}`
        .toLowerCase()
        .includes(search)
    );
  }

  const stats = await refreshStats();
  res.json({
    resumen: stats.calidad_datos,
    consentimiento_privacidad: stats.consentimiento_privacidad,
    cuarentena: {
      total: rejectedList.length,
      offset,
      limit,
      data: rejectedList.slice(offset, offset + limit)
    }
  });
});

// Usuarios con paginación y filtros dinámicos
app.get('/api/usuarios', async (req, res) => {
  await ensureHydrated(false);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const { search, plataforma, interes, estatus, consentimiento } = req.query;

  let list = Array.from(memCache.users.values()).sort((a, b) =>
    a.id_usuario.localeCompare(b.id_usuario)
  );

  if (plataforma) list = list.filter(u => u.plataforma_principal === plataforma);
  if (interes) list = list.filter(u => u.interes_principal === interes);
  if (estatus) list = list.filter(u => (u.estatus || '').toLowerCase() === estatus.toLowerCase());
  if (consentimiento) list = list.filter(u => u.consentimiento_datos === consentimiento);
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(u =>
      `${u.id_usuario} ${u.alias} ${u.especie_fursona} ${u.interes_principal} ${u.plataforma_principal} ${u.pais || ''} ${u.ciudad || ''}`
        .toLowerCase()
        .includes(q)
    );
  }

  res.json({
    total: list.length,
    offset,
    limit,
    data: list.slice(offset, offset + limit)
  });
});

// Interacciones con paginación y filtros por fecha, plataforma y categoría
app.get('/api/interacciones', async (req, res) => {
  await ensureHydrated(false);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const { search, canal, tipo, tema, desde, hasta } = req.query;

  let list = Array.from(memCache.interactions.values()).sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp)
  );

  if (canal) list = list.filter(x => x.canal === canal);
  if (tipo) list = list.filter(x => x.tipo === tipo);
  if (tema) list = list.filter(x => x.tema === tema);
  if (desde) {
    const dDesde = new Date(`${desde}T00:00:00.000Z`);
    if (!Number.isNaN(dDesde.getTime())) {
      list = list.filter(x => new Date(x.timestamp) >= dDesde);
    }
  }
  if (hasta) {
    const dHasta = new Date(`${hasta}T23:59:59.999Z`);
    if (!Number.isNaN(dHasta.getTime())) {
      list = list.filter(x => new Date(x.timestamp) <= dHasta);
    }
  }
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(x =>
      `${x.id_interaccion} ${x.id_usuario} ${x.canal} ${x.tipo} ${x.tema || ''} ${x.texto || ''} ${(x.etiquetas || []).join(' ')}`
        .toLowerCase()
        .includes(q)
    );
  }

  res.json({
    total: list.length,
    offset,
    limit,
    data: list.slice(offset, offset + limit)
  });
});

const validId = (v, prefix) => typeof v === 'string' && new RegExp(`^${prefix}[0-9]{4,12}$`).test(v);

function cleanInteraction(input) {
  const {
    id_interaccion,
    id_usuario,
    timestamp,
    canal,
    tipo,
    texto,
    tema,
    sentimiento,
    idioma,
    dispositivo,
    reacciones_recibidas,
    etiquetas
  } = input || {};
  if (!validId(id_interaccion, 'I') || !validId(id_usuario, 'U')) {
    throw Error('ID de interacción o usuario inválido');
  }
  if (!timestamp || Number.isNaN(Date.parse(timestamp))) throw Error('Fecha inválida');
  if (!['mensaje', 'comentario', 'reaccion', 'respuesta_encuesta', 'rsvp_evento'].includes(tipo)) {
    throw Error('Tipo inválido');
  }
  if (typeof canal !== 'string' || !canal.trim()) throw Error('Canal obligatorio');
  const sr = Number(sentimiento ?? 0);
  const n = Number(reacciones_recibidas ?? 0);
  if (!Number.isFinite(sr) || sr < -1 || sr > 1 || !Number.isInteger(n) || n < 0) {
    throw Error('Sentimiento o reacciones inválidos');
  }
  if (
    etiquetas !== undefined &&
    (!Array.isArray(etiquetas) || etiquetas.some(t => typeof t !== 'string'))
  ) {
    throw Error('Etiquetas deben ser arreglo');
  }
  const content = typeof texto === 'string' ? texto.trim() : '';
  return {
    id_interaccion,
    id_usuario,
    timestamp: new Date(timestamp).toISOString(),
    canal: canal.trim(),
    tipo,
    texto: content,
    tema: typeof tema === 'string' ? tema : '',
    sentimiento: sr,
    idioma: typeof idioma === 'string' ? idioma : '',
    dispositivo: typeof dispositivo === 'string' ? dispositivo : '',
    longitud_texto: content.length,
    reacciones_recibidas: n,
    etiquetas: etiquetas || []
  };
  // Ubicación enviada por clientes se descarta siempre.
}

async function publish(eventoDetalle = null) {
  const stats = await refreshStats();
  io.to('administradores').emit('estadisticas:actualizadas', stats);
  if (eventoDetalle) {
    io.to('administradores').emit('interacciones:evento', {
      ...eventoDetalle,
      estadisticas: stats,
      emitido_en: new Date().toISOString()
    });
  }
  return stats;
}

// POST /api/interacciones (ejecutado desde Postman durante la demostración)
app.post('/api/interacciones', async (req, res) => {
  try {
    await ensureHydrated(false);
    const d = cleanInteraction(req.body);
    if (!(await get('usuario', d.id_usuario))) {
      return res.status(422).json({ error: 'Usuario inexistente' });
    }
    if (await get('interaccion', d.id_interaccion)) {
      return res.status(409).json({ error: 'Interacción duplicada' });
    }
    await put('interaccion', d.id_interaccion, d);
    await client.sAdd(indexes.interactions, d.id_interaccion);
    memCache.interactions.set(d.id_interaccion, d);
    await publish({ accion: 'POST', id_interaccion: d.id_interaccion, interaccion: d });
    res.status(201).json(d);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// PUT /api/interacciones/:id (ejecutado desde Postman durante la demostración)
app.put('/api/interacciones/:id', async (req, res) => {
  try {
    await ensureHydrated(false);
    const old = await get('interaccion', req.params.id);
    if (!old) return res.status(404).json({ error: 'No encontrada' });
    const d = cleanInteraction({ ...old, ...req.body, id_interaccion: req.params.id });
    if (!(await get('usuario', d.id_usuario))) {
      return res.status(422).json({ error: 'Usuario inexistente' });
    }
    await put('interaccion', req.params.id, d);
    memCache.interactions.set(req.params.id, d);
    await publish({ accion: 'PUT', id_interaccion: req.params.id, interaccion: d });
    res.json(d);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// DELETE /api/interacciones/:id (ejecutado desde Postman durante la demostración)
app.delete('/api/interacciones/:id', async (req, res) => {
  await ensureHydrated(false);
  const existing = await get('interaccion', req.params.id);
  if (!existing) return res.status(404).json({ error: 'No encontrada' });
  await client.del(key('interaccion', req.params.id));
  await client.sRem(indexes.interactions, req.params.id);
  memCache.interactions.delete(req.params.id);
  await publish({ accion: 'DELETE', id_interaccion: req.params.id, interaccion: existing });
  res.status(204).end();
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Error interno' });
});

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log('API COMMUNITY 360 escuchando en puerto', PORT);
  connect()
    .then(async () => {
      console.log('Hidratando caché desde RedisJSON...');
      await ensureHydrated(true);
      await refreshStats();
      console.log('Caché RedisJSON hidratada correctamente.');
    })
    .catch(e => {
      console.error('Aviso: error inicial al conectar con Redis:', e.message);
    });
});
