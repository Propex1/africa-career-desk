"""Capture desktop and mobile layouts of the standalone ACD 2.0 prototype.

Usage: python3 tools/capture-layouts.py <base url> <out dir> [only-name-substring]
Each scenario starts from a fresh page load, drives the prototype through its
public component API (window.acdPrototype) or real clicks, then screenshots.
"""
import json, os, sys
from playwright.sync_api import sync_playwright

BASE, OUT = sys.argv[1], sys.argv[2]
ONLY = sys.argv[3] if len(sys.argv) > 3 else ""
HIDE_TOOLS = ".pbar{display:none!important}"
FLATTEN = ".app-scroll{height:auto!important;overflow:visible!important}.mp-prefs .ob-foot{position:static!important}"

EAST = ["Comoros", "Djibouti", "Eritrea", "Ethiopia", "Kenya", "Madagascar", "Mauritius", "Rwanda", "Seychelles", "Somalia", "South Sudan", "Sudan", "Tanzania", "Uganda"]
SAM = "P.setState({user:{name:'Sam Mensah',email:'sam.mensah@example.com',onboarded:false}})"
FILLED = "P.setState({ob:{areas:['private-markets','development-finance'],subs:{},countries:%s.concat(['Ghana']),levels:['Analyst','Associate'],freq:'weekly'}})" % json.dumps(EAST)
JOB = "{title:'Investment Analyst',company:'Kilima Growth Partners',host:'careers.kilima-growth.example',kind:'job',id:'j1'}"

# name, start, list of JS steps (strings) or ("click", selector), mode ("page" = full page, "view" = viewport), devices
S = [
    ("01-jobs-board-guest", "guest", [], "page", "dm"),
    ("02-jobs-board-career-area-filter", "guest", ["P.setState({openFilter:'career'})"], "view", "d"),
    ("03-jobs-board-mobile-filters", "guest", ["P.setState({mFilters:true})"], "view", "m"),
    ("04-jobs-board-no-results", "guest", ["P.setState({q:'zzzz'})"], "page", "dm"),
    ("05-jobs-board-loading", "guest", ["P.setState({sim:'loading'})"], "view", "dm"),
    ("06-jobs-board-load-error", "guest", ["P.setState({sim:'error'})"], "view", "dm"),
    ("07-job-detail", "guest", ["P.openJob('j1')"], "page", "dm"),
    ("08-apply-transition-dialog", "guest", ["P.openJob('j1')", "P.openApply(%s)" % JOB], "view", "dm"),
    ("09-save-prompt-guest", "guest", ["P.setState({dialog:'savePrompt', pending:{jobId:'j1'}})"], "view", "dm"),
    ("10-programmes", "guest", ["P.go('programmes')"], "page", "dm"),
    ("11-programme-detail", "guest", ["P.setState({route:'programme', progId:P.D().programmes[0].id})"], "page", "dm"),
    ("12-open-applications", "guest", ["P.go('openapps')"], "page", "dm"),
    ("13-open-application-detail", "guest", ["P.setState({route:'openapp', oaId:P.D().openApps[0].id})"], "page", "dm"),
    ("14-for-employers", "employers", [], "page", "dm"),
    ("15-contact-modal", "employers", ["P.setState({dialog:'contact', ct:P.ctEmpty()})"], "view", "dm"),
    ("16-contact-modal-submit-vacancy-errors", "employers", ["P.setState({dialog:'contact', ct:Object.assign(P.ctEmpty(),{type:'submit'})})", ("click", ".dlg .btn-primary")], "view", "dm"),
    ("17-contact-modal-promote", "employers", ["P.setState({dialog:'contact', ct:Object.assign(P.ctEmpty(),{type:'promote'})})"], "view", "dm"),
    ("18-contact-modal-success", "employers", ["P.setState({dialog:'contact', ct:Object.assign(P.ctEmpty(),{type:'submit',company:'Kilima Growth Partners',email:'hr@kilima-growth.example',status:'success'})})"], "view", "dm"),
    ("19-about", "guest", ["P.go('about')"], "page", "dm"),
    ("20-privacy-policy-placeholder", "guest", ["P.setState({route:'legal', legal:'Privacy Policy'})"], "page", "d"),
    ("21-sign-up", "new-candidate", [], "page", "dm"),
    ("22-sign-up-errors", "new-candidate", [("click", "form .btn-primary, .auth2 .btn-primary")], "page", "dm"),
    ("23-log-in", "guest", ["P.go('login')"], "page", "dm"),
    ("24-reset-password", "guest", ["P.go('recover')"], "page", "d"),
    ("25-reset-password-sent", "guest", ["P.go('recover')", "P.setState({recover:{email:'amina.diallo@example.com',error:'',sent:true}})"], "page", "d"),
    ("26-onboarding-preferences-empty", "incomplete", ["P.go('onboarding')"], "page", "dm"),
    ("27-onboarding-preferences-errors", "incomplete", ["P.go('onboarding')", ("click", ".ob-foot .btn-primary")], "page", "d"),
    ("28-onboarding-preferences-filled", "incomplete", ["P.go('onboarding')", FILLED], "page", "dm"),
    ("29-onboarding-country-dropdown-open", "incomplete", ["P.go('onboarding')", FILLED, "P.setState({cpOpen:true})", "P.scrollToSec('pe-c-h')"], "view", "dm"),
    ("30-onboarding-about-you", "incomplete", ["P.go('profileStep')"], "page", "dm"),
    ("31-for-you-board", "candidate", [], "page", "dm"),
    ("32-for-you-no-matches", "candidate", ["P.setState({sim:'nomatch'})"], "view", "d"),
    ("33-account-menu", "candidate", ["P.setState({acctMenu:true})"], "view", "d"),
    ("34-mobile-menu-signed-in", "candidate", ["P.setState({mnav:true})"], "view", "m"),
    ("35-mobile-menu-guest", "guest", ["P.setState({mnav:true})"], "view", "m"),
    ("36-job-detail-did-you-apply", "candidate", ["P.openJob('j5')", "P.setState({applied:{j5:true}})"], "page", "dm"),
    ("37-job-detail-marked-applied", "candidate", ["P.openJob('j12')"], "page", "d"),
    ("38-my-jobs-saved", "myjobs", [], "page", "dm"),
    ("39-my-jobs-applied", "myjobs", ["P.setState({myTab:'applied'})"], "page", "dm"),
    ("40-my-jobs-archived", "myjobs", ["P.setState({myTab:'archived'})"], "page", "d"),
    ("41-toast-with-undo", "myjobs", ["P.setStatus('j20','applied')"], "view", "dm"),
    ("42-my-profile-personal-information", "candidate", ["P.go('profile')"], "page", "dm"),
    ("43-my-profile-job-preferences", "candidate", ["P.go('alerts')"], "page", "dm"),
    ("44-my-profile-job-preferences-unsaved", "candidate", ["P.go('alerts')", "P.setFreq('daily')"], "view", "dm"),
    ("45-my-profile-countries-with-region", "candidate", ["P.go('alerts')", "P.toggleRegionPref('R-EAST')", "P.setState({cpOpen:true})", "P.scrollToSec('pe-c-h')"], "view", "dm"),
    ("46-account-settings", "candidate", ["P.go('settings')"], "page", "dm"),
    ("47-delete-account-dialog", "candidate", ["P.go('settings')", "P.setState({dialog:'del'})"], "view", "d"),
    ("48-sample-alert-email", "candidate", ["P.go('email')"], "page", "dm"),
    ("49-unsubscribe", "candidate", ["P.setState({route:'unsub'})"], "page", "dm"),
    ("50-finish-setup-prompt", "incomplete", ["P.setState({dialog:'finishSetup'})"], "view", "d"),
    ("51-editorial-workspace", "editorial", [], "page", "d"),
]

