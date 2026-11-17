import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { safeRequest, MEDIA_HOSTS } from './network.ts';
import { startEgressProxy } from './egress-proxy.ts';
import { ProviderError } from './domain.ts';
import type { Config } from './config.ts';
export interface ProcessOptions {cwd:string;timeoutMs:number;signal?:AbortSignal;maxOutput?:number}
export async function runProcess(bin:string,args:string[],options:ProcessOptions):Promise<string>{
  return new Promise((resolve,reject)=>{
    const child=spawn(bin,args,{cwd:options.cwd,shell:false,stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH||'/usr/bin:/bin',LANG:'C.UTF-8',TMPDIR:options.cwd,...(process.env.SSL_CERT_FILE?{SSL_CERT_FILE:process.env.SSL_CERT_FILE}:{})}});
    const chunks:Buffer[]=[];let size=0,killed=false;
    const stop=()=>{killed=true;child.kill('SIGTERM');const hard=setTimeout(()=>child.kill('SIGKILL'),3000);hard.unref();};
    const timer=setTimeout(stop,options.timeoutMs);timer.unref();options.signal?.addEventListener('abort',stop,{once:true});
    child.stdout.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>(options.maxOutput||8*1024*1024))stop();else chunks.push(chunk);});
    child.stderr.on('data',()=>{}); // Never persist extractor output, which may contain signed URLs/cookies.
    child.once('error',()=>reject(new ProviderError(`O executável ${path.basename(bin)} não está disponível no worker.`,400)));
    child.once('close',code=>{clearTimeout(timer);options.signal?.removeEventListener('abort',stop);if(code===0&&!killed)resolve(Buffer.concat(chunks).toString('utf8'));else reject(new ProviderError(killed?'A tarefa foi interrompida por limite de tempo ou cancelamento.':`${path.basename(bin)} não concluiu a operação (código ${code}).`,killed?408:400));});
    if(options.signal?.aborted)stop();
  });
}
export interface MediaInfo {duration:number;size:number;width:number;height:number;videoCodec:string;pixelFormat:string;fps:number;hasAudio:boolean;audioCodec:string;sampleRate:number;channels:number;rotation:number;sar:string}
const INPUT_FORMATS='mov,matroska,webm,avi,flv,mpegts';
export async function probeMedia(filename:string,config:Config):Promise<MediaInfo>{
 const text=await runProcess(config.FFPROBE_BIN,['-v','error','-max_alloc','67108864','-protocol_whitelist','file,pipe','-format_whitelist',INPUT_FORMATS,'-show_format','-show_streams','-of','json',filename],{cwd:path.dirname(filename),timeoutMs:20000,maxOutput:1024*1024});
 let value:any;try{value=JSON.parse(text);}catch{throw new ProviderError('Arquivo de mídia inválido.',400);}
 const video=value.streams?.find((s:any)=>s.codec_type==='video'),audio=value.streams?.find((s:any)=>s.codec_type==='audio');
 const rate=String(video?.avg_frame_rate||'0/1').split('/').map(Number);
 return {duration:Number(value.format?.duration||0),size:Number((await fs.stat(filename)).size),width:Number(video?.width||0),height:Number(video?.height||0),videoCodec:video?.codec_name||'',pixelFormat:video?.pix_fmt||'',fps:rate[1]?rate[0]/rate[1]:0,hasAudio:Boolean(audio),audioCodec:audio?.codec_name||'',sampleRate:Number(audio?.sample_rate||0),channels:Number(audio?.channels||0),rotation:Number(video?.side_data_list?.find((x:any)=>x.rotation!==undefined)?.rotation||video?.tags?.rotate||0),sar:video?.sample_aspect_ratio||'1:1'};
}
export function validateMedia(info:Pick<MediaInfo,'duration'|'size'|'width'|'height'>,maxBytes:number,maxDuration:number){
 if(!Number.isFinite(info.duration)||info.duration<3||info.duration>maxDuration)throw new ProviderError(`O vídeo deve ter de 3 a ${maxDuration} segundos.`,400);
 if(info.size<=0||info.size>maxBytes)throw new ProviderError(`O arquivo excede o limite de ${Math.floor(maxBytes/1024/1024)} MB.`,413);
 if(!info.width||!info.height||info.width>8192||info.height>8192)throw new ProviderError('O arquivo não contém um vídeo compatível.',400);
}
export function canRemux(info:MediaInfo){return info.width===1080&&info.height===1920&&info.videoCodec==='h264'&&info.pixelFormat==='yuv420p'&&Math.abs(info.fps-30)<0.01&&info.hasAudio&&info.audioCodec==='aac'&&info.sampleRate===48000&&info.channels===2&&info.rotation===0&&['1:1','0:1'].includes(info.sar);}
export async function ensureDisk(dir:string,minBytes:number){const stat=await fs.statfs(dir);if(Number(stat.bavail)*Number(stat.bsize)<minBytes)throw new ProviderError('Espaço livre insuficiente no servidor. Libere espaço antes de continuar.',507);}
export async function downloadDirect(url:string,target:string,maxBytes:number,signal?:AbortSignal){
 const response=await safeRequest(url,{allowedHosts:MEDIA_HOSTS,signal,timeoutMs:180000});
 if(response.statusCode!==200){response.body.destroy();throw new ProviderError(`O download foi recusado pela origem (HTTP ${response.statusCode}).`,response.statusCode);}
 if(Number(response.headers['content-length']||0)>maxBytes){response.body.destroy();throw new ProviderError('O vídeo excede o limite de download.',413);}
 let bytes=0,lastCheck=0;
 const limit=new Transform({transform(chunk,_encoding,callback){bytes+=chunk.length;if(bytes>maxBytes)return callback(new ProviderError('O vídeo excede o limite de download.',413));if(bytes-lastCheck>64*1024*1024){lastCheck=bytes;ensureDisk(path.dirname(target),256*1024*1024).then(()=>callback(null,chunk),callback);}else callback(null,chunk);}});
 try{await pipeline(response.body,limit,createWriteStream(target,{flags:'wx',mode:0o600}),{signal});}catch(error){await fs.rm(target,{force:true});throw error;}
 return target;
}
const BASE_YTDLP=['--ignore-config','--no-plugin-dirs','--no-cache-dir','--no-warnings','--no-progress','--socket-timeout','20','--retries','2','--fragment-retries','2','--js-runtimes','node'];
export async function collectYtDlp(url:string,count:number,workdir:string,config:Config,signal?:AbortSignal):Promise<any[]>{
 const proxy=await startEgressProxy();
 try{
  const source=url.includes('youtube.com')&&!url.replace(/\/$/,'').endsWith('/shorts')?url.replace(/\/$/,'')+'/shorts':url;
  const text=await runProcess(config.YTDLP_BIN,[...BASE_YTDLP,'--proxy',proxy.url,'--flat-playlist','--dump-json','--skip-download','--playlist-end',String(Math.min(count,50)),source],{cwd:workdir,timeoutMs:120000,signal,maxOutput:8*1024*1024});
  return text.split('\n').filter(Boolean).map(line=>{try{const v=JSON.parse(line);return {...v,url:v.webpage_url||(v.id&&url.includes('youtube.com')?`https://www.youtube.com/shorts/${v.id}`:v.url)};}catch{return null;}}).filter(Boolean);
 }finally{await proxy.close();}
}
export async function downloadYtDlp(url:string,workdir:string,config:Config,signal?:AbortSignal,cookieFile?:string){
 const proxy=await startEgressProxy();const guard=new AbortController();
 const abort=()=>guard.abort();signal?.addEventListener('abort',abort,{once:true});
 const watch=setInterval(async()=>{try{const files=await fs.readdir(workdir);let total=0;for(const file of files)total+=(await fs.stat(path.join(workdir,file))).size;if(total>config.MAX_DOWNLOAD_MB*1024*1024*2)guard.abort();await ensureDisk(workdir,256*1024*1024);}catch{guard.abort();}},1500);watch.unref();
 try{
  await runProcess(config.YTDLP_BIN,[...BASE_YTDLP,...(cookieFile?['--cookies',cookieFile]:[]),'--proxy',proxy.url,'--no-playlist','--write-info-json','--restrict-filenames','--max-filesize',`${config.MAX_DOWNLOAD_MB}M`,'--match-filters',`duration <= ${config.MAX_DURATION_SECONDS}`,'-f','bv*[height<=1920]+ba/b[height<=1920]','--merge-output-format','mp4','--remux-video','mp4','--concurrent-fragments','2','-o',path.join(workdir,'original.%(ext)s'),url],{cwd:workdir,timeoutMs:600000,signal:guard.signal,maxOutput:1024*1024});
  const files=await fs.readdir(workdir);const filename=files.find(f=>/^original\.(mp4|mkv|webm|mov)$/.test(f));
  if(!filename)throw new ProviderError('A origem não forneceu um arquivo de vídeo compatível.',400);
  let info:any={};try{info=JSON.parse(await fs.readFile(path.join(workdir,'original.info.json'),'utf8'));}catch{}
  await fs.rm(path.join(workdir,'original.info.json'),{force:true});
  return {filename:path.join(workdir,filename),info};
 }finally{clearInterval(watch);signal?.removeEventListener('abort',abort);await proxy.close();}
}
export async function processMedia(input:string,output:string,thumbnail:string,config:Config,settings:{watermarkPosition:string;watermarkScale:number},logo?:string,signal?:AbortSignal){
 const info=await probeMedia(input,config);validateMedia(info,config.MAX_DOWNLOAD_MB*1024*1024,config.MAX_DURATION_SECONDS);
 await ensureDisk(path.dirname(output),Math.max(info.size*2,512*1024*1024));
 const args=['-hide_banner','-loglevel','error','-nostdin','-max_alloc','67108864','-protocol_whitelist','file,pipe','-format_whitelist',INPUT_FORMATS,'-i',input];
 const remux=!logo&&canRemux(info);
 if(remux)args.push('-map','0:v:0','-map','0:a:0','-c','copy');
 else{
  if(logo)args.push('-i',logo);
  if(!info.hasAudio)args.push('-f','lavfi','-i','anullsrc=channel_layout=stereo:sample_rate=48000');
  const base='scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30';
  if(logo){
    const width=Math.round(1080*Math.max(5,Math.min(35,settings.watermarkScale))/100);
    const positions:Record<string,string>={'bottom-right':'W-w-48:H-h-72','bottom-left':'48:H-h-72','top-right':'W-w-48:72','top-left':'48:72'};
    args.push('-filter_complex',`[0:v]${base}[base];[1:v]scale=${width}:384:force_original_aspect_ratio=decrease:flags=lanczos[logo];[base][logo]overlay=${positions[settings.watermarkPosition]||positions['bottom-right']}:format=auto,format=yuv420p[v]`,'-map','[v]');
  }else args.push('-vf',base+',format=yuv420p','-map','0:v:0');
  const audioIndex=info.hasAudio?0:logo?2:1;
  const maxRate=Math.floor(Math.min(12_000_000,config.MAX_DOWNLOAD_MB*1024*1024*8*0.85/info.duration));
  args.push('-map',`${audioIndex}:a:0`,'-c:v','libx264','-preset','veryfast','-crf','23','-maxrate',String(maxRate),'-bufsize',String(maxRate*2),'-pix_fmt','yuv420p','-threads',String(config.FFMPEG_THREADS),'-c:a','aac','-ac','2','-b:a','128k','-ar','48000');
 }
 args.push('-t',String(info.duration),'-movflags','+faststart','-map_metadata','-1',output);
 await runProcess(config.FFMPEG_BIN,args,{cwd:path.dirname(output),timeoutMs:1800000,signal,maxOutput:512*1024});
 const final=await probeMedia(output,config);validateMedia(final,config.MAX_DOWNLOAD_MB*1024*1024,config.MAX_DURATION_SECONDS+1);
 await runProcess(config.FFMPEG_BIN,['-hide_banner','-loglevel','error','-protocol_whitelist','file,pipe','-ss',String(Math.min(1,info.duration/2)),'-i',output,'-frames:v','1','-vf','scale=540:-2','-threads','1',thumbnail],{cwd:path.dirname(output),timeoutMs:30000,signal});
 return {info:final,remuxed:remux};
}
