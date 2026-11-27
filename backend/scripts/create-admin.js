const bcrypt=require('bcryptjs');
const {connect,put,client}=require('../src/shared');
(async()=>{
 const usuario=process.env.ADMIN_USER,password=process.env.ADMIN_PASSWORD;
 if(!usuario||!/^[a-zA-Z0-9_.-]{3,50}$/.test(usuario)||!password||password.length<12)throw Error('ADMIN_USER (3+ caracteres) y ADMIN_PASSWORD (12+ caracteres) requeridos');
 await connect();await put('admin',usuario,{usuario,password_hash:await bcrypt.hash(password,12),role:'admin',creado_en:new Date().toISOString()});
 console.log('Administrador creado correctamente (contraseña no mostrada)');
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(async()=>{if(client.isOpen)await client.quit()});
