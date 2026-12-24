import { readJsonBody, JsonBodyReadError } from "../http-json-body.js";
import { gatewayProxyService } from "../network-proxy-service.js";
import { ProxyInputError } from "../network-proxy-types.js";
import { writeJson } from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";

export async function handleNetworkProxy(ctx:GatewayHttpRequestContext,deps:GatewayRouteDeps) {
  const {req,res,pathname,method,authorizedAsUser} = ctx;
  const send = (status:number,body:unknown)=>writeJson(res,status,body,{"Cache-Control":"no-store"});
  if (!authorizedAsUser) return send(401,{error:"unauthorized"});
  try {
    const service = gatewayProxyService(deps.config);
    if (pathname.endsWith("/test")) {
      if (method !== "POST") return send(405,{error:"method_not_allowed"});
      return send(200,await service.test(await readJsonBody(req,16384)));
    }
    if (method === "PUT") service.save(await readJsonBody(req,16384));
    else if (method !== "GET") return send(405,{error:"method_not_allowed"});
    const running = deps.appServerClient?.resourceInstances().some(i=>i.pid);
    send(200,service.snapshot(running ? ["codex-app-server"] : []));
  } catch(error) {
    if (error instanceof ProxyInputError) return send(error.message==="proxy_test_busy"?429:400,{error:error.message});
    if (error instanceof JsonBodyReadError) return send(error.code==="request_body_too_large"?413:400,{error:error.code});
    send(500,{error:"proxy_config_failed"});
  }
}
