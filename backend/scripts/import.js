require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');
const { connect, client, put, indexes, key, refreshStats } = require('../src/shared');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');

const readCsv = file =>
  parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'), {
    columns: true,
    skip_empty_lines: true,
    bom: true
  });

const noBlank = x => String(x ?? '').trim();

const TIPOS_VALIDOS = [
  'mensaje',
  'comentario',
  'reaccion',
  'respuesta_encuesta',
  'rsvp_evento'
];

const TEMA_DEFAULT_TAG = {
  arte_comisiones: 'arte',
  eventos_convenciones: 'evento',
  fursuits: 'fursuit',
  memes_humor: 'humor',
  musica: 'musica',
  reglas_moderacion: 'reglas',
  seguridad_privacidad: 'aviso',
  videojuegos: 'juegos'
};

function isoDate(x) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(noBlank(x));
  if (!m) throw Error('Fecha DD/MM/AAAA inválida');
  const dt = new Date(`${m[3]}-${m[2]}-${m[1]}T00:00:00.000Z`);
  if (
    Number.isNaN(dt.valueOf()) ||
    dt.getUTCDate() !== Number(m[1]) ||
    dt.getUTCMonth() !== Number(m[2]) - 1
  ) {
    throw Error('Fecha inexistente');
  }
  return dt.toISOString();
}

function number(x, { integer = false, nullable = false, min = -Infinity, max = Infinity } = {}) {
  if (!noBlank(x)) {
    if (nullable) return null;
    throw Error('Número vacío');
  }
  const n = Number(x);
  if (!Number.isFinite(n) || (integer && !Number.isInteger(n)) || n < min || n > max) {
    throw Error('Número fuera de rango');
  }
  return n;
}

// Calcula centroides por ciudad a partir de los registros que sí tienen coordenadas válidas
function buildCityCentroids(rawUsers) {
  const acc = new Map();
  for (const r of rawUsers) {
    const pais = noBlank(r.pais);
    const estado = noBlank(r.estado);
    const ciudad = noBlank(r.ciudad);
    const latStr = noBlank(r.latitud);
    const lonStr = noBlank(r.longitud);
    if (!pais || !ciudad || !latStr || !lonStr) continue;
    const lat = Number(latStr);
    const lon = Number(lonStr);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const k = `${pais}|${estado}|${ciudad}`;
    const item = acc.get(k) || { latSum: 0, lonSum: 0, count: 0 };
    item.latSum += lat;
    item.lonSum += lon;
    item.count++;
    acc.set(k, item);
  }
  const centroids = new Map();
  for (const [k, v] of acc.entries()) {
    centroids.set(k, {
      latitud: Number((v.latSum / v.count).toFixed(4)),
      longitud: Number((v.lonSum / v.count).toFixed(4))
    });
  }
  return centroids;
}

