import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { monitoredShadowBatch, verifyMonitoredShadowBatch } from '../../tools/acd/backend/hosted-shadow.ts';
import { openWorkableFormBrowser } from '../../tools/acd/backend/workable-form-browser.ts';
import { sources } from '../../tools/acd/registry.ts';

const now = new Date().toISOString();
const safeRead = async url => {
  const response = await fetch(url, {signal:AbortSignal.timeout(8000), redirect:'error'});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
};
const norm = value => (value ?? '').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/<[^>]*>/g,' ')
  .replace(/&amp;/g,'&').replace(/&nbsp;|&#xa0;/gi,' ').replace(/&middot;/g,'·').replace(/&quot;/g,'"')
  .replace(/&#(x[\da-f]+|\d+);/gi,(_,code)=>{const n=code[0].toLowerCase()==='x'?parseInt(code.slice(1),16):Number(code);return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';})
  .replace(/\s+/g,' ').trim();
const boardJobs = await (await safeRead('https://boards-api.greenhouse.io/v1/boards/acumen/jobs?content=true')).json();
const sets = [['acumen-greenhouse-pilot', boardJobs.jobs.slice(0,3).map(r=>({
  requisitionId:String(r.id),detailUrl:r.absolute_url,title:norm(r.title),location:r.location.name,description:norm(r.content),
}))]];
for (const [id, host] of [['crossboundary-jazzhr','crossboundary.applytojob.com'],['open-capital-jazzhr','opencapitaladvisors.applytojob.com']]) {
  const base = `https://${host}`;
  const list = await (await safeRead(base+'/apply/')).text();
  const links = [...new Set([...list.matchAll(/href=["']([^"']*\/apply\/[A-Za-z0-9]+\/[^"']+)["']/gi)]
    .map(([,raw])=>new URL(raw,base)).filter(u=>u.origin===base && /^\/apply\/[A-Za-z0-9]+\/[\w-]+\/?$/.test(u.pathname)).map(u=>u.href))].slice(0,3);
  const rows = [];
  for (const detailUrl of links) {
    const html = await (await safeRead(detailUrl)).text();
    const data = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
      .flatMap(([,raw])=>{try{return [JSON.parse(raw)]}catch{return []}}).find(r=>r?.['@type']==='JobPosting');
    const requisitionId = new URL(detailUrl).pathname.split('/')[2];
    const location = [data?.jobLocation].flat().filter(Boolean).map(({address:a})=>[a?.addressLocality,a?.addressRegion,typeof a?.addressCountry==='string'?a.addressCountry:a?.addressCountry?.name].filter(Boolean).join(', ')).join('; ');
    console.log(JSON.stringify({jazz:id,schemaIdMatches:data?.uniqueJobCode===requisitionId,schemaUrlMatches:data?.url===detailUrl,
      formActionRequisition:[...html.matchAll(/<form\b[^>]*action=["']([^"']+)["']/gi)].map(([,raw])=>{const u=new URL(raw,detailUrl);return {host:u.hostname===host,exact:u.pathname.split('/')[2]===requisitionId,segments:u.pathname.split('/').length};})}));
    if(data?.description) rows.push({requisitionId,detailUrl,title:norm(data.title),location,description:norm(data.description)});
  }
  sets.push([id, rows]);
}
for (const [id, tenant] of [['afreximbank-workable-retained','afreximbank'],['findev-workable','findevcanada']]) {
  const source = sources.find(s=>s.id===id);
  const list = await (await safeRead(source.url)).text();
  const rows = [];
  for(const line of list.split('\n').filter(l=>l.includes('/jobs/view/')).slice(0,2)){
    const match = /https:\/\/apply\.workable\.com\/[^/]+\/jobs\/view\/([\w-]+)\.md/.exec(line);
    if(!match || new URL(match[0]).pathname.split('/')[1]!==tenant) continue;
    const [,title,,location] = line.split('|').map(s=>s.trim());
    const md = await (await safeRead(match[0])).text();
    const applicationUrl = /\[Apply[^\]]*\]\((https:\/\/apply\.workable\.com\/[^)]+\/apply)\)/i.exec(md)?.[1];
    console.log(JSON.stringify({workable:id,hasApply:Boolean(applicationUrl),length:norm(md).length,
      applyAnchors:[...md.matchAll(/\[Apply[^\]]*\]\(/gi)].length}));
    rows.push({requisitionId:match[1],detailUrl:match[0],applicationUrl,title:norm(title),location,description:norm(md)});
  }
  sets.push([id,rows]);
}
const monitorSources = [];
const candidates = [];
for (const [id, rows] of sets) {
  const source = sources.find(s=>s.id===id);
  const sourceId = id.replace(/-(?:pilot|retained)$/, '');
  monitorSources.push({sourceId,employerId:source.employerId,sourceUrl:source.url,checkedAt:now,status:'complete',count:rows.length});
  for(const row of rows) candidates.push({job:{...row,id:createHash('sha256').update(JSON.stringify([source.employerId,'req:'+row.requisitionId])).digest('hex'),
    lastSeen:now,employerId:source.employerId,sightings:{[sourceId]:{lastSeen:now,consecutiveAbsences:0}}}});
}
const raw=JSON.stringify({schemaVersion:1,startedAt:now,completedAt:now,sources:monitorSources,candidates});
const batch=monitoredShadowBatch(raw,[],new Date());
const { chromium: browserFactory } = createRequire(import.meta.url)(process.env.ACD_LOCAL_PLAYWRIGHT);
const browser = await browserFactory.launch({executablePath:process.env.ACD_VERIFY_CHROMIUM,headless:true});
try {
  for (const [sourceId, rows] of sets.filter(([id])=>id.includes('workable'))) {
    const row = rows[0];
    const page = await browser.newPage();
    const assets = new Set();
    page.on("request", r=>assets.add(new URL(r.url()).hostname));
    await page.goto(row.applicationUrl, {waitUntil:'domcontentloaded'});
    await page.locator('form input[type=email]').first().waitFor({timeout:6500}).catch(()=>{});
    const headings=(await page.getByRole('heading').allTextContents()).filter(Boolean);
    console.log(JSON.stringify({browser:sourceId, assetHosts:[...assets].sort(), headingCount:headings.length,
      headingMatch:headings.some(h=>norm(h)===norm(row.title)), documentTitleMatch:(await page.title()).includes(row.title),
      hasEmail:await page.locator('form input[type=email]').count(), files:await page.locator('form input[type=file]').count()}));
    await page.close();
  }
} finally {await browser.close();}
const chromium=await openWorkableFormBrowser(process.env.ACD_VERIFY_CHROMIUM);
try {
  const result=await verifyMonitoredShadowBatch(batch,[],{readWorkableForm:chromium.read});
  console.log(JSON.stringify({results:result.summaries,reviews:result.batch.checks.map(c=>[c.sourceId,c.sourceReviews?.length??0])}));
} finally {
  await chromium.close();
}

for (const [id, link] of [
  ['ebrd','https://jobs.ebrd.com/search/?q='],
  ['verod','https://verodcapitalmanagement.bamboohr.com/careers/list'],
  ['meridiam','https://careers.meridiam.com/api/offers/'],
  ['standardBank','https://api.smartrecruiters.com/v1/companies/StandardBankGroup/postings?limit=1'],
]) {
  try {
    const feed = await safeRead(link);
    let detail;
    if (id==='ebrd') {
      const html = await feed.text();
      const route = [...html.matchAll(/href=["']([^"']*\/job\/[^"']+\/\d+\/?)["']/gi)]
        .map(([,raw])=>new URL(raw,link)).find(u=>u.origin===new URL(link).origin);
      if (route) {
        const page = await safeRead(route);
        detail = await page.text();
        console.log(JSON.stringify({source:id,posting:page.status,jobDescription:/class=["'][^"']*jobdescription/i.test(detail),sfLocation:/jobGeoLocation/i.test(detail),
          ldJobPosting:/application\/ld\+json[\s\S]*?"JobPosting"/.test(detail),apply:/Apply now/i.test(detail),form:/<input\b[^>]*type=["']file["']/i.test(detail)}));
      }
      continue;
    }
    const data = await feed.json();
    if(id==='verod'){
      const job=data.result?.[0];
      if(job?.id&&/^\d+$/.test(String(job.id)))detail=new URL('/careers/'+job.id,link);
    } else if(id==='meridiam'){
      detail=new URL(data.offers[0].careers_apply_url,link);
    } else {
      const ref=new URL(data.content[0].ref);
      if(ref.origin===new URL(link).origin&&ref.pathname.startsWith('/v1/companies/StandardBankGroup/postings/')){
        const job=await(await safeRead(ref)).json();
        detail=new URL(job.applyUrl);
      }
    }
    if(detail && (detail.origin===new URL(link).origin||detail.origin==='https://jobs.smartrecruiters.com')){
      const r=await fetch(detail,{signal:AbortSignal.timeout(8000),redirect:'manual'});
      const page=await r.text();
      const forms=[...page.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)];
      const headingTags=[...page.matchAll(/<(h1|title)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
      console.log(JSON.stringify({source:id,detail:r.status,forms:forms.map(([,attrs,body])=>({explicitAction:/action=/i.test(attrs),email:/type=["']email/i.test(body),file:/type=["']file/i.test(body)})),headingTags:headingTags.map(([,tag])=>tag),staticCandidateForm:/<input\b[^>]*type=["']email["']/i.test(page)&&/<input\b[^>]*type=["']file["']/i.test(page)}));
    }
  } catch {console.log(JSON.stringify({source:id,detail:'request_or_parse_failed'}));}
}
