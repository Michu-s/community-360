# COMMUNITY 360 — Railway + RedisJSON

Backend académico Node.js / Express / Socket.IO y script ETL para los dos CSV originales.

## Uso local

1. Instala Node.js 20+.
2. `npm install`
3. Copia `.env.example` a `.env` y configura `REDIS_URL`, `JWT_SECRET` y `CLIENT_URL`.
4. `npm run import` para revisar el informe **sin insertar** nada.
5. Confirma persistencia de Redis en Railway y ejecuta `npm run import -- --apply` para cargar los datos.
6. Define `ADMIN_USER` y `ADMIN_PASSWORD` (mínimo 12 caracteres) y ejecuta `npm run admin` **en un entorno seguro** para crear el administrador; borra `ADMIN_PASSWORD` después.
7. `npm start`.

## Railway

- Redis y API deben estar en el **mismo proyecto y entorno** de Railway.
- En el servicio API, define `REDIS_URL` con una **referencia a la variable** del servicio Redis (`${{Redis.REDIS_URL}}` si esos son sus nombres exactos), `JWT_SECRET` aleatorio (32 caracteres o más) y `CLIENT_URL` del frontend Vercel.
- Despliega el backend desde GitHub, Root Directory `/` si el repo contiene únicamente esta carpeta, comando `npm start`.
- Genera un dominio público para el backend, **no para Redis**.
- Importa desde un entorno que pueda acceder a Redis: por ejemplo el servicio backend mediante una tarea temporal ejecutada en Railway; no expongas el puerto Redis públicamente.
- No almacenes contraseñas en GitHub ni uses endpoints de carga sin autenticación.

## API

- `GET /health` — salud básica pública.
- `POST /api/auth/login` — JSON `{"usuario":"administrador","password":"..."}`; devuelve JWT.
- `GET /api/usuarios?limit=20&offset=0` — protegido.
- `GET /api/interacciones?limit=20&offset=0` — protegido.
- `GET /api/estadisticas` — protegido.
- `POST /api/interacciones` — protegido; ID, usuario existente, timestamp, canal y tipo válidos.
- `PUT /api/interacciones/:id` — protegido; modificar interacción.
- `DELETE /api/interacciones/:id` — protegido; borrar interacción.
- Socket.IO: conectar con `auth:{token}`; escuchar `estadisticas:actualizadas`.

Para endpoints protegidos incluye `Authorization: Bearer <JWT>`.

## Modelo de claves

- `community360:usuario:U000001` — RedisJSON con 22 atributos originales, ubicación solo con consentimiento.
- `community360:interaccion:I000001` — RedisJSON, omitiendo ubicación de interacción.
- `community360:estadisticas:general` — indicador agregado.
- `community360:etl:etl-...` — resumen ETL.
- `community360:rechazado:etl-...` — solo IDs y motivos, nunca fila cruda.
- `community360:admin:administrador` — bcrypt hash y rol.
- `community360:idx:usuarios`, `community360:idx:interacciones`, `community360:idx:rechazados` — conjuntos de IDs.

## Consideraciones

- Una contraseña de administrador debe ser creada desde una terminal segura, nunca mediante un endpoint público sin autenticación.
- RedisJSON confirmado por `COMMAND INFO JSON.SET`; confirmar volumen `/data`, política `noeviction` y persistencia AOF/RDB antes de cargar información definitiva.
- El importador es repetible para IDs de usuarios/interacciones; cada ejecución crea nuevas entradas de auditoría y cuarentena. No usar para corregir registros ya editados en producción sin control de versiones.
- Los endpoints REST recalculan estadísticas leyendo la cantidad pequeña de interacciones; para gran escala hay que sustituirlo por contadores incrementales atómicos o un worker.
- Evitar ejecutar múltiples instancias del backend sin configurar propagación de eventos de Socket.IO entre instancias. Esta versión funciona con **una instancia**.
- El importador asume que la asociación usuario/interacción se basa en `id_usuario`, sin inventar perfiles que faltan.

**Privacidad:** los CSV originales están incluidos en el ZIP para ejecutar el ETL localmente, pero `.gitignore` evita incluirlos al usar `git add .`. No fuerces su publicación con `git add -f`. Para cargarlos en Railway se necesitará una transferencia privada y temporal al proceso de importación (o ejecutar desde una máquina con conexión segura a Redis).

## Verificación del enlace Railway → Redis

- `npm run verify` comprueba PING, RedisJSON, número de IDs indexados y existencia del agregado sin mostrar datos personales.
- `GET /health/redis` comprueba desde el proceso Express si Redis está conectado y reconoce RedisJSON. No publica URL ni contraseña.
- Si el servicio API está en Railway, ejecuta `railway ssh --service <nombre-del-servicio> -- npm run verify` desde un equipo autorizado.
- Para cargar archivos CSV originales sin publicarlos, Railway permite `scp` al contenedor del backend usando `ssh.railway.com`; transfiere los dos CSV a la carpeta `data/`, ejecuta `npm run import` (sin escritura) y `npm run import -- --apply` cuando confirmes el resumen. **Borra las copias temporales del contenedor al finalizar**. Las rutas exactas y el nombre de usuario SSH dependerán del servicio y el directorio de trabajo.
- No ejecute `npm run import -- --apply` automáticamente en el comando de inicio: podría repetirse en cada despliegue.
- El comando `CONFIG SET appendonly yes` no garantiza persistencia tras redesplegar Redis; fija el arranque y el volumen antes de la importación.
