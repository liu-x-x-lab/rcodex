import test from "node:test"
import assert from "node:assert/strict"
import { validAddress, proxyPayload } from "../src/lib/network-proxy.ts"

test("本机代理与凭据处理", () => {
  for (const scheme of ["http","https","socks5","socks5h"]) assert.ok(validAddress(scheme+"://127.0.0.1:7890"))
  for (const url of ["localhost:1","ftp://host","http://u:p@host","http://localhost:99999"]) assert.ok(!validAddress(url))
  const draft = {mode:"manual" as const,allProxy:"http://localhost:1",override:"",httpProxy:"",httpsProxy:"",username:"a",password:"",noProxy:"a,b\nc",clearAuth:false,bypassPrivateNetworks:true,proxyRelayWs:false}
  assert.deepEqual(proxyPayload(draft).noProxy,["a","b","c"])
  assert.ok(!("password" in proxyPayload(draft)))
  assert.ok(!("password" in proxyPayload({...draft,password:"secret",clearAuth:true})))
})