function userDoc(r, centroids, counts) {
  const id = noBlank(r.id_usuario);
  const consent = noBlank(r.consentimiento_datos).toLowerCase();
  if (!/^U\d{4,12}$/.test(id) || !['si', 'no'].includes(consent)) {
    throw Error('ID o consentimiento inválido');
  }
  const d = {
    id_usuario: id,
    alias: noBlank(r.alias),
    fecha_ingreso: isoDate(r.fecha_ingreso),
    rango_edad: noBlank(r.rango_edad),
    especie_fursona: noBlank(r.especie_fursona),
    interes_principal: noBlank(r.interes_principal),
    plataforma_principal: noBlank(r.plataforma_principal),
    es_artista: ['1', '0'].includes(noBlank(r.es_artista)) ? noBlank(r.es_artista) === '1' : null,
    mensajes_30d: number(r.mensajes_30d, { integer: true, min: 0 }),
    reacciones_30d: number(r.reacciones_30d, { integer: true, min: 0 }),
    eventos_asistidos: number(r.eventos_asistidos, { integer: true, min: 0 }),
    comisiones_compradas: number(r.comisiones_compradas, { integer: true, min: 0 }),
    sentimiento_promedio: number(r.sentimiento_promedio, { min: -1, max: 1 }),
    ultima_actividad: isoDate(r.ultima_actividad),
    estatus: noBlank(r.estatus).toLowerCase(),
    consentimiento_datos: consent
  };

  if (d.es_artista === null) throw Error('es_artista inválido');
  if (d.ultima_actividad < d.fecha_ingreso) throw Error('Última actividad anterior al ingreso');

  // Regla de privacidad: excluir toda información geográfica si consentimiento_datos = "no"
  if (consent === 'si') {
    for (const f of ['pais', 'estado', 'ciudad', 'zona_horaria']) {
      if (noBlank(r[f])) d[f] = noBlank(r[f]);
    }
    if (noBlank(r.latitud) && noBlank(r.longitud)) {
      d.latitud = number(r.latitud, { min: -90, max: 90 });
      d.longitud = number(r.longitud, { min: -180, max: 180 });
    } else if (d.pais && d.ciudad) {
      const cKey = `${d.pais}|${d.estado || ''}|${d.ciudad}`;
      const centroid = centroids.get(cKey);
      if (centroid) {
        d.latitud = centroid.latitud;
        d.longitud = centroid.longitud;
        counts.coordenadas_usuarios_completadas++;
      }
    }
  } else {
    counts.ubicaciones_usuarios_excluidas_privacidad++;
  }
  return d;
}

function interactionDoc(r, counts) {
  const id = noBlank(r.id_interaccion);
  const uid = noBlank(r.id_usuario);
  const ts = new Date(noBlank(r.timestamp));
  if (!/^I\d{4,12}$/.test(id) || !/^U\d{4,12}$/.test(uid) || Number.isNaN(ts.getTime())) {
    throw Error('Identificador o timestamp inválido');
  }
  const tipo = noBlank(r.tipo).toLowerCase();
  if (!TIPOS_VALIDOS.includes(tipo)) {
    throw Error(`Tipo inválido: ${tipo}`);
  }
  const rawText = noBlank(r.texto);
  const tema = noBlank(r.tema) || 'general';
  const realLength = [...rawText].length;

  if (Number(r.longitud_texto) !== realLength) {
    counts.longitudes_texto_corregidas++;
  }

  let etiquetas = noBlank(r.etiquetas)
    ? r.etiquetas
        .split('|')
        .map(x => x.trim().toLowerCase())
        .filter(Boolean)
    : [];

  // Deduplicar etiquetas manteniendo orden
  etiquetas = Array.from(new Set(etiquetas));

  if (etiquetas.length === 0) {
    const inferred = TEMA_DEFAULT_TAG[tema] || 'comunidad';
    etiquetas = [inferred];
    counts.etiquetas_completadas++;
  }

  return {
    id_interaccion: id,
    id_usuario: uid,
    timestamp: ts.toISOString(),
    canal: noBlank(r.canal),
    tipo,
    texto: rawText,
    tema,
    sentimiento: number(r.sentimiento, { min: -1, max: 1 }),
    idioma: noBlank(r.idioma) || 'es',
    dispositivo: noBlank(r.dispositivo) || 'Web',
    longitud_texto: realLength,
    reacciones_recibidas: number(r.reacciones_recibidas, { integer: true, min: 0 }),
    etiquetas
  };
}

function csvEscape(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function writeCsvFile(filename, headers, rows) {
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map(h => csvEscape(row[h])).join(','));
  }
  fs.writeFileSync(path.join(DATA_DIR, filename), '\uFEFF' + lines.join('\n'), 'utf8');
}

