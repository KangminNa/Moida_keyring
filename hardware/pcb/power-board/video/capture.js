const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1280,height:720}});
p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto('file://'+__dirname+'/guide.html');await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(1500);
const T=await p.evaluate(()=>window.TOTAL), N=Math.ceil(T*24);
for(let i=0;i<N;i++){await p.evaluate(t=>render(t),i/24);
 await p.screenshot({path:`frames/${String(i).padStart(5,'0')}.jpg`,type:'jpeg',quality:92});
 if(i%500==0)console.log(i,'/',N);}
await b.close();})();
