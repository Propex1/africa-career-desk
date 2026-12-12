"use client";

import { useEffect } from "react";
import type { BoardSection } from "@/types";
import { trackSectionViewed } from "@/lib/analytics";

/** Records a section on page entry or when its heading comes into view. */
export default function SectionViewTracker({ section, headingId }: {
  section: BoardSection;
  headingId?: string;
}) {
  useEffect(() => {
    if (!headingId || !("IntersectionObserver" in window)) {
      trackSectionViewed(section);
      return;
    }
    const heading = document.getElementById(headingId);
    if (!heading) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      trackSectionViewed(section);
    }, { rootMargin: "-72px 0px 0px" });
    observer.observe(heading);
    return () => observer.disconnect();
  }, [section, headingId]);

  return null;
}
