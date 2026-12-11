(()=>{
  "use strict";
  const decoderURL=new URL('vendor/heic-to-1.6.7.js',document.currentScript.src).href;
  let decoder;
  function isHeic(file){
    return /\.(heic|heif)$/i.test(file.name||'') || /^image\/hei[cf](?:-sequence)?$/i.test(file.type||'');
  }
  function accepts(file){
    return (file.type||'').startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name||'');
  }
  function loadDecoder(){
    if(!decoder){
      decoder=new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src=decoderURL;
        script.onload=()=>typeof window.HeicTo==='function' ? resolve(window.HeicTo) : reject(new Error('HEIC decoder unavailable'));
        script.onerror=()=>{script.remove();reject(new Error('Could not load the HEIC decoder'));};
        document.head.appendChild(script);
      }).catch(error=>{decoder=undefined;throw error;});
    }
    return decoder;
  }
  async function prepare(file){
    if(!isHeic(file))return file;
    const convert=await loadDecoder();
    // Keep full resolution, with no intermediate JPEG compression.
    return convert({blob:file,type:'image/png'});
  }
  window.ImageLoader={accepts,isHeic,prepare};
})();
