import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import { renderToBuffer } from '@react-pdf/renderer';
import { PDFDocument } from 'pdf-lib';

const require = createRequire(import.meta.url);
function load(path, overrides = {}) {
  const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {};
  new Function('require', 'exports', compiled)(name => overrides[name] ?? require(name), exports);
  return exports;
}
const templates = load('lib/proposal-templates.ts');
const { ProposalPdf } = load('components/pdf/ProposalPdf.tsx', { '@/lib/proposal-templates': templates });
const proposal = {
  status: 'draft', total_inc: 1000, deposit_inc: 0,
  content: { letter: 'Dear client,', vision: 'Design brief', scope_sections: [{title:'Interior design', intro:'Coordinate the layout.', bullets:[], deliverables:[]}],
    fees: { stages: [{label:'Fee', total_inc:1000, milestones:[{label:'Handover', amount_inc:1000}]}], payment_lines:[], price_lines:[] },
    timeline: [], exclusions:{bullets:[], allowance:''}, terms_md:templates.DEFAULT_TERMS_MD + '\n\nNOTE: Retain this agreed project condition.' },
};
function flatten(node) {
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (!node || typeof node !== 'object') return [];
  return [node, ...flatten(node.props?.children)];
}
function strings(nodes) {
  return nodes.flatMap(n => [n.props?.children].flat().filter(v => typeof v === 'string'));
}
for (const [label,kind,status] of [['legacy draft',undefined,'draft'],['design draft','design','draft'],['accepted design','design','accepted'],['construction draft','construction','draft']]) {
  test(label, async () => {
    const draft = status === 'draft' && kind !== 'construction';
    const model = {...proposal, status, content:{...proposal.content,kind}};
    const doc = ProposalPdf({proposal:model,residence:'Example residence',clientName:'Example client',address:null,coverDateLabel:'9 December 2026',signedDateLabel:''});
    const nodes = flatten(doc), text = strings(nodes);
    assert.equal(text.includes('Letter'),status === 'accepted');
    assert.equal(text.some(v=>v.includes('solicitor review')), !draft);
    assert.ok(text.includes('NOTE: Retain this agreed project condition.'));
    assert.equal(text.includes('Acceptance & Signature'),status === 'accepted');
    if (draft) {
      for (const heading of ['Scope of Design Services','Design Fee']) assert.ok(nodes.some(n=>n.props?.break && n.props.children === heading));
      const bytes = await renderToBuffer(doc);
      const parsed = await PDFDocument.load(bytes);
      assert.ok(parsed.getPageCount() >= 4);
      for (const page of parsed.getPages()) assert.ok(Math.abs(page.getWidth()-595.28)<1);
    }
  });
}
for (const [role,status,kind,expected] of [[null,'draft','design',401],['viewer','draft','design',403],['admin','accepted','design',404],['admin','draft','construction',404],['admin','draft',undefined,200]]) {
  test('export route ' + [role,status,kind,expected].join('/'),async()=>{
    const record={...proposal,status,id:'example',lead_id:'lead',created_at:'2026-12-09',content:{...proposal.content,kind}};
    const db={from(table){
      const row=table==='proposals'?record:{id:'lead',first_name:'Example',surname_project:'Residence',location:'Example address'};
      const filters=[];
      return {select(){return this;},eq(key,value){filters.push([key,value]);return this;},async maybeSingle(){return {data:filters.every(([k,v])=>row[k]===v)?row:null};}};
    }};
    const {GET}=load('app/api/proposals/[id]/design-fee-pdf/route.ts',{
      '@/lib/supabase/server':{createClient:async()=>db},'@/lib/auth':{getUserRole:async()=>role?{role}:null},
      '@/components/pdf/ProposalPdf':{ProposalPdf},'@/lib/proposals':{residenceLabel:({lead})=>lead.surname_project},
      '@/lib/construction-proposals':{isConstruction:c=>c.kind==='construction'},
    });
    const result=await GET(new Request('https://example.test'),{params:Promise.resolve({id:'example'})});
    assert.equal(result.status,expected);
    if(expected===200){assert.equal(result.headers.get('Content-Type'),'application/pdf');assert.ok((await PDFDocument.load(await result.arrayBuffer())).getPageCount()>=4);}
  });
}
