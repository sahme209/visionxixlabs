import { redirect } from "next/navigation";
import { PluginManifestChecker } from "@/components/cockpit/PluginManifestChecker";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import "@/lib/plugins/aws/index";
import "@/lib/plugins/azure/index";
import "@/lib/plugins/github/index";
import { listExecutionPlugins } from "@/lib/plugins/executionRegistry";
import { AGENT_SKILL_CATALOG, type AgentSkillRepo } from "@/lib/axiom/agentRuntime/skillCatalog";
import { Catalog, type CatalogEntry } from "@/components/cockpit/Catalog";
import Link from "next/link";
import { AgentConnectorsPanel } from "@/components/cockpit/AgentConnectorsPanel";
export const dynamic = "force-dynamic";
export default async function PluginsPage({searchParams}:{searchParams?:Promise<{tab?:string|string[]}>}) {
 const requested=(await searchParams)?.tab;const connectorsView=requested==="connectors";const kind=requested==="mcp"?"MCP":requested==="skills"?"Skills":"Plugins";
 const context=await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
 if(!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/plugins");
 if(!context.roles.length) return <p role="alert">A current workspace membership is required to view installed skills.</p>;
 const views=<nav aria-label="Apps and Skills views" className="cockpit-subtabs"><Link href="/control/plugins" aria-current={connectorsView?undefined:"page"}>Catalog</Link><Link href="/control/plugins?tab=connectors" aria-current={connectorsView?"page":undefined}>Connectors</Link></nav>;
 if(connectorsView) return <div><h1>Apps &amp; Skills</h1>{views}<AgentConnectorsPanel/></div>;
 let unavailable=false;
 let rows: Array<{skillId:string;status:string}>=[];
 try {rows=await (prisma as unknown as AgentSkillRepo).agentSkillInstallation.findMany({where:{organizationId:String(context.organizationId)}});}catch{unavailable=true;}
 const entries: CatalogEntry[]=[...listExecutionPlugins().map(plugin=>({id:plugin.id,name:plugin.name,description:plugin.description,kind:"Plugins" as const,category:plugin.id.startsWith("aws:")?"AWS":plugin.id.startsWith("azure:")?"Azure":plugin.id.startsWith("github:")?"GitHub":"V19 workflows",status:plugin.modifiesInfrastructure ? "Approval and provider setup required":"Provider setup and policy required",permissions:[...plugin.scopesRequired]})),...AGENT_SKILL_CATALOG.map(skill=>({id:skill.id,name:skill.name,description:skill.description,kind:skill.kind ?? "Skills" as const,category:skill.category,status:unavailable ? "Unknown":rows.find(row=>row.skillId===skill.id)?.status ?? "not_installed",permissions:[...skill.toolNames]}))];
 return <div><h1>Apps &amp; Skills</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Explore V19’s registered automation and curated workflows. Installed skills guide the Agent; they never grant tool permissions.</p>{views}<Catalog key={kind} initialKind={kind} entries={entries} unavailable={unavailable} canManage={context.roles.some(role=>role==="owner"||role==="admin")}/><PluginManifestChecker/></div>;
}
