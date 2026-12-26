// Makes page.built.html (used by the server) and preview/index.html (clickable demo with sample data).
import { readFileSync as r, writeFileSync as w, mkdirSync } from "node:fs";
const src = r("page.html", "utf8");
w("page.built.html", src.replace("/*CORE*/", "").replace("/*BACKEND*/", "").replace("/*DEMO*/false/*END*/", "false"));
// Photos are carried inside the built files, so dist/app.js stays a single file.
const photos = JSON.stringify(Object.fromEntries(["hero", "process", "book"].map(n => [n, r(`img/${n}.jpg`, "base64")])));
w("photos.built.js", `export default ${photos};\n`);
const core = r("core.js", "utf8").replace(/^export /gm, "");
const demo = `const PHOTOS=${photos};
const demoStore=(()=>{let s={...DEFAULTS},b=[],v=[];return{vendors:()=>v,saveVendors:x=>{v=x},settings:()=>s,saveSettings:x=>{s=x},bookings:()=>b.map(x=>({...x})),save:x=>{const i=b.findIndex(y=>y.id===x.id);i<0?b.push(x):b[i]=x},remove:id=>{b=b.filter(x=>x.id!==id)}}})();
const demoCtx=()=>({store:demoStore,now:Date.now(),owner:true,id:()=>crypto.randomUUID()});
async function demoApi(method,path,body){const u=new URL(path,"https://x.invalid"),r=handle(method,u.pathname,Object.fromEntries(u.searchParams),body,demoCtx());if(r.status!==200){const e=Error(r.body.error);e.status=r.status;throw e}return structuredClone(r.body)}
for(const [i,x] of [[3,{session:"room",name:"Dana Sample",email:"dana@example.com",phone:"",meet:"video",rooms:["Living room"],goals:["Layout and flow","Lighting"],stage:"Just moved in",budget:"$5,000 to $20,000",about:"Long narrow room. The sofa blocks the walkway and the far end is always dark."}],[14,{session:"quick",name:"Chris Sample",email:"chris@example.com",phone:"555-0142",meet:"phone",rooms:["Kitchen"],goals:["Color and paint"],stage:"Already under way",budget:"",about:"Need to choose a cabinet color before the painter comes."}]]){const s=openSlots(demoStore.settings(),demoStore.bookings(),x.session==="room"?60:30,Date.now());handle("POST","/api/bookings",{},{...x,start:s[i]},demoCtx())}
handle("POST","/api/owner/vendors",{},{vendors:[
{name:"Sample Lighting Co.",url:"https://example.com/lighting",categories:["Lighting"],rooms:["Living room","Bedroom"],priceLevel:2,description:"Warm lamps and simple pendants."},
{name:"Sample Sofa House",url:"https://example.com/sofas",categories:["Furniture"],rooms:["Living room"],priceLevel:3,description:"Made-to-order sofas in smaller sizes.",commission:true},
{name:"Sample Paint Shop",url:"https://example.com/paint",categories:["Paint"],rooms:["Kitchen","Bedroom"],priceLevel:1,description:"Peel-and-stick color samples."}]},demoCtx());
const demoToken=()=>{const b=demoStore.bookings()[0];if(!b)throw Error("The sample bookings have been deleted. Reload the preview to bring them back.");return b.token};
{const [lamps,sofas]=demoStore.vendors(),id=demoStore.bookings()[0].id,pick=x=>handle("POST","/api/bookings/"+demoToken()+"/picks",{},x,demoCtx()).body.picks.at(-1).id;
handle("POST","/api/owner/booking/"+id+"/vendors",{},{vendors:[{vendorId:lamps.id,note:"Try two floor lamps at the dark end."},{vendorId:sofas.id,note:"Their 72 inch sofa would clear the walkway."}]},demoCtx());
const first=pick({vendorId:lamps.id,name:"Arc floor lamp",url:"https://example.com/lighting/arc",price:"249",room:"Living room",note:"Is brass too much?"});pick({vendorId:sofas.id,name:"Slim sofa, 72 inch",url:"https://example.com/sofas/slim",price:"1899.50",room:"Living room"});
handle("POST","/api/owner/booking/"+id+"/picks/"+first,{},{status:"approved",reply:"Brass will look great with the yellow cushion."},demoCtx())}
`;
mkdirSync("preview", { recursive: true });
w("preview/index.html", src.replace("/*CORE*/", () => core).replace("/*BACKEND*/", () => demo).replace("/*DEMO*/false/*END*/", "true"));
