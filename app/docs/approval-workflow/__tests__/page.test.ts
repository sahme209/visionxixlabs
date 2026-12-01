import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import ApprovalWorkflowPage from '../page';
it('keeps separate requester execution explicitly local and unavailable in production',()=>{
 const html=renderToStaticMarkup(ApprovalWorkflowPage());
 expect(html).toContain('still a preview and is not turned on in production yet');
 expect(html).toContain('may not show an Execute button');
 expect(html).not.toContain('The released boundary');
});
it('preserves independent approval while documenting that the requester executes separately',()=>{
 const html=renderToStaticMarkup(ApprovalWorkflowPage());
 expect(html).toContain('approval records review only');
 expect(html).toContain('original requester');
 expect(html).toContain('current approval permission');
 expect(html).toContain('Medium risk:');expect(html).toContain('require approval');
 expect(html).not.toContain('scoped responder');
 expect(html).not.toContain('workspace administrator must approve');
 expect(html).toContain('An approval, or the provider accepting the dispatch, does not verify ECS execution');
});
