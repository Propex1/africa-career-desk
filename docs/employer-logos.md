# Employer logos

Use one local image on the job board and the detail page. A saved listing’s own logo takes priority. When a feed omits it, use the reviewed employer name in `src/lib/employer-logos.ts`. Register exact aliases. Confirm subsidiaries and joint ventures individually. Never guess an employer from a partial match or initials.

1. Check `public/logos/` and existing aliases first. Use the employer’s official brand page, website header or authorised recruiting site for any missing artwork. Record the source below. Avoid session links, tracking pixels and remote images at render time.
2. Preserve the original colours, proportions and clear space. For a new asset, use a local lossless WebP with a short lowercase name. Render vector art at high resolution and remove only excess blank margins. Aim for two or more pixels per displayed pixel where available.
3. Use `LogoContainer` for all sizes. Keep the mark centred within 90% of tile width and 82% of height. Fit the entire mark. For art with large built-in margins, use reviewed optical bounds in `src/components/logo-presentation.ts`. White wordmarks need a contrasting tile.
4. Inspect a mobile card, desktop card and detail page. Check the final deployed image response and the initials fallback for a missing asset. Test an employer with multiple vacancies and one with a missing feed logo.

## New local assets, 24 December 2026

The Co-op Trust listing uses the Co-operative Bank of Kenya careers branding. ARM Investment Managers uses the ARM group mark. The Group’s Access Bank symbol and ValuAlliance wordmark came from the recruitment pages below.

| File | Source |
| --- | --- |
| `cic-group.webp` | https://ke.cicinsurancegroup.com/wp-content/uploads/2021/08/CIC_Group_Logo.png |
| `capital-a.webp` | https://caib.co.ke/wp-content/uploads/2025/03/CAIB-Primary-Lockup.svg |
| `coop-bank-kenya.webp` | https://www.co-opbank.co.ke/wp-content/uploads/2026/05/Coop-Logo-02-1.png |
| `uba.webp` | https://www.ubauganda.com/wp-content/uploads/sites/22/2018/06/UBA-Logo.svg |
| `bridge-securities.webp` | https://www.bridge-securities.com/storage/medias/2026/12/160e76a1bb4d536e6a8beb45f9a9d742.png |
| `oasis-group.webp` | https://static.wixstatic.com/media/61abf8_38b11b9cd56d4b7693177bfa1e781210%7Emv2.png/v1/fill/w_192%2Ch_192%2Clg_1%2Cusm_0.66_1.00_0.01/61abf8_38b11b9cd56d4b7693177bfa1e781210%7Emv2.png |
| `arm-trustees.webp` | https://www.arm.com.ng/wp-content/uploads/2021/08/trustee-logo.webp |
| `arm-investments.webp` | https://www.arm.com.ng/wp-content/uploads/2025/12/ARM_StoneandBlack-01-01-01.png |
| `access-bank.webp` | https://apply.workable.com/access-bank/ |
| `flat6labs.webp` | https://flat6labs.com/wp-content/themes/flat6labs/images/F6-New-Icon-Logo.png |
| `parthian.webp` | https://parthianpartnersng.com/wp-content/uploads/2022/06/parthian-partners-logo.png |
| `citadel.webp` | https://www.citadel.co.za/wp-content/uploads/2024/08/citadel-logo-1.png |
| `coronation.webp` | https://www.coronation.com/globalassets/coronation-logo.jpg |
| `dpi.webp` | https://www.dpi-llp.com/wp-content/themes/DPI/assets/img/logo.svg |
| `verod.webp` | https://www.verod.com/#svg10068311132 |
| `coca-cola-company.webp` | https://www.coca-colacompany.com/content/dam/corporate/us/en/tccc/icons/tccc-logo-white.jpg |
| `valualliance.webp` | https://acacareers.seamlesshiring.com/job/view/4877 |
| `fsd-africa.webp` | https://fsdafrica.org/wp-content/themes/fsda-creative/assets/images/logo.png |

Co-op Bank, Parthian Partners and Bridge Securities use light lettering. Keep their contrasting tiles when changing the layout. Coronation’s blue tile matches its supplied background. CFG Capital vacancies on CFG Bank’s portal use the portal’s existing CFG Bank mark. Never substitute an unrelated asset when a logo is missing.
