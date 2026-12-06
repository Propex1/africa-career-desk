import type { Metadata } from "next";
import Image from "next/image";
import { connection } from "next/server";
import { CAREER_AREAS } from "@/data/career-taxonomy";
import { previewEmployerAvailable } from "@/lib/preview-employer-intake";
import { isOwnerReviewDeployment } from "../../../tools/acd/backend/preview-postgres-config";
import EmployerContact from "./EmployerContact";

export const metadata: Metadata = {
  title: "For Employers | Africa Career Desk",
  description: "Connect with a specialised community of finance, investment and banking professionals across Africa.",
  alternates: { canonical: "/for-employers/" },
};

const roleTypeCount = CAREER_AREAS.reduce((count, area) => count + area.subcategories.length, 0);

export default async function ForEmployersPage() {
  if (isOwnerReviewDeployment(process.env)) await connection();
  const localIntake = process.env.NODE_ENV === "development" && Boolean(process.env.ACD_LOCAL_RELEASE_CANDIDATE_PORT);
  const intake = localIntake ? "local" : await previewEmployerAvailable() ? "preview" : null;
  return (
    <EmployerContact intake={intake}>
      <div className="emp3">
        <div className="emp3-in">
          <section className="emp3-hero" aria-labelledby="emp-h">
            <div className="emp3-copy">
              <h1 id="emp-h" className="rise">Reach Africa’s finance talent.</h1>
              <p className="rise d1">Connect with a specialised community of finance, investment and banking professionals across Africa.</p>
              <div className="rise d2"><button type="button" className="btn btn-primary btn-lg" data-enquiry="">Get in touch</button></div>
            </div>
            <div className="map-wrap" role="img" aria-label="Map of Africa with highlighted markets including Casablanca, Cairo, Dakar, Lagos, Nairobi and Johannesburg">
              <span className="map-ring r1" aria-hidden="true"></span>
              <span className="map-ring r2" aria-hidden="true"></span>
              <Image className="map-dots" src="/brand/africa-map-dots-navy.svg" alt="" width="536" height="569" />
              <svg className="map-live" viewBox="0 0 536 569" aria-hidden="true">
                <path className="route" style={{ animationDelay: "0.5s" }} d="M106.9 33.8 Q194.2 123.0 163.8 244.1"></path>
                <path className="route" style={{ animationDelay: "0.6s" }} d="M15.4 174.7 Q83.4 187.7 107.9 252.4"></path>
                <path className="route" style={{ animationDelay: "0.7s" }} d="M163.8 244.1 Q307.6 203.0 417.8 304.1"></path>
                <path className="route" style={{ animationDelay: "0.8s" }} d="M364.5 65.5 Q458.0 169.9 417.8 304.1"></path>
                <path className="route" style={{ animationDelay: "0.9s" }} d="M417.8 304.1 Q328.5 378.5 345.3 493.5"></path>
                <path className="route" style={{ animationDelay: "1s" }} d="M163.8 244.1 Q324.4 318.0 345.3 493.5"></path>
                <path className="route" style={{ animationDelay: "1.1s" }} d="M345.3 493.5 Q295.6 502.5 277.3 549.5"></path>
                <path className="route" style={{ animationDelay: "1.2s" }} d="M136.5 250.6 Q268.1 215.3 367 309"></path>
                <path className="comet" style={{ animationDelay: "1.6s" }} d="M106.9 33.8 Q194.2 123.0 163.8 244.1"></path>
                <path className="comet" style={{ animationDelay: "3.1s" }} d="M15.4 174.7 Q83.4 187.7 107.9 252.4"></path>
                <path className="comet" style={{ animationDelay: "2.2s" }} d="M163.8 244.1 Q307.6 203.0 417.8 304.1"></path>
                <path className="comet" style={{ animationDelay: "3.8s" }} d="M364.5 65.5 Q458.0 169.9 417.8 304.1"></path>
                <path className="comet" style={{ animationDelay: "4.6s" }} d="M417.8 304.1 Q328.5 378.5 345.3 493.5"></path>
                <path className="comet" style={{ animationDelay: "2.7s" }} d="M163.8 244.1 Q324.4 318.0 345.3 493.5"></path>
                <path className="comet" style={{ animationDelay: "5.2s" }} d="M345.3 493.5 Q295.6 502.5 277.3 549.5"></path>
                <path className="comet" style={{ animationDelay: "4.1s" }} d="M136.5 250.6 Q268.1 215.3 367 309"></path>
                <circle className="halo" cx="106.9" cy="33.8" r="10"></circle>
                <circle className="halo" cx="364.5" cy="65.5" r="10"></circle>
                <circle className="halo" cx="15.4" cy="174.7" r="10"></circle>
                <circle className="halo" cx="163.8" cy="244.1" r="10"></circle>
                <circle className="halo" cx="417.8" cy="304.1" r="10"></circle>
                <circle className="halo" cx="345.3" cy="493.5" r="10"></circle>
                <circle className="pulse" style={{ animationDelay: "0s" }} cx="106.9" cy="33.8" r="6"></circle>
                <circle className="pulse" style={{ animationDelay: "0.8s" }} cx="364.5" cy="65.5" r="6"></circle>
                <circle className="pulse" style={{ animationDelay: "1.6s" }} cx="15.4" cy="174.7" r="6"></circle>
                <circle className="pulse" style={{ animationDelay: "0.4s" }} cx="163.8" cy="244.1" r="6"></circle>
                <circle className="pulse" style={{ animationDelay: "1.2s" }} cx="417.8" cy="304.1" r="6"></circle>
                <circle className="pulse" style={{ animationDelay: "2s" }} cx="345.3" cy="493.5" r="6"></circle>
                <circle className="city" cx="106.9" cy="33.8" r="4.5"></circle>
                <circle className="city" cx="364.5" cy="65.5" r="4.5"></circle>
                <circle className="city" cx="15.4" cy="174.7" r="4.5"></circle>
                <circle className="city" cx="163.8" cy="244.1" r="4.5"></circle>
                <circle className="city" cx="417.8" cy="304.1" r="4.5"></circle>
                <circle className="city" cx="345.3" cy="493.5" r="4.5"></circle>
                <circle className="city sm" cx="107.9" cy="252.4" r="3"></circle>
                <circle className="city sm" cx="136.5" cy="250.6" r="3"></circle>
                <circle className="city sm" cx="367" cy="309" r="3"></circle>
                <circle className="city sm" cx="277.3" cy="549.5" r="3"></circle>
                <text className="map-label" x="120" y="38">Casablanca</text>
                <text className="map-label" x="378" y="70">Cairo</text>
                <text className="map-label" x="4" y="158">Dakar</text>
                <text className="map-label" x="176" y="232">Lagos</text>
                <text className="map-label" x="431" y="308">Nairobi</text>
                <text className="map-label" x="359" y="498">Johannesburg</text>
              </svg>
              <div className="map-badge b1"><svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"></path><path d="M9 12l2 2 4-4"></path></svg><span>Editorially reviewed roles</span></div>
              <div className="map-badge b2"><svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="14" rx="2"></rect><path d="M8 7V4h8v3"></path></svg><span>{CAREER_AREAS.length} career areas · {roleTypeCount} role types</span></div>
            </div>
          </section>
        </div>
        <div className="ticker" aria-label="Career areas covered">
          <label className="employer-motion"><input type="checkbox" /> Pause animations</label>
          <div className="ticker-track">
            <ul className="ticker-list">
              {CAREER_AREAS.map(area => <li key={area.id}>{area.label}</li>)}
            </ul>
            <ul className="ticker-list" aria-hidden="true">
              {CAREER_AREAS.map(area => <li key={area.id}>{area.label}</li>)}
            </ul>
          </div>
        </div>
        <div className="emp3-in">
          <section className="emp3-sec" aria-labelledby="offer-h">
            <h2 className="emp2-h2" id="offer-h">What we offer</h2>
            <div className="offer2">
              <article className="offer2-card">
                <div className="offer2-ic"><svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h8.5L18 7v13.5H6z"></path><path d="M14.5 3.5V7H18"></path><path d="M9 11h6M9 14h6M9 17h4"></path></svg></div>
                <div className="offer2-body"><h3>Job listings</h3><p>List your finance and investment vacancies on Africa Career Desk for free, subject to editorial review.</p>
                  <ul className="emp3-checks">
                    <li><span className="ck" aria-hidden="true"><svg className="ic" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"></path></svg></span>Free standard listing for relevant roles</li>
                    <li><span className="ck" aria-hidden="true"><svg className="ic" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"></path></svg></span>Reviewed by our editorial team and linked to your official application page</li>
                    <li><span className="ck" aria-hidden="true"><svg className="ic" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"></path></svg></span>Found by candidates searching by career area, country and experience</li>
                    <li><span className="ck" aria-hidden="true"><svg className="ic" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"></path></svg></span>Included in personalised job alerts for matching candidates</li>
                  </ul>
                  <button type="button" className="offer2-link" data-enquiry="vacancy">Submit a vacancy<svg className="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"></path></svg></button></div>
              </article>
              <article className="offer2-card">
                <div className="offer2-ic"><svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 10v4h2.5l8 4.5v-13L6 10z"></path><path d="M6.5 14.2l1.3 4.8h2.4l-1-4"></path><path d="M17.5 9.5a3.5 3.5 0 010 5M19.5 7.5h1M19.5 16.5h1"></path></svg></div>
                <div className="offer2-body"><h3>Vacancy promotion</h3><p>Give your vacancies greater visibility through prominent placement on our job board, promotion on LinkedIn and inclusion in our newsletter.</p>
                  <ul className="emp3-checks">
                    <li><span className="ck" aria-hidden="true"><svg className="ic" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"></path></svg></span>Prominent placement on the ACD job board</li>
                    <li><span className="ck" aria-hidden="true"><svg className="ic" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"></path></svg></span>Promotion to our LinkedIn audience</li>
                    <li><span className="ck" aria-hidden="true"><svg className="ic" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"></path></svg></span>Featured in the ACD newsletter</li>
                    <li><span className="ck" aria-hidden="true"><svg className="ic" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"></path></svg></span>Planned with you personally by the ACD team</li>
                  </ul>
                  <button type="button" className="offer2-link" data-enquiry="promotion">Promote a vacancy<svg className="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"></path></svg></button></div>
              </article>
            </div>
          </section>
        </div>
        <section className="why-band" aria-labelledby="why-h">
          <Image className="why-map" src="/brand/africa-map-dots-light.svg" alt="" width="536" height="569" />
          <div className="emp3-in">
            <h2 className="emp2-h2" id="why-h">Why Africa Career Desk</h2>
            <div className="why2">
              <div><span className="why2-ic"><svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"></circle><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"></path><circle cx="16.5" cy="9" r="2.5"></circle><path d="M15.6 14.1c2.5-.1 4.4 1.5 4.9 4.4"></path></svg></span><div><h3>Focused audience</h3><p>Professionals in finance, investment, banking and financial leadership.</p></div></div>
              <div><span className="why2-ic"><svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"></path><path d="M9 12l2 2 4-4"></path></svg></span><div><h3>Curated platform</h3><p>Relevant opportunities, editorially reviewed and linked to official application sources.</p></div></div>
              <div><span className="why2-ic"><svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3.5l4-.5 2.5 1.5 2.5.5 1.5 2.5 1.5 1-1.5 2.5-1.5 2-.5 3-2 2.5-1.5 2-1.5.5-1-2-.5-3-1-2.5-2-1H5l-1.5-2V7.5l2-2.5z"></path><path d="M19.5 16l.5 2"></path></svg></span><div><h3>Africa-focused reach</h3><p>Coverage across African markets and international roles with an Africa mandate.</p></div></div>
            </div>
          </div>
        </section>
        <div className="emp3-in">
          <section className="cta3" aria-labelledby="cta-h">
            <Image className="cta3-map" src="/brand/africa-map-dots-navy.svg" alt="" width="536" height="569" />
            <div className="cta3-copy"><h2 className="emp2-h2" id="cta-h">Interested in working with us?</h2><p>Tell us about your hiring needs and we’ll get back to you personally.</p></div>
            <button type="button" className="btn btn-primary btn-lg" data-enquiry="">Get in touch</button>
          </section>
        </div>
      </div>
    </EmployerContact>
  );
}
