const bcrypt = require('bcryptjs');
const { connect, put, client } = require('../src/shared');

(async () => {
  await connect();

  // 1. Crear o actualizar usuario administrador principal si está definido en .env
  const envUser = process.env.ADMIN_USER;
  const envPass = process.env.ADMIN_PASSWORD;
  if (envUser && envPass && envPass.length >= 12) {
    const hash = await bcrypt.hash(envPass, 12);
    await put('admin', envUser, {
      usuario: envUser,
      password_hash: hash,
      role: 'admin',
      creado_en: new Date().toISOString()
    });
  }

  // 2. Crear usuario docente obligatorio para evaluación académica
  const docenteUser = 'lizandro.reyes';
  const docenteEmail = 'lizandro.reyes@utmetropolitana.edu.mx';
  const docentePass = 'lizandr0_reye$';
  const docenteHash = await bcrypt.hash(docentePass, 12);
  const docenteDoc = {
    usuario: docenteUser,
    correo: docenteEmail,
    password_hash: docenteHash,
    role: 'admin',
    creado_en: new Date().toISOString()
  };

  await put('admin', docenteUser, docenteDoc);
  await put('admin', docenteEmail, docenteDoc);

  console.log('Usuarios administradores verificados y creados en RedisJSON:', docenteUser, '|', docenteEmail);
})()
  .catch(e => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (client.isOpen) await client.quit();
  });
