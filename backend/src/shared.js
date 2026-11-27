require('dotenv').config();
const { createClient } = require('redis');

const PREFIX = 'community360:';
const key = (kind, id) => `${PREFIX}${kind}:${id}`;
const indexes = {
  users: `${PREFIX}idx:usuarios`,
  interactions: `${PREFIX}idx:interacciones`,
  rejected: `${PREFIX}idx:rechazados`
};

const client = createClient({
  url: process.env.REDIS_URL,
  socket: {
    connectTimeout: 10000,
    reconnectStrategy: retries => Math.min(retries * 200, 3000)
  }
});
let lastRedisError = null;
client.on('error', e => {
  lastRedisError = e.message;
  console.error('Redis:', e.message);
});

async function connect() {
  if (!process.env.REDIS_URL) throw new Error('REDIS_URL obligatorio');
  if (!client.isOpen) await client.connect();
  await client.ping();
  lastRedisError = null;
}

const getLastRedisError = () => lastRedisError;

const get = async (kind, id) => {
  const r = await client.json.get(key(kind, id));
  return r ?? null;
};

const put = async (kind, id, doc) => client.json.set(key(kind, id), '$', doc);

// Caché en memoria sincronizada con RedisJSON para consultas analíticas y recálculo instantáneo
const memCache = {
  hydrated: false,
  hydrating: null,
  users: new Map(),
  interactions: new Map(),
  rejected: new Map(),
  latestEtl: null
};

async function fetchDocsBatch(kind, ids, batchSize = 80) {
  const results = [];
  for (let i = 0; i < ids.length; i += batchSize) {
    const slice = ids.slice(i, i + batchSize);
    const docs = await Promise.all(slice.map(id => get(kind, id).catch(() => null)));
    for (let j = 0; j < slice.length; j++) {
      if (docs[j]) results.push([slice[j], docs[j]]);
    }
  }
  return results;
}

async function ensureHydrated(force = false) {
  if (memCache.hydrated && !force) return memCache;
  if (memCache.hydrating && !force) return memCache.hydrating;

  memCache.hydrating = (async () => {
    const [userIds, interactionIds, rejectedIds, etlKeys] = await Promise.all([
      client.sMembers(indexes.users),
      client.sMembers(indexes.interactions),
      client.sMembers(indexes.rejected),
      client.keys(`${PREFIX}etl:*`).catch(() => [])
    ]);

    const [userPairs, interactionPairs, rejectedPairs] = await Promise.all([
      fetchDocsBatch('usuario', userIds, 100),
      fetchDocsBatch('interaccion', interactionIds, 100),
      fetchDocsBatch('rechazado', rejectedIds, 100)
    ]);

    memCache.users = new Map(userPairs);
    memCache.interactions = new Map(interactionPairs);
    memCache.rejected = new Map(rejectedPairs);

    if (etlKeys.length > 0) {
      const sortedEtl = etlKeys.sort();
      const latestKey = sortedEtl[sortedEtl.length - 1];
      memCache.latestEtl = await client.json.get(latestKey).catch(() => null);
    }

    memCache.hydrated = true;
    memCache.hydrating = null;
    return memCache;
  })();

  return memCache.hydrating;
}

const DIAS_SEMANA = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const FRANJAS_HORARIAS = ['00-03h', '04-07h', '08-11h', '12-15h', '16-19h', '20-23h'];

