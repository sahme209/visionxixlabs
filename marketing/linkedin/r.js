const {chromium}=require('playwright');
const cards=[
['01','Change safety for regulated firms','See every production change. Especially the ones nobody approved.','V19 lists production changes with no approved release behind them, then gates every new release with people, checks and evidence.','09-desktop-deployments-run-map.png',-120],
['02','Two-person approval','Your own approval is refused.','Production waits for a second, different person. V19 records who asked, who approved and what ran.','first-deploy-3-self-approval.webp',-150],
['03','Automatic rollback','A bad release comes back on its own.','When a release fails its health check in production, V19 restores the last good version and logs every step.','sandbox-auto-rollback.webp',-60],
['04','Change freezes','Quarter-end freeze, enforced.','Production refuses new releases until the release manager lifts the freeze. No side doors.','first-deploy-freeze-refused.webp',-60],
['05','Agent Build mode','Let AI agents build freely in dev. Ship governed.','Coding agents work on their own branches. Anything that reaches staging or production still needs people.','10-desktop-agent-build-workspace.png',-80],
['06','Privileged access','Just-in-time access with signed reviews.','Request elevated access for a set time, get it approved, and review who had what, all in one place.','06-cockpit-control-access.png',-80],
];
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1512,height:805}});
for(const [n,e,h,pp,i,o] of cards){const u='file://'+__dirname+'/card.html?'+new URLSearchParams({e,h,p:pp,i,o});await p.goto(u);await p.waitForTimeout(700);await p.screenshot({path:__dirname+'/out/v19-card-'+n+'.png'});}
await b.close()})()
