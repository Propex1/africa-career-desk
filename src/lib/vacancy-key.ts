// Stable job selectors can appear in several URL encodings. Only use a
// matching issuer + vacancy ID to flag a conflict. Never merge on title alone.
export function vacancyKey(raw:string){
  const u=URL.parse(raw);
  if(!u||u.protocol!=="https:"||u.username||u.password)return raw;
  const host=u.hostname, path=u.pathname;
  if(host==="externalcareers.ninetyone.com" && path==="/experienced-hires/details.html" &&
     u.searchParams.getAll("jobId").length===1 && /^\d+$/.test(u.searchParams.get("jobId")??""))
    return host+":"+u.searchParams.get("jobId");
  if(host==="apply.workable.com"){
    const id=/^\/(?:[\w-]+\/)?j\/([a-f0-9]{10})\/?$/i.exec(path)?.[1];
    if(id)return host+":"+id.toLowerCase();
  }
  if(host==="api.smartrecruiters.com" || host==="jobs.smartrecruiters.com" ||
     host==="www.standardbank.com"){
    const id=/\/(\d{15})(?:-|\/|$)/.exec(path)?.[1]??u.searchParams.get("jobID");
    if(id&&/^\d{15}$/.test(id))return "smartrecruiters:"+id;
  }
  if(host==="jobs.totalenergies.com" && path.includes("/JobDetail")){
    const id=/\/(\d+)\/?$/.exec(path)?.[1]??u.searchParams.get("jobId");
    if(id&&/^\d+$/.test(id))return host+":"+id;
  }
  return raw.replace(/\/+$/,"");
}
