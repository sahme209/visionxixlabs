import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { desktopClient } from "../lib/desktopClient";

/** Clones a GitHub repository the V19 GitHub App can read onto this computer, using a short-lived clone token. */
export function CloneRepositoryPanel({ initialRepository = "" }: { initialRepository?: string }) {
  const [repositoryFullName, setRepositoryFullName] = useState(initialRepository);
  const [destination, setDestination] = useState("");
  const [status, setStatus] = useState<"idle" | "cloning" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [clonedPath, setClonedPath] = useState<string | null>(null);

  useEffect(() => {
    invoke<string>("default_repos_directory").then(dir => {
      setDestination(current => current || dir);
    }).catch(() => undefined);
  }, []);

  async function cloneRepository() {
    setStatus("cloning");
    setError(null);
    setClonedPath(null);
    try {
      const tokenResult = await desktopClient.mintGithubCloneToken({ repositoryFullName });
      if (!tokenResult.ok) throw new Error(tokenResult.error);
      const repoName = repositoryFullName.split("/")[1] ?? repositoryFullName;
      const fullDestination = `${destination.replace(/\/$/, "")}/${repoName}`;
      await invoke<string>("clone_repository", { cloneUrl: tokenResult.data.cloneUrl, destinationPath: fullDestination });
      setClonedPath(fullDestination);
      setStatus("done");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus("idle");
    }
  }

  const field = "w-full rounded-md border border-white/10 bg-white/3 px-3 py-2 text-[13px] text-white placeholder:text-zinc-600 focus:outline-solid focus:outline-1 focus:outline-white/30";
  return <div className="space-y-3">
    <label className="block"><span className="mb-1 block text-[12px] text-zinc-500">Repository</span>
      <input className={field} placeholder="owner/repo" value={repositoryFullName} onChange={event => setRepositoryFullName(event.target.value)} /></label>
    <label className="block"><span className="mb-1 block text-[12px] text-zinc-500">Destination folder</span>
      <input className={field} placeholder="~/V19/repos" value={destination} onChange={event => setDestination(event.target.value)} /></label>
    <div className="flex items-center gap-3">
      <button data-help-id="repositories.clone" type="button" className="btn-secondary" onClick={() => void cloneRepository()}
        disabled={status === "cloning" || !repositoryFullName.includes("/") || !destination}>
        {status === "cloning" ? "Cloning…" : "Clone repository"}
      </button>
      {status === "done" && clonedPath && <span role="status" className="text-[12px] text-emerald-300">Cloned to {clonedPath}</span>}
    </div>
    {error && <p role="alert" className="text-[12px] text-rose-300">{error}</p>}
  </div>;
}