async function main() {
  const apply = process.argv.includes('--apply');
  const rawUsers = readCsv('comunidad_virtual_usuarios.csv');
  const rawEvents = readCsv('comunidad_virtual_1000_interacciones.csv');

  const rejected = [];
  const counts = {
    longitudes_texto_corregidas: 0,
    coordenadas_usuarios_completadas: 0,
    ubicaciones_usuarios_excluidas_privacidad: 0,
    etiquetas_completadas: 0,
    ubicaciones_interacciones_completadas_con_consentimiento: 0,
    ubicaciones_interacciones_excluidas_sin_consentimiento: 0
  };

  const centroids = buildCityCentroids(rawUsers);

  // 1. Procesar y depurar usuarios
  const users = new Map();
  for (const r of rawUsers) {
    try {
      const doc = userDoc(r, centroids, counts);
      if (users.has(doc.id_usuario)) throw Error('ID de usuario duplicado');
      users.set(doc.id_usuario, doc);
    } catch (e) {
      rejected.push({
        tipo_origen: 'usuario',
        identificador: noBlank(r.id_usuario) || '(sin ID)',
        motivo: e.message
      });
    }
  }

  // 2. Procesar, limpiar y completar interacciones verificando integridad referencial con id_usuario
  const events = new Map();
  const seenInteractionIds = new Set();

  for (const r of rawEvents) {
    const rawId = noBlank(r.id_interaccion) || '(sin ID)';
    const rawUid = noBlank(r.id_usuario) || '(sin usuario)';
    try {
      if (seenInteractionIds.has(rawId)) {
        throw Error('ID de interacción duplicado');
      }
      seenInteractionIds.add(rawId);

      const doc = interactionDoc(r, counts);
      const linkedUser = users.get(doc.id_usuario);
      if (!linkedUser) {
        rejected.push({
          tipo_origen: 'interaccion',
          identificador: doc.id_interaccion,
          id_usuario: doc.id_usuario,
          canal: doc.canal,
          tipo: doc.tipo,
          timestamp: doc.timestamp,
          motivo: 'Usuario inexistente'
        });
        continue;
      }

      // Aplicar reglas de privacidad y completado geográfico según consentimiento del usuario
      if (linkedUser.consentimiento_datos === 'si') {
        const p = noBlank(r.pais) || linkedUser.pais || '';
        const est = noBlank(r.estado) || linkedUser.estado || '';
        const ciu = noBlank(r.ciudad) || linkedUser.ciudad || '';
        if (p) doc.pais = p;
        if (est) doc.estado = est;
        if (ciu) doc.ciudad = ciu;
        if ((!noBlank(r.pais) || !noBlank(r.ciudad)) && (p || ciu)) {
          counts.ubicaciones_interacciones_completadas_con_consentimiento++;
        }
      } else {
        counts.ubicaciones_interacciones_excluidas_sin_consentimiento++;
      }

      events.set(doc.id_interaccion, doc);
    } catch (e) {
      rejected.push({
        tipo_origen: 'interaccion',
        identificador: rawId,
        id_usuario: rawUid,
        motivo: e.message
      });
    }
  }

  // 3. Exportar archivos CSV limpios y auditables en backend/data/
  writeCsvFile(
    'comunidad_virtual_usuarios_limpio.csv',
    [
      'id_usuario',
      'alias',
      'fecha_ingreso',
      'pais',
      'estado',
      'ciudad',
      'latitud',
      'longitud',
      'zona_horaria',
      'rango_edad',
      'especie_fursona',
      'interes_principal',
      'plataforma_principal',
      'es_artista',
      'mensajes_30d',
      'reacciones_30d',
      'eventos_asistidos',
      'comisiones_compradas',
      'sentimiento_promedio',
      'ultima_actividad',
      'estatus',
      'consentimiento_datos'
    ],
    Array.from(users.values()).map(u => ({
      ...u,
      es_artista: u.es_artista ? 1 : 0
    }))
  );

  writeCsvFile(
    'comunidad_virtual_interacciones_limpio.csv',
    [
      'id_interaccion',
      'id_usuario',
      'timestamp',
      'canal',
      'tipo',
      'texto',
      'tema',
      'sentimiento',
      'idioma',
      'pais',
      'estado',
      'ciudad',
      'dispositivo',
      'longitud_texto',
      'reacciones_recibidas',
      'etiquetas'
    ],
    Array.from(events.values()).map(ev => ({
      ...ev,
      etiquetas: ev.etiquetas.join('|')
    }))
  );

  writeCsvFile(
    'comunidad_virtual_interacciones_cuarentena.csv',
    ['identificador', 'tipo_origen', 'id_usuario', 'canal', 'tipo', 'timestamp', 'motivo'],
    rejected
  );

  const summary = {
    recibidos: {
      usuarios: rawUsers.length,
      interacciones: rawEvents.length
    },
    aceptados: {
      usuarios: users.size,
      interacciones: events.size
    },
    rechazados: rejected.length,
    transformaciones: counts,
    archivos_generados: [
      'data/comunidad_virtual_usuarios_limpio.csv',
      'data/comunidad_virtual_interacciones_limpio.csv',
      'data/comunidad_virtual_interacciones_cuarentena.csv'
    ]
  };

  console.log('Resumen ETL:', JSON.stringify(summary, null, 2));
  if (!apply) {
    console.log(
      'MODO PRUEBA: Archivos CSV limpios generados localmente. Usa node scripts/import.js --apply para actualizar RedisJSON.'
    );
    return;
  }

  await connect();
  const runId = `etl-${Date.now()}`;

  // Limpiar índices y registros previos de interacciones/rechazados para que el estado en Redis refleje exactamente la depuración
  const [oldUserIds, oldInterIds, oldRejIds, oldEtlKeys] = await Promise.all([
    client.sMembers(indexes.users),
    client.sMembers(indexes.interactions),
    client.sMembers(indexes.rejected),
    client.keys('community360:etl:*').catch(() => [])
  ]);

  const keysToClear = [
    ...oldInterIds.map(id => key('interaccion', id)),
    ...oldRejIds.map(id => key('rechazado', id)),
    ...oldEtlKeys,
    indexes.users,
    indexes.interactions,
    indexes.rejected
  ];
  for (let i = 0; i < keysToClear.length; i += 100) {
    const batch = keysToClear.slice(i, i + 100);
    if (batch.length) await client.del(batch);
  }

  // Cargar usuarios en lotes controlados para velocidad y seguridad en Railway
  const userEntries = Array.from(users.entries());
  for (let i = 0; i < userEntries.length; i += 25) {
    const batch = userEntries.slice(i, i + 25);
    await Promise.all(
      batch.map(async ([id, d]) => {
        await put('usuario', id, d);
        await client.sAdd(indexes.users, id);
      })
    );
  }

  // Cargar las 207 interacciones válidas
  const eventEntries = Array.from(events.entries());
  for (let i = 0; i < eventEntries.length; i += 25) {
    const batch = eventEntries.slice(i, i + 25);
    await Promise.all(
      batch.map(async ([id, d]) => {
        await put('interaccion', id, d);
        await client.sAdd(indexes.interactions, id);
      })
    );
  }

  // Cargar las 793 interacciones en cuarentena
  for (let i = 0; i < rejected.length; i += 25) {
    const batch = rejected.slice(i, i + 25);
    await Promise.all(
      batch.map(async (rejDoc, idx) => {
        const id = `${runId}-${i + idx + 1}`;
        await put('rechazado', id, rejDoc);
        await client.sAdd(indexes.rejected, id);
      })
    );
  }

  await put('etl', runId, {
    ...summary,
    ejecutado_en: new Date().toISOString(),
    origen: 'csv',
    estado: 'terminado'
  });

  await refreshStats();
  await client.sendCommand(['BGSAVE']).catch(() => null);
  console.log('Carga depurada completa en RedisJSON:', runId);
}

main()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (client.isOpen) await client.quit();
  });