DEV = {"d": dict(viewport={"width": 1440, "height": 900}, device_scale_factor=1),
       "m": dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)}

os.makedirs(os.path.join(OUT, "desktop"), exist_ok=True)
os.makedirs(os.path.join(OUT, "mobile"), exist_ok=True)
problems = []
with sync_playwright() as p:
    exe = os.environ.get("CHROME_PATH")  # optional: use an installed Chrome instead of Playwright's Chromium
    b = p.chromium.launch(**({"executable_path": exe} if exe else {}))
    for name, start, steps, mode, devs in S:
        if ONLY and ONLY not in name:
            continue
        for d in devs:
            ctx = b.new_context(**DEV[d], reduced_motion="reduce")
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)[:300]))
            pg.on("console", lambda m: m.type == "error" and "favicon" not in m.text and errs.append(m.text[:300]))
            pg.goto(f"{BASE}/index.html?start={start}")
            pg.wait_for_function("() => document.fonts.status === 'loaded' && !!window.acdPrototype")
            pg.add_style_tag(content=HIDE_TOOLS)
            pg.evaluate("window.P = window.acdPrototype")
            for st in steps:
                if isinstance(st, tuple):
                    pg.locator(st[1]).first.click()
                else:
                    pg.evaluate(st)
                pg.wait_for_timeout(250)
            pg.wait_for_timeout(500)
            if mode == "page":
                pg.add_style_tag(content=FLATTEN)
                pg.wait_for_timeout(200)
            path = os.path.join(OUT, "desktop" if d == "d" else "mobile", name + ".png")
            pg.screenshot(path=path, full_page=(mode == "page"))
            if errs:
                problems.append((name, d, errs))
            ctx.close()
        print("ok", name, flush=True)
    b.close()
print("PROBLEMS", json.dumps(problems, indent=1))
