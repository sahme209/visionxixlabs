import { redirect } from "next/navigation";
import { pullCheckFilter } from "@/components/cockpit/code/GithubPullRequests";

/** GitHub pull requests live under Code, beside repositories on your own V19 Code server. */
export default async function PullsPage({ searchParams }: { searchParams?: Promise<{ check?: string | string[] }> }) {
  const filter = pullCheckFilter((await searchParams)?.check);
  redirect(`/control/code?source=github${filter ? `&check=${filter}` : ""}`);
}
