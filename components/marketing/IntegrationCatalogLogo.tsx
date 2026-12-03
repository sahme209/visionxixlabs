import Image from 'next/image';
import {ArrowPathRoundedSquareIcon,BellAlertIcon,ChartBarIcon,ChatBubbleLeftRightIcon,CodeBracketIcon,CogIcon,CubeIcon,FlagIcon,KeyIcon,LinkIcon,RocketLaunchIcon,ShieldCheckIcon,TicketIcon,UserGroupIcon} from '@heroicons/react/24/outline';
import {INTEGRATION_LOGOS} from '@/lib/marketing/integrationLogos';
import {GENERIC_LOGO_LABEL,genericLogoKind,type GenericLogoKind} from '@/lib/marketing/catalogLogoKinds';
/** Referential vendor marks, never connected-state or endorsement signals.
 * No remote image fetch or caller-built asset path. See public logo NOTICE. */
const ICON:Record<GenericLogoKind,typeof CogIcon>={gitops:ArrowPathRoundedSquareIcon,monitoring:ChartBarIcon,alerts:BellAlertIcon,flags:FlagIcon,ci:CogIcon,tickets:TicketIcon,chat:ChatBubbleLeftRightIcon,security:ShieldCheckIcon,secrets:KeyIcon,registry:CubeIcon,deploy:RocketLaunchIcon,identity:UserGroupIcon,webhook:LinkIcon,editor:CodeBracketIcon};
export function IntegrationCatalogLogo({id}:{id:string}){
 const existing=INTEGRATION_LOGOS.find(item=>item.id===id)?.logo;
 const src=id==='azure'?'/brands/azure.svg':id==='dagster'?'/logos/integrations/dagster.svg':existing;
 if(!src){
  const kind=genericLogoKind(id),Icon=ICON[kind];
  return <span className="integration-catalog-logo" data-logo-kind={`generic-${kind}`} title={`Generic ${GENERIC_LOGO_LABEL[kind]} symbol, not a vendor logo`}><Icon className="h-8 w-8" aria-hidden="true" /></span>;
 }
 const monochrome=id!=='azure'&&id!=='dagster';
 return <span className="integration-catalog-logo"><Image src={src} width={40} height={40} alt="" aria-hidden="true" unoptimized className={monochrome?'integration-catalog-mark is-monochrome':'integration-catalog-mark'} /></span>;
}
