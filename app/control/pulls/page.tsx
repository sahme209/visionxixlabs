import { redirect } from "next/navigation";

/** GitHub pull requests live under Code, beside repositories on your own V19 Code server. */
export default function PullsPage() {
  redirect("/control/code?source=github");
}
