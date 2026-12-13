import { constants, createCipheriv, publicEncrypt, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { monitoredShadowBatch, verifyMonitoredShadowBatch } from "../../tools/acd/backend/hosted-shadow.ts";
import { openWorkableFormBrowser } from "../../tools/acd/backend/workable-form-browser.ts";

const source = await readFile(process.argv[2], "utf8");
const browser = await openWorkableFormBrowser(process.env.ACD_VERIFY_CHROMIUM);
try {
  const sample = monitoredShadowBatch(source, [], new Date(), { verifyApply: true });
  const { batch, summaries } = await verifyMonitoredShadowBatch(sample, [], { readWorkableForm: browser.read });
  const verified = batch.checks.reduce((count, check) => count + (check.sourceReviews?.length ?? 0), 0);
  if (!verified) throw new Error("No official application verification succeeded");
  const proof = gzipSync(JSON.stringify({ runId: process.env.GITHUB_RUN_ID, sha: process.env.GITHUB_SHA, batch, summaries }));
  if (proof.length > 250000) throw new Error("The verified source batch exceeds the one-time transfer bound");
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(proof), cipher.final()]);
  const publicKey = await readFile(new URL("./acd-one-time-source-public.pub", import.meta.url), "utf8");
  const wrappedKey = publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
  const sealed = Buffer.concat([wrappedKey, iv, cipher.getAuthTag(), ciphertext]).toString("base64");
  console.log(JSON.stringify({ day: batch.day, verified, sources: summaries }));
  for (const [index, chunk] of sealed.match(/.{1,4096}/g).entries()) console.log("ACD_SEALED_EVIDENCE", index, chunk);
} finally {
  await browser.close();
}
