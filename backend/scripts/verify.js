require('dotenv').config();
const {connect,client,indexes,get}=require('../src/shared');
(async()=>{
 await connect();
 const pong=await client.ping();
 const mod=await client.sendCommand(['COMMAND','INFO','JSON.SET']);
 const [users,interactions,rejected]=await Promise.all([
  client.sCard(indexes.users),client.sCard(indexes.interactions),client.sCard(indexes.rejected)
 ]);
 const stats=await get('estadisticas','general');
 console.log(JSON.stringify({
  redis:pong==='PONG'?'connected':'unexpected',
  redis_json:Array.isArray(mod)&&mod[0]!==null?'available':'unavailable',
  counts:{usuarios:users,interacciones:interactions,registros_rechazados:rejected},
  estadisticas:stats?'presentes':'pendientes'
 },null,2));
})().catch(e=>{console.error('Error de verificación:',e.message);process.exitCode=1;})
.finally(async()=>{if(client.isOpen)await client.quit()});