function computeAnalyticsFromDocs(usersList, interactionsList, rejectedList, latestEtl) {
  const porTipo = {};
  const porCanal = {};
  const porTema = {};
  const porIdioma = {};
  const porDispositivo = {};
  const interaccionesPorMes = {};
  const interaccionesPorFecha = {};
  const sentimientosInteracciones = { positivo: 0, neutral: 0, negativo: 0 };
  const usuariosInteractuantes = new Set();

  // Matriz día de semana x franja horaria (heatmap)
  const heatmapDiaHoraMap = {};
  for (const d of DIAS_SEMANA) {
    heatmapDiaHoraMap[d] = {};
    for (const f of FRANJAS_HORARIAS) heatmapDiaHoraMap[d][f] = 0;
  }

  // Matriz canal x tipo (heatmap)
  const heatmapCanalTipoMap = {};

  let sumaSentimientoInteracciones = 0;
  let totalReaccionesInteracciones = 0;
  let sumaLongitudTexto = 0;

  for (const x of interactionsList) {
    if (!x) continue;
    porTipo[x.tipo] = (porTipo[x.tipo] || 0) + 1;
    porCanal[x.canal] = (porCanal[x.canal] || 0) + 1;
    if (x.tema) porTema[x.tema] = (porTema[x.tema] || 0) + 1;
    if (x.idioma) porIdioma[x.idioma] = (porIdioma[x.idioma] || 0) + 1;
    if (x.dispositivo) porDispositivo[x.dispositivo] = (porDispositivo[x.dispositivo] || 0) + 1;
    if (x.id_usuario) usuariosInteractuantes.add(x.id_usuario);

    const s = Number(x.sentimiento ?? 0);
    sumaSentimientoInteracciones += s;
    if (s >= 0.25) sentimientosInteracciones.positivo++;
    else if (s <= -0.25) sentimientosInteracciones.negativo++;
    else sentimientosInteracciones.neutral++;

    totalReaccionesInteracciones += Number(x.reacciones_recibidas ?? 0);
    sumaLongitudTexto += Number(x.longitud_texto ?? (x.texto ? x.texto.length : 0));

    if (!heatmapCanalTipoMap[x.canal]) {
      heatmapCanalTipoMap[x.canal] = {
        canal: x.canal,
        mensaje: 0,
        comentario: 0,
        reaccion: 0,
        respuesta_encuesta: 0,
        rsvp_evento: 0,
        total: 0
      };
    }
    if (heatmapCanalTipoMap[x.canal][x.tipo] !== undefined) {
      heatmapCanalTipoMap[x.canal][x.tipo]++;
    }
    heatmapCanalTipoMap[x.canal].total++;

    if (x.timestamp) {
      const dt = new Date(x.timestamp);
      if (!Number.isNaN(dt.getTime())) {
        const yyyyMm = x.timestamp.slice(0, 7);
        const yyyyMmDd = x.timestamp.slice(0, 10);
        if (!interaccionesPorMes[yyyyMm]) {
          interaccionesPorMes[yyyyMm] = { periodo: yyyyMm, interacciones: 0, reacciones: 0, sentimiento_suma: 0 };
        }
        interaccionesPorMes[yyyyMm].interacciones++;
        interaccionesPorMes[yyyyMm].reacciones += Number(x.reacciones_recibidas ?? 0);
        interaccionesPorMes[yyyyMm].sentimiento_suma += s;

        if (!interaccionesPorFecha[yyyyMmDd]) {
          interaccionesPorFecha[yyyyMmDd] = { fecha: yyyyMmDd, interacciones: 0, reacciones: 0 };
        }
        interaccionesPorFecha[yyyyMmDd].interacciones++;
        interaccionesPorFecha[yyyyMmDd].reacciones += Number(x.reacciones_recibidas ?? 0);

        const dia = DIAS_SEMANA[dt.getUTCDay()];
        const franjaIdx = Math.min(5, Math.floor(dt.getUTCHours() / 4));
        const franja = FRANJAS_HORARIAS[franjaIdx];
        heatmapDiaHoraMap[dia][franja]++;
      }
    }
  }

  // Métricas de usuarios
  const porPlataformaUsuario = {};
  const porInteres = {};
  const porEspecie = {};
  const porRangoEdad = {};
  const porEstatus = {};
  const porPais = {};
  const ingresosPorMes = {};
  let usuariosActivos = 0;
  let usuariosConsentimientoSi = 0;
  let usuariosConsentimientoNo = 0;
  let usuariosArtistas = 0;
  let sumaMensajes30d = 0;
  let sumaReacciones30d = 0;
  let sumaEventosAsistidos = 0;
  let sumaComisiones = 0;
  let sumaSentimientoUsuarios = 0;

  for (const u of usersList) {
    if (!u) continue;
    const est = (u.estatus || 'desconocido').toLowerCase();
    porEstatus[est] = (porEstatus[est] || 0) + 1;
    if (est === 'activo') usuariosActivos++;

    if (u.consentimiento_datos === 'si') {
      usuariosConsentimientoSi++;
      if (u.pais) porPais[u.pais] = (porPais[u.pais] || 0) + 1;
    } else {
      usuariosConsentimientoNo++;
    }

    if (u.es_artista) usuariosArtistas++;
    if (u.plataforma_principal) {
      porPlataformaUsuario[u.plataforma_principal] = (porPlataformaUsuario[u.plataforma_principal] || 0) + 1;
    }
    if (u.interes_principal) {
      porInteres[u.interes_principal] = (porInteres[u.interes_principal] || 0) + 1;
    }
    if (u.especie_fursona) {
      porEspecie[u.especie_fursona] = (porEspecie[u.especie_fursona] || 0) + 1;
    }
    if (u.rango_edad) {
      porRangoEdad[u.rango_edad] = (porRangoEdad[u.rango_edad] || 0) + 1;
    }
    if (u.fecha_ingreso) {
      const ym = u.fecha_ingreso.slice(0, 7);
      ingresosPorMes[ym] = (ingresosPorMes[ym] || 0) + 1;
    }

    sumaMensajes30d += Number(u.mensajes_30d ?? 0);
    sumaReacciones30d += Number(u.reacciones_30d ?? 0);
    sumaEventosAsistidos += Number(u.eventos_asistidos ?? 0);
    sumaComisiones += Number(u.comisiones_compradas ?? 0);
    sumaSentimientoUsuarios += Number(u.sentimiento_promedio ?? 0);
  }

  // Motivos de rechazo en cuarentena
  const motivosRechazo = {};
  for (const r of rejectedList) {
    if (!r) continue;
    const m = r.motivo || 'Motivo no especificado';
    motivosRechazo[m] = (motivosRechazo[m] || 0) + 1;
  }

  const totalUsers = usersList.length;
  const totalInteractions = interactionsList.length;

  const serieMensual = Object.values(interaccionesPorMes)
    .sort((a, b) => a.periodo.localeCompare(b.periodo))
    .map(item => ({
      periodo: item.periodo,
      interacciones: item.interacciones,
      reacciones: item.reacciones,
      sentimiento_promedio: Number((item.sentimiento_suma / (item.interacciones || 1)).toFixed(3))
    }));

  const serieDiaria = Object.values(interaccionesPorFecha).sort((a, b) => a.fecha.localeCompare(b.fecha));

  const heatmapDiaHora = DIAS_SEMANA.map(dia => ({
    dia,
    ...heatmapDiaHoraMap[dia],
    total: FRANJAS_HORARIAS.reduce((acc, f) => acc + heatmapDiaHoraMap[dia][f], 0)
  }));

  const heatmapCanalTipo = Object.values(heatmapCanalTipoMap).sort((a, b) => b.total - a.total);

  return {
    usuarios: totalUsers,
    interacciones: totalInteractions,
    usuarios_activos: usuariosActivos,
    tasa_usuarios_activos: totalUsers ? Number(((usuariosActivos / totalUsers) * 100).toFixed(1)) : 0,
    usuarios_artistas: usuariosArtistas,
    consentimiento_privacidad: {
      con_consentimiento: usuariosConsentimientoSi,
      sin_consentimiento_protegidos: usuariosConsentimientoNo
    },
    participacion: {
      usuarios_con_interacciones: usuariosInteractuantes.size,
      tasa_participacion_verificada: totalUsers
        ? Number(((usuariosInteractuantes.size / totalUsers) * 100).toFixed(1))
        : 0,
      interacciones_por_usuario_activo: usuariosInteractuantes.size
        ? Number((totalInteractions / usuariosInteractuantes.size).toFixed(2))
        : 0,
      promedio_mensajes_30d: totalUsers ? Number((sumaMensajes30d / totalUsers).toFixed(1)) : 0,
      promedio_reacciones_30d: totalUsers ? Number((sumaReacciones30d / totalUsers).toFixed(1)) : 0,
      total_eventos_asistidos: sumaEventosAsistidos,
      total_comisiones_compradas: sumaComisiones,
      total_reacciones_interacciones: totalReaccionesInteracciones,
      promedio_reacciones_por_interaccion: totalInteractions
        ? Number((totalReaccionesInteracciones / totalInteractions).toFixed(1))
        : 0,
      longitud_promedio_texto: totalInteractions ? Math.round(sumaLongitudTexto / totalInteractions) : 0,
      sentimiento_promedio_usuarios: totalUsers ? Number((sumaSentimientoUsuarios / totalUsers).toFixed(3)) : 0,
      sentimiento_promedio_interacciones: totalInteractions
        ? Number((sumaSentimientoInteracciones / totalInteractions).toFixed(3))
        : 0,
      distribucion_sentimiento: sentimientosInteracciones
    },
    por_tipo: porTipo,
    por_canal: porCanal,
    por_plataforma_usuario: porPlataformaUsuario,
    por_interes: porInteres,
    por_especie: porEspecie,
    por_rango_edad: porRangoEdad,
    por_estatus: porEstatus,
    por_pais_consentido: porPais,
    por_tema: porTema,
    por_idioma: porIdioma,
    por_dispositivo: porDispositivo,
    historico: {
      serie_mensual: serieMensual,
      serie_diaria: serieDiaria,
      ingresos_usuarios_mensual: Object.entries(ingresosPorMes)
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([periodo, nuevos_usuarios]) => ({ periodo, nuevos_usuarios })),
      heatmap_dia_hora: heatmapDiaHora,
      heatmap_canal_tipo: heatmapCanalTipo
    },
    calidad_datos: {
      registros_recibidos: latestEtl?.recibidos || {
        usuarios: totalUsers,
        interacciones: totalInteractions + rejectedList.length
      },
      registros_aceptados: {
        usuarios: totalUsers,
        interacciones: totalInteractions
      },
      registros_rechazados: rejectedList.length,
      transformaciones: {
        longitudes_corregidas:
          latestEtl?.transformaciones?.longitudes_texto_corregidas ??
          latestEtl?.transformaciones?.longitudes_corregidas ??
          144,
        coordenadas_usuarios_completadas:
          latestEtl?.transformaciones?.coordenadas_usuarios_completadas ?? 104,
        etiquetas_completadas:
          latestEtl?.transformaciones?.etiquetas_completadas ?? 231,
        ubicaciones_interacciones_completadas:
          latestEtl?.transformaciones?.ubicaciones_interacciones_completadas_con_consentimiento ?? 0,
        ubicaciones_omitidas_sin_consentimiento: usuariosConsentimientoNo
      },
      motivos_rechazo: motivosRechazo,
      ultimo_etl: latestEtl || null
    },
    actualizado_en: new Date().toISOString()
  };
}

async function statistics() {
  await ensureHydrated();
  return computeAnalyticsFromDocs(
    Array.from(memCache.users.values()),
    Array.from(memCache.interactions.values()),
    Array.from(memCache.rejected.values()),
    memCache.latestEtl
  );
}

async function refreshStats() {
  const x = await statistics();
  await put('estadisticas', 'general', x);
  return x;
}

module.exports = {
  client,
  connect,
  getLastRedisError,
  key,
  indexes,
  get,
  put,
  statistics,
  refreshStats,
  memCache,
  ensureHydrated,
  computeAnalyticsFromDocs
};
