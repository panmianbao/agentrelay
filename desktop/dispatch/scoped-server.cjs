'use strict';
// The OpenCode project sees an expiring, single-task MCP service, never
// a Hub token, a shell entry point, a member selector or a general HTTP tool.
const {createServer}=require('node:http');
const {randomBytes}=require('node:crypto');
const {createRequire}=require('node:module');
const {join}=require('node:path');
const {once}=require('node:events');
const {tools}=require('./tools.cjs');

async function serveTask(root,call,signal,toolset=tools){
  const fromRoot=createRequire(join(root,'package.json'));
  const {Server}=fromRoot('@modelcontextprotocol/sdk/server/index.js');
  const {StreamableHTTPServerTransport}=fromRoot('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const {ListToolsRequestSchema,CallToolRequestSchema}=fromRoot('@modelcontextprotocol/sdk/types.js');
  const auth='Bearer '+randomBytes(32).toString('hex');
  let host,closed=false;
  const listener=createServer({requestTimeout:10000,headersTimeout:6000},async (req,res)=>{
    const end=n=>{res.writeHead(n);res.end();};
    if(closed||signal.aborted||req.headers.host!==host||req.headers.origin||
      req.url!=='/mcp'||req.headers.authorization!==auth)return end(403);
    if(req.method!=='POST')return end(405);
    let server;
    try{
      let bytes=0;
      const chunks=[];
      for await(const chunk of req){
        bytes+=chunk.length;
        // A full 48k-character UTF-8 product can exceed 64 KiB.
        if(bytes>(toolset.some(t=>t.name==='write_product')?384*1024:65536))return end(413);
        chunks.push(chunk);
      }
      const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if(!body||Array.isArray(body))return end(400);
      const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
      server=new Server({name:'agentrelay_pickup',version:'0.6.0'},{capabilities:{tools:{}}});
      server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:toolset}));
      server.setRequestHandler(CallToolRequestSchema,async ({params})=>{
        if(closed||signal.aborted)throw Error('Task stopped');
        if(!toolset.some(t=>t.name===params.name))throw Error('Tool unavailable');
        try{
          const out=await call(params.name,params.arguments);
          return {content:[{type:'text',text:JSON.stringify(out)}]};
        }catch(e){
          const text=/[\u4e00-\u9fa5]/.test(e.message)?e.message.slice(0,100):'任务已暂停或暂时不可用。';
          return {isError:true,content:[{type:'text',text}]};
        }
      });
      res.once('close',()=>server.close().catch(()=>{}));
      await server.connect(transport);
      await transport.handleRequest(req,res,body);
    }catch{
      if(!res.headersSent)end(400);else res.end();
      await server?.close().catch(()=>{});
    }
  });
  signal.throwIfAborted();
  listener.listen(0,'127.0.0.1');
  await once(listener,'listening');
  host='127.0.0.1:'+listener.address().port;
  const close=()=>{
    if(closed)return;
    closed=true;
    signal.removeEventListener('abort',close);
    listener.close();
    listener.closeAllConnections();
  };
  if(signal.aborted){close();signal.throwIfAborted();}
  signal.addEventListener('abort',close,{once:true});
  return {spec:{type:'remote',url:'http://'+host+'/mcp',headers:{Authorization:auth},enabled:true,oauth:false},close};
}
module.exports={serveTask};
