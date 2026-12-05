import { permanentRedirect } from "next/navigation";

/** Founding Supporters moved to /supporters; /support/* stays for customer-support links (rate, confirm-refund). */
export default function SupportMoved() {
  permanentRedirect("/supporters");
}
