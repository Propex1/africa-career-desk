import Link from "next/link";
import Image from "next/image";

export default function Footer() {
  return (
    <footer className="border-t border-acd-border bg-acd-surface mt-5">
      <div className="max-w-[1180px] mx-auto px-8 py-5">
        <div className="flex items-center justify-between gap-6 flex-wrap">
          <Link href="/" className="flex items-center gap-2 no-underline">
            <Image src="/brand/logo-arch-light.svg" alt="Africa Career Desk" width={180} height={29} />
          </Link>

          <nav aria-label="Footer navigation" className="flex gap-6 flex-wrap">
            {[
              { label: "Jobs", href: "/" },
              { label: "Programmes", href: "/programmes" },
              { label: "Open Applications", href: "/open-applications" },
              { label: "For Employers", href: "/for-employers" },
              { label: "About", href: "/about" },
            ].map(({ label, href }) => (
              <Link
                key={label}
                href={href}
                className="text-[13.5px] text-acd-dim hover:text-acd-green transition-colors no-underline"
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>

        <div data-nosnippet className="mt-4 pt-4 border-t border-[#EEEEE7] flex items-center justify-between gap-4 flex-wrap">
          <p className="m-0 text-[12.5px] text-acd-dimmer">
            Curated, not scraped. Each role links to its employer or documented recruitment source.
          </p>
          <p className="m-0 text-[12.5px] text-acd-dimmer">
            &copy; 2026 Africa Career Desk
          </p>
        </div>

        <p data-nosnippet className="mt-3 text-[11.5px] leading-relaxed text-acd-dimmer">
          Africa Career Desk is an independent curated job-discovery platform.
          Company names and logos are used only to identify listed
          opportunities. Applications are submitted through official employer or
          application pages.
        </p>
      </div>
    </footer>
  );
}
