import type {Opportunity} from "@/types";
// Reversible website maintenance; original records and editorial history are retained.
export const DELETE_CHECK_2026_12_11_IDS = ["DRAFT-b4ed303f3a82","DRAFT-9c3167de7714","DRAFT-c425f1e0ee28","DRAFT-ab70fe1b5687"];
export const DELETE_CHECK_2026_12_11_CLOSURES = {
  "DRAFT-ab70fe1b5687": {
    "verifiedAt": "2026-12-11",
    "reason": "The exact Acumen Associate, Business Readiness link redirects to current openings and explicitly states “The job you are looking for is no longer open.” The official exact-job API returns404 / Job not found; current complete11-job inventory omits it.",
    "evidence": "https://job-boards.greenhouse.io/acumen/jobs/8960114002"
  }
};
export const DELETE_CHECK_2026_12_11_FIELDS: Record<string, Partial<Opportunity>> = {
  "DRAFT-b569cba321c1": {
    "deadlineDisplay": "2027-01-08",
    "lastChecked": "2026-12-11",
    "applicationNotes": "Permanent position in Midrand, South Africa, reference DBS261202-1. Applications close on 8 January 2027. Apply through DBSA’s official role page; an employer recruitment account is required."
  },
  "DRAFT-7bc2d331a7a1": {
    "deadlineDisplay": "2027-01-08",
    "lastChecked": "2026-12-11"
  },
  "DRAFT-fa6b8993d7de": {
    "deadlineDisplay": "2027-01-08",
    "lastChecked": "2026-12-11"
  }
};
export const DELETE_CHECK_2026_12_11_DEADLINES = {
  "DRAFT-b569cba321c1": {
    "deadlineDate": "2027-01-08",
    "authority": "official_ats",
    "sourceUrl": "https://dbsa.erecruit.co/candidateapp/Jobs/View/DBS261202-1",
    "verifiedAt": "2026-12-11",
    "statement": "Current exact DBSA role Head: Programme Operations lists Closing Date 2027-01-08; the previous date 2026-12-17 has been extended."
  },
  "DRAFT-7bc2d331a7a1": {
    "deadlineDate": "2027-01-08",
    "authority": "official_ats",
    "sourceUrl": "https://dbsa.erecruit.co/candidateapp/Jobs/View/DBS261130-2",
    "verifiedAt": "2026-12-11",
    "statement": "Current exact DBSA role Principal Fund Management Specialist lists Closing Date 2027-01-08; the previous date 2026-12-17 has been extended."
  },
  "DRAFT-fa6b8993d7de": {
    "deadlineDate": "2027-01-08",
    "authority": "official_ats",
    "sourceUrl": "https://dbsa.erecruit.co/candidateapp/Jobs/View/DBS261202-3",
    "verifiedAt": "2026-12-11",
    "statement": "Current exact DBSA role Fund Management Specialist lists Closing Date 2027-01-08; the previous date 2026-12-17 has been extended."
  }
} as const;
