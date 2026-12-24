import test from 'node:test';
import assert from 'node:assert/strict';
import {approvedListing} from './research-review.ts';
test('Public employer job selectors are restricted to their own site and tenant',()=>{
 for(const path of [
 'myfocus.psg.co.za/CareerFocus/Vacancy/HRF_VACANCY_REPORT.aspx?qs='+'a'.repeat(62)+'%2B%2F',
 'candidate.hr-manager.net/ApplicationInit.aspx?DepartmentId=18958&MediaId=5&ProjectId=143697&cid=3045',
 'worldbankgroup.csod.com/ux/ats/careersite/1/home/requisition/39915?c=worldbankgroup',
 'externalcareers.ninetyone.com/experienced-hires/details.html?jobId=4436&jobTitle=Portfolio+Implementation+Analyst',
 'equitybank.taleo.net/careersection/ext_new/jobdetail.ftl?job=26000195&lang=en']){
 const url='https://'+path;
 assert.ok(approvedListing(new URL(url)));
 for(const bad of [url+'&next=https://example.com',url+'&cid=3045',url+'#redirect',url.replace('https://','https://user@'),url.replace('https://','https://fake.'),url.replace('https:','http:')])assert.ok(!approvedListing(new URL(bad)),bad)
 }
 for (const bad of ['https://candidate.hr-manager.net/ApplicationInit.aspx?DepartmentId=1&MediaId=5&ProjectId=2&cid=1','https://externalcareers.ninetyone.com/experienced-hires/details.html?jobId=42&jobTitle=%0A','https://worldbankgroup.csod.com/ux/ats/careersite/1/home/requisition/123?c=other'])assert.ok(!approvedListing(new URL(bad)));
});
import {vacancyKey} from './vacancy-key.ts';
test('shared links use the public vacancy identifier',()=>{
 const u='https://externalcareers.ninetyone.com/experienced-hires/details.html?jobId=4436&jobTitle=Portfolio+Implementation';
 assert.equal(vacancyKey(u),vacancyKey(u.replace('+','%20')));
 assert.notEqual(vacancyKey(u),vacancyKey(u.replace('4436','4437')));
});
