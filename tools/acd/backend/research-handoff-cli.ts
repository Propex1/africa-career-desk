import {readFileSync} from "node:fs";
import {isAbsolute,resolve} from "node:path";
import {Pool} from "pg";
import {appendReview} from "./research-handoff.ts";

async function main(){
  const [parent,file,...rest]=process.argv.slice(2);
  if(!/^(?:latest|\d+)$/.test(parent)||!file||!isAbsolute(file)||resolve(file).startsWith(process.cwd()+"/")||rest.length)
    throw Error("Expected parent batch ID and private handoff file");
  const u=new URL(process.env.ACD_PREVIEW_MIGRATOR_URL??"");
  if(u.protocol!=="postgresql:"||u.hostname!=="ep-blue-cloud-bcsdhj5c.c-16.us-east-1.aws.neon.tech"||
    u.username!=="acd_preview_migrator"||!u.password||u.pathname!=="/acd_preview"||
    (u.port&&u.port!=="5432")||u.hash||u.searchParams.size!==2||
    u.searchParams.get("sslmode")!=="verify-full"||u.searchParams.get("channel_binding")!=="require")
    throw Error("Expected a dedicated protected preview connection");
  const pool=new Pool({connectionString:u.href,enableChannelBinding:true,max:1,connectionTimeoutMillis:8000});
  try{console.log(await appendReview(pool,parent,JSON.parse(readFileSync(file,"utf8"))))}
  finally{await pool.end()}
}
main().catch(()=>{console.error("Protected handoff failed. Check the parent, packet and preview configuration.");process.exitCode=1});
