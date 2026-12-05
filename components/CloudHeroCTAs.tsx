"use client";

import { AnimatedButton } from "@/components/ui/AnimatedButton";

export function CloudHeroCTAs() {
  return (
    <div className="mt-8 flex flex-wrap gap-4">
      <AnimatedButton href="/contact" variant="primary" className="cta-glow shadow-lg shadow-white/15 hover:shadow-white/20">
        Book a Call
      </AnimatedButton>
      <AnimatedButton
        href="#solutions-grid"
        variant="secondary"
        className="bg-white/2 backdrop-blur-sm border-2 border-white/6"
      >
        View Solutions
      </AnimatedButton>
    </div>
  );
}
