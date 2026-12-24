import 'dart:convert';
import '../../../models/content_preview_kind.dart';

String normalizedDrawioExtension(String pathOrName) {
  final clean = stripPreviewFilePathSuffix(pathOrName).toLowerCase();
  if (clean.endsWith('.drawio.xml')) return '.drawio.xml';
  if (clean.endsWith('.drawio.svg')) return '.drawio.svg';
  return '.drawio';
}

/// 构造外层宿主壳 HTML，在内层 `<iframe sandbox="allow-scripts">` 中注入 Draw.io 离线 Bundle 并完成握手。
String buildDrawioHostShellHtml({
  required String bundleHtml,
  required String diagramContent,
  required String fileName,
  required String extension,
  required String theme,
  required String paperMode,
}) {
  final bundleB64 = base64Encode(utf8.encode(bundleHtml));
  final diagramB64 = base64Encode(utf8.encode(diagramContent));
  final metaJson = jsonEncode({
    'fileName': fileName,
    'extension': extension,
    'theme': theme,
    'paperMode': paperMode,
  });
  return '''<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;overflow:hidden}</style>
</head>
<body>
<template id="rc-bundle">$bundleB64</template>
<template id="rc-diagram">$diagramB64</template>
<iframe id="viewer" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
<script>
(function(){
  function decodeB64(id){
    var raw=document.getElementById(id).content.textContent.trim();
    var bin=atob(raw);
    var bytes=new Uint8Array(bin.length);
    for(var i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  var PROTOCOL="rcodex-file-viewer/v1";
  var NONCE="rcodex-mobile-" + Math.random().toString(16).slice(2);
  var META=$metaJson;
  var CONTENT=decodeB64("rc-diagram");
  var frame=document.getElementById("viewer");
  window.__rcodexDrawioHostSend=function(type,payload){
    if(!frame.contentWindow) return;
    frame.contentWindow.postMessage({protocol:PROTOCOL,nonce:NONCE,type:type,payload:payload||{}},"*");
  };
  window.addEventListener("message",function(ev){
    if(ev.source!==frame.contentWindow) return;
    var msg=ev.data;
    if(!msg||msg.protocol!==PROTOCOL) return;
    if(msg.type==="viewer:boot"){
      window.__rcodexDrawioHostSend("host:load",{
        fileName:META.fileName,
        extension:META.extension,
        content:CONTENT,
        contentFormat:"text",
        theme:META.theme,
        paperMode:META.paperMode,
        settings:{defaultPaper:META.paperMode}
      });
      return;
    }
    if(window.RcodexDrawioHost){
      try{window.RcodexDrawioHost.postMessage(JSON.stringify(msg));}catch(_e){}
    }
  });
  frame.srcdoc=decodeB64("rc-bundle");
})();
</script>
</body>
</html>''';
}
