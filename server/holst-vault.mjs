import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';

export function sessionKey(local,value){
  if(value){
    const key=Buffer.from(value,'base64');
    if(key.length===32 && key.toString('base64')===value) return key;
    throw new Error('HOLST_SESSION_KEY должен содержать 32 байта в Base64.');
  }
  if(!local) throw new Error('Задай HOLST_SESSION_KEY для шифрования сессий Holst.');
  const folder=join(homedir(),'.config','luma');
  const file=join(folder,'holst.key');
  mkdirSync(folder,{recursive:true,mode:0o700});
  if(!existsSync(file)) writeFileSync(file,randomBytes(32),{flag:'wx',mode:0o600,flush:true});
  const key=readFileSync(file);
  if(key.length!==32 || (statSync(file).mode & 0o077)) throw new Error('Проверь локальный ключ Holst и права 0600.');
  return key;
}

// The permanent directory contains ciphertext only. holst-cli requires a
// separate writable home with a session file during each child process.
export function vault(root,key,runtime){
  if(!Buffer.isBuffer(key)||key.length!==32) throw new Error('Не задан ключ сессий Holst.');
  const workspace=resolve(runtime||root,'.luma-cli-work');
  const workRoot=join(workspace,String(process.pid));
  const work=id=>join(workRoot,id);
  const file=id=>resolve(root,id,'session.enc');
  const has=id=>existsSync(file(id));
  function decrypt(id,bytes){
    if(bytes.length<=29||bytes[0]!==1) throw new Error('Некорректная сессия Holst.');
    const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(1,13));
    cipher.setAAD(Buffer.from('luma/holst/1/'+id));
    cipher.setAuthTag(bytes.subarray(13,29));
    return Buffer.concat([cipher.update(bytes.subarray(29)),cipher.final()]);
  }
  function encrypt(id,plain){
    const nonce=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',key,nonce);
    cipher.setAAD(Buffer.from('luma/holst/1/'+id));
    const body=Buffer.concat([cipher.update(plain),cipher.final()]);
    return Buffer.concat([Buffer.from([1]),nonce,cipher.getAuthTag(),body]);
  }
  function save(id,plain){
    const bytes=encrypt(id,plain);
    mkdirSync(resolve(root,id),{mode:0o700,recursive:true});
    const tmp=file(id)+'.'+randomUUID();
    try {
      writeFileSync(tmp,bytes,{mode:0o600,flag:'wx',flush:true});
      if(!decrypt(id,readFileSync(tmp)).equals(plain)) throw new Error('Ошибка проверки сессии Holst.');
      renameSync(tmp,file(id));
    } finally {rmSync(tmp,{force:true});}
  }
  mkdirSync(root,{recursive:true,mode:0o700});
  // Do not remove another live process's temporary files on duplicate startup.
  mkdirSync(workspace,{recursive:true,mode:0o700});
  for(const name of readdirSync(workspace)){
    if(!/^[1-9][0-9]{0,8}$/.test(name)) continue;
    try {process.kill(Number(name),0);}
    catch(error){
      if(error.code==='ESRCH') rmSync(join(workspace,name),{recursive:true,force:true});
    }
  }
  mkdirSync(workRoot,{recursive:true,mode:0o700});
  for(const entry of readdirSync(root,{withFileTypes:true})){
    if(!entry.isDirectory()) continue;
    const id=entry.name;
    if(/^\.login-[a-f0-9-]{36}$/.test(id)) rmSync(join(root,id),{recursive:true,force:true});
    if(!/^[a-f0-9]{64}$/.test(id)) continue;
    const legacy=join(root,id,'session');
    const existing=has(id)?decrypt(id,readFileSync(file(id))):null;
    if(existsSync(legacy)){
      const plain=readFileSync(legacy);
      if(existing&&!existing.equals(plain)) throw new Error('Конфликт сохранённых сессий Holst.');
      if(!existing) save(id,plain);
      rmSync(legacy);
    }
  }
  return {
    work,has,
    // At most one private layout index per account. A corrupt or stale cache is a miss.
    saveIndex(id,board,plain){
      const path=join(root,id,'preview.enc');
      const tmp=path+'.'+randomUUID();
      try {
        writeFileSync(tmp,encrypt(id+'/preview/'+board,plain),{mode:0o600,flag:'wx'});
        renameSync(tmp,path);
      } finally { rmSync(tmp,{force:true}); }
    },
    readIndex(id,board){
      const path=join(root,id,'preview.enc');
      if(!existsSync(path) || statSync(path).size>6*1024*1024) return;
      return decrypt(id+'/preview/'+board,readFileSync(path));
    },
    clearIndex(id){rmSync(join(root,id,'preview.enc'),{force:true});},
    saveLogin(id,dir){save(id,readFileSync(join(dir,'session')));},
    async run(id,command,{readOnly=false}={}){
      // A metadata query must not overwrite the session or the current frame's offline cache.
      const dir=readOnly ? join(workRoot,randomUUID()) : work(id),session=join(dir,'session');
      mkdirSync(dir,{mode:0o700,recursive:true});
      const plain=has(id)?decrypt(id,readFileSync(file(id))):null;
      try {
        if(plain) writeFileSync(session,plain,{flag:'wx',mode:0o600});
        const result=await command(dir);
        if(!readOnly && existsSync(session)){
          const updated=readFileSync(session);
          if(!plain?.equals(updated)) save(id,updated);
        }
        return result;
      } finally {
        if(readOnly) rmSync(dir,{recursive:true,force:true});
        else rmSync(session,{force:true});
      }
    },
  };
}
