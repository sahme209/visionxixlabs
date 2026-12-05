"use client";

import { useId, useState } from "react";
import { SERVICE_PRICING, serviceCharge } from "@/lib/billing/servicePricing";

const MAX = 250;
const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/**
 * Interactive price estimator for production services. Uses the same pure serviceCharge() the
 * billing code uses, priced for the first charged month, so the page and the bill cannot drift.
 * Users, environments and deployments never change the number: there are no seats.
 */
export function ServicePriceEstimator() {
  const id = useId();
  const [services, setServices] = useState(30);
  const [early, setEarly] = useState(true);
  const created = early ? new Date("2026-12-01T00:00:00Z") : new Date(`${SERVICE_PRICING.chargingStarts}T00:00:00Z`);
  const month = SERVICE_PRICING.chargingStarts.slice(0, 7);
  const c = serviceCharge({ month, services, workspaceCreatedAt: created });
  const seg = (n: number) => `${(n / Math.max(services, 1)) * 100}%`;
  const free = Math.min(services, c.freeServices);
  return (
    <div className="v19-estimator">
      <div className="v19-estimator-controls">
        <label htmlFor={`${id}-n`} className="v19-estimator-label">Production services per month</label>
        <div className="v19-estimator-row">
          <input id={`${id}-n`} type="range" min={1} max={MAX} value={services} onChange={(e) => setServices(Number(e.target.value))} aria-valuetext={`${services} production services`} />
          <span aria-hidden="true" className="v19-estimator-count">{services}{services === MAX ? "+" : ""}</span>
        </div>
        <fieldset className="v19-estimator-toggle">
          <legend className="sr-only">When the workspace was created</legend>
          <label><input type="radio" name={`${id}-created`} checked={early} onChange={() => setEarly(true)} />Created before 1 July 2027</label>
          <label><input type="radio" name={`${id}-created`} checked={!early} onChange={() => setEarly(false)} />Created later</label>
        </fieldset>
        <p className="v19-estimator-note">Users, environments and deployments are unlimited and never change this number.</p>
      </div>
      <div className="v19-estimator-result" aria-live="polite">
        <p className="v19-estimator-label">Monthly, from July 2027</p>
        <p className="v19-estimator-price">{usd(c.listCents)}<span>/month</span></p>
        <div className="v19-estimator-bar" aria-hidden="true">
          <span data-tone="green" style={{ width: seg(free) }} />
          <span data-tone="blue" style={{ width: seg(c.standardServices) }} />
          <span data-tone="amber" style={{ width: seg(c.volumeServices) }} />
        </div>
        <ul className="v19-estimator-legend">
          <li><i data-tone="green" />{free} free</li>
          <li><i data-tone="blue" />{c.standardServices} × $15</li>
          <li><i data-tone="amber" />{c.volumeServices} × $10</li>
        </ul>
        <p className="v19-estimator-note">Every service is free until 1 July 2027. Paid from your prepaid balance; no contract. AI usage is separate and shown before each action.</p>
      </div>
    </div>
  );
}
