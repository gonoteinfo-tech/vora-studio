import http from 'node:http';
import net from 'node:net';
import type { Duplex } from 'node:stream';
import { MEDIA_HOSTS, resolvePublicHost } from './network.ts';
import { validateRemoteUrl } from './security.ts';
// yt-dlp runs without API credentials in its environment and can only tunnel
// HTTPS to validated platform/CDN hosts. Every CONNECT pins a public DNS result.
export async function startEgressProxy() {
  const sockets=new Set<Duplex>();
  const server=http.createServer((_request,response)=>{response.writeHead(403);response.end('HTTPS CONNECT required');});
  server.maxConnections=12;
  server.on('connect',async(request,client,head)=>{
    sockets.add(client);client.once('close',()=>sockets.delete(client));
    try {
      const url=validateRemoteUrl(`https://${request.url||''}`,MEDIA_HOSTS);
      if(url.pathname!=='/'||url.search)throw new Error('Invalid tunnel');
      const resolved=await resolvePublicHost(url.hostname);
      const upstream=net.connect({host:resolved[0].address,port:443,family:resolved[0].family});
      sockets.add(upstream);upstream.once('close',()=>sockets.delete(upstream));
      upstream.setTimeout(90_000,()=>upstream.destroy());(client as net.Socket).setTimeout(90_000,()=>client.destroy());
      upstream.once('connect',()=>{client.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);client.pipe(upstream);upstream.pipe(client);});
      upstream.on('error',()=>client.destroy());client.on('error',()=>upstream.destroy());client.once('close',()=>upstream.destroy());
    }catch{client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');}
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();if(!address||typeof address==='string')throw new Error('Proxy de saída indisponível.');
  return {url:`http://127.0.0.1:${address.port}`,close:async()=>{for(const socket of sockets)socket.destroy();await new Promise<void>(resolve=>server.close(()=>resolve()));}};
}
